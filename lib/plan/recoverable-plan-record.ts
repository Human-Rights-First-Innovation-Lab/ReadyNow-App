import * as SecureStore from "expo-secure-store";
import { decryptData, decryptDataReadOnly, encryptData } from "../../app/utils/encryption-utils";
import {
  BASIC_PLAN_RECORD_CHUNK_SIZE,
  BASIC_PLAN_RECORD_MAX_CHUNKS,
  BASIC_PLAN_RECORD_POINTER_KEY as POINTER_KEY,
  basicPlanRecordManifestKey as manifestKey,
  basicPlanRecordChunkKey as chunkKey,
  BasicPlanRecordStorageError,
  clearBasicPlanRecordStorage,
  captureBasicPlanRecordReadGuard,
  isBasicPlanRecordManifest,
  runBasicPlanRecordTransaction,
} from "./basic-plan-record-storage";
import type {
  BasicPlanRecordSlot as Slot,
  BasicPlanRecordManifest as Manifest,
} from "./basic-plan-record-storage";

export {
  BASIC_PLAN_RECORD_PREFIX,
  BASIC_PLAN_RECORD_KEYS,
  BASIC_PLAN_RECORD_CHUNK_SIZE,
  BASIC_PLAN_RECORD_MAX_CHUNKS,
} from "./basic-plan-record-storage";

export type BasicPlanRecordReadFailure =
  | "storage-unavailable"
  | "unsupported-format"
  | "invalid-metadata"
  | "incomplete-record"
  | "decryption-failed"
  | "invalid-record"
  | "reset-incomplete"
  | "operation-invalidated";

export type BasicPlanRecordLoadResult =
  | { status: "empty" }
  | { status: "ready"; value: unknown }
  | { status: "unreadable"; reason: BasicPlanRecordReadFailure };

type FailureCode =
  | BasicPlanRecordReadFailure
  | "serialization-failed"
  | "record-too-large"
  | "verification-failed"
  | "generation-exhausted"
  | "reset-failed"
  | "operation-invalidated";

/** Sanitized errors never include serialized data or platform error messages. */
export class BasicPlanRecordError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(`Basic plan record: ${code}`);
    this.name = "BasicPlanRecordError";
    this.code = code;
  }
}

interface CommitPointer {
  version: 1;
  state: "committed";
  slot: Slot;
  generation: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasExactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));

const positiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const parseMetadata = (raw: string): Record<string, unknown> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BasicPlanRecordError("invalid-metadata");
  }
  if (!isObject(parsed)) throw new BasicPlanRecordError("invalid-metadata");
  if (typeof parsed.version === "number" && parsed.version !== 1) {
    throw new BasicPlanRecordError("unsupported-format");
  }
  if (parsed.version !== 1) throw new BasicPlanRecordError("invalid-metadata");
  return parsed;
};

const readPointer = async (assertCurrent: () => void): Promise<CommitPointer | null> => {
  assertCurrent();
  const raw = await SecureStore.getItemAsync(POINTER_KEY);
  assertCurrent();
  if (raw === null) return null;
  const pointer = parseMetadata(raw);
  if (pointer.state === "clearing") {
    throw new BasicPlanRecordError("reset-incomplete");
  }
  if (
    !hasExactKeys(pointer, ["version", "state", "slot", "generation"]) ||
    pointer.state !== "committed" ||
    (pointer.slot !== "a" && pointer.slot !== "b") ||
    !positiveInteger(pointer.generation)
  ) {
    throw new BasicPlanRecordError("invalid-metadata");
  }
  return pointer as unknown as CommitPointer;
};

const readSlot = async (pointer: CommitPointer, assertCurrent: () => void, decrypt = decryptData): Promise<unknown> => {
  assertCurrent();
  const rawManifest = await SecureStore.getItemAsync(manifestKey(pointer.slot));
  assertCurrent();
  if (rawManifest === null) throw new BasicPlanRecordError("incomplete-record");
  const metadata = parseMetadata(rawManifest);
  if (
    !isBasicPlanRecordManifest(metadata) ||
    metadata.generation !== pointer.generation
  ) {
    throw new BasicPlanRecordError("invalid-metadata");
  }
  const manifest = metadata as unknown as Manifest;
  const chunks: string[] = [];
  for (let index = 0; index < manifest.chunkCount; index++) {
    const chunk = await SecureStore.getItemAsync(chunkKey(pointer.slot, index));
    assertCurrent();
    const expectedLength = Math.min(
      BASIC_PLAN_RECORD_CHUNK_SIZE,
      manifest.ciphertextLength - index * BASIC_PLAN_RECORD_CHUNK_SIZE
    );
    if (chunk === null || chunk.length !== expectedLength) {
      throw new BasicPlanRecordError("incomplete-record");
    }
    chunks.push(chunk);
  }

  let plaintext: string;
  try {
    assertCurrent();
    plaintext = await decrypt(chunks.join(""));
    assertCurrent();
  } catch (error) {
    if (error instanceof BasicPlanRecordError || error instanceof BasicPlanRecordStorageError) throw error;
    throw new BasicPlanRecordError("decryption-failed");
  }
  let record: unknown;
  try {
    record = JSON.parse(plaintext);
  } catch {
    throw new BasicPlanRecordError("invalid-record");
  }
  // Bind the authenticated contents to the pointer. Otherwise valid ciphertext
  // from a different generation/slot could be accepted as this commit.
  if (
    !isObject(record) ||
    !hasExactKeys(record, ["version", "slot", "generation", "value"]) ||
    record.version !== 1 ||
    record.slot !== pointer.slot ||
    record.generation !== pointer.generation
  ) {
    throw new BasicPlanRecordError("invalid-record");
  }
  return record.value;
};

const sanitizeFailure = (error: unknown): BasicPlanRecordError =>
error instanceof BasicPlanRecordError
  ? error
  : new BasicPlanRecordError(
    error instanceof BasicPlanRecordStorageError ? error.code : "storage-unavailable"
  );

/** Combine reset fencing and an optional authenticated-session epoch guard. */
const currentGuard = (resetGuard: () => void, externalGuard?: () => void): (() => void) => () => {
  resetGuard();
  try {
    externalGuard?.();
  } catch {
    throw new BasicPlanRecordError("operation-invalidated");
  }
};

/**
 * Only the commit pointer selects readable data. An interrupted first save is
 * empty; staging chunks are retained for retry/reset. Corrupt committed data
 * is explicitly unreadable, never replaced with an empty/default record and
 * never silently rolled back to an older slot.
 */
export const loadBasicPlanRecord = (externalGuard?: () => void): Promise<BasicPlanRecordLoadResult> =>
runBasicPlanRecordTransaction<BasicPlanRecordLoadResult>(async (resetGuard) => {
  const assertCurrent = currentGuard(resetGuard, externalGuard);
  assertCurrent();
  const pointer = await readPointer(assertCurrent);
  const result: BasicPlanRecordLoadResult = pointer === null
    ? { status: "empty" }
    : { status: "ready", value: await readSlot(pointer, assertCurrent) };
  assertCurrent();
  return result;
}).catch((error) => ({
  status: "unreadable",
  reason: error instanceof BasicPlanRecordStorageError && error.code === "operation-invalidated"
    ? "reset-incomplete" : sanitizeFailure(error).code as BasicPlanRecordReadFailure,
}));

/**
 * Advisory routing hint only: unlike owned reads/mutations this does not hold
 * the shared saved-message queue while native storage responds. The selected
 * slot still must decrypt to its exact committed pointer generation, which is
 * rechecked before return. Racing writes/reset fail closed. Callers must still
 * re-admit the account and re-read before revealing or changing private data.
 */
export const peekBasicPlanRecord = async (externalGuard?: () => void): Promise<BasicPlanRecordLoadResult> => {
  const resetGuard = captureBasicPlanRecordReadGuard();
  const assertCurrent = () => {
    resetGuard();
    try { externalGuard?.(); } catch { throw new BasicPlanRecordError("operation-invalidated"); }
  };
  try {
    assertCurrent();
    const pointer = await readPointer(assertCurrent);
    const result: BasicPlanRecordLoadResult = pointer === null ? { status: "empty" }
      : { status: "ready", value: await readSlot(pointer, assertCurrent, decryptDataReadOnly) };
    // A concurrent commit/reset invalidates this optional hint. Reads never
    // heal, retry a write, or fall back to another generation.
    const latest = await readPointer(assertCurrent);
    if (JSON.stringify(latest) !== JSON.stringify(pointer)) throw new BasicPlanRecordError("operation-invalidated");
    assertCurrent();
    return result;
  } catch (error) {
    return { status: "unreadable", reason: sanitizeFailure(error).code as BasicPlanRecordReadFailure };
  }
};

/**
 * Stage the inactive slot, verify its complete decrypted envelope, then commit
 * with one atomic SecureStore key replacement. The active slot is untouched
 * until another successful write later reuses it. SecureStore's atomic
 * per-key replacement is the sole commit point; no cross-key atomicity is
 * assumed. A caller may retry a rejected write after reloading the record.
 */
const persistRecord = async (
value: unknown,
current: CommitPointer | null,
assertCurrent: () => void
): Promise<unknown> => {
  try {
    const generation = (current?.generation ?? 0) + 1;
    if (!Number.isSafeInteger(generation)) {
      throw new BasicPlanRecordError("generation-exhausted");
    }
    const pointer: CommitPointer = {
      version: 1,
      state: "committed",
      slot: current?.slot === "a" ? "b" : "a",
      generation,
    };
    let serialized: string;
    try {
      if (value === undefined) throw new Error();
      serialized = JSON.stringify({
        version: 1,
        slot: pointer.slot,
        generation,
        value,
      });
      // JSON drops root function/symbol values; do not commit an envelope
      // whose required value field disappeared during serialization.
      if (!Object.prototype.hasOwnProperty.call(JSON.parse(serialized), "value")) {
        throw new Error();
      }
    } catch {
      throw new BasicPlanRecordError("serialization-failed");
    }
    assertCurrent();
    const encrypted = await encryptData(serialized);
    assertCurrent();
    if (typeof encrypted !== "string" || encrypted.length === 0) {
      throw new BasicPlanRecordError("verification-failed");
    }
    const chunkCount = Math.ceil(encrypted.length / BASIC_PLAN_RECORD_CHUNK_SIZE);
    if (chunkCount > BASIC_PLAN_RECORD_MAX_CHUNKS) {
      throw new BasicPlanRecordError("record-too-large");
    }
    let previousAllocation = 0;
    const rawPreviousManifest = await SecureStore.getItemAsync(manifestKey(pointer.slot));
    assertCurrent();
    if (rawPreviousManifest !== null) {
      const previousManifest = parseMetadata(rawPreviousManifest);
      if (!isBasicPlanRecordManifest(previousManifest)) {
        throw new BasicPlanRecordError("invalid-metadata");
      }
      previousAllocation = previousManifest.allocatedChunkCount;
    }
    const manifest: Manifest = {
      version: 1,
      generation,
      chunkCount,
      ciphertextLength: encrypted.length,
      allocatedChunkCount: Math.max(previousAllocation, chunkCount),
    };

    // Register the entire prospective write before any chunk. Full inventory
    // above also covers older trailing chunks after a shorter slot reuse.
    assertCurrent();
    await SecureStore.setItemAsync(manifestKey(pointer.slot), JSON.stringify(manifest));
    assertCurrent();
    for (let index = 0; index < chunkCount; index++) {
      await SecureStore.setItemAsync(
        chunkKey(pointer.slot, index),
        encrypted.slice(
          index * BASIC_PLAN_RECORD_CHUNK_SIZE,
          (index + 1) * BASIC_PLAN_RECORD_CHUNK_SIZE
        )
      );
      assertCurrent();
    }
    assertCurrent();
    const verifiedValue = await readSlot(pointer, assertCurrent);
    if (JSON.stringify(verifiedValue) !== JSON.stringify(JSON.parse(serialized).value)) {
      throw new BasicPlanRecordError("verification-failed");
    }
    assertCurrent();
    await SecureStore.setItemAsync(POINTER_KEY, JSON.stringify(pointer));
    assertCurrent();
    return verifiedValue;
  } catch (error) {
    throw sanitizeFailure(error);
  }
};

/**
 * Atomic read/modify/write for domain revision checks. An unreadable record
 * rejects before the updater is called; null means no committed record only.
 * Returning the exact current reference is a read-only no-op. Updater errors
 * propagate unchanged, so domain validation/conflict errors remain meaningful.
 */
export const updateBasicPlanRecord = (
  updater: (current: unknown | null) => unknown,
  externalGuard?: () => void
): Promise<unknown> =>
  runBasicPlanRecordTransaction(async (resetGuard) => {
    const assertCurrent = currentGuard(resetGuard, externalGuard);
    assertCurrent();
    let pointer: CommitPointer | null;
    let current: unknown | null;
    try {
      pointer = await readPointer(assertCurrent);
      current = pointer === null ? null : await readSlot(pointer, assertCurrent);
      // The updater's null sentinel means missing, never a committed JSON null.
      // This API cannot safely perform domain recovery on that ambiguous value.
      if (pointer !== null && current === null) {
        throw new BasicPlanRecordError("invalid-record");
      }
    } catch (error) {
      throw sanitizeFailure(error);
    }
    assertCurrent();
    const next = updater(current);
    if (next === current) return current;
    return persistRecord(next, pointer, assertCurrent);
  });

export const writeBasicPlanRecord = (value: unknown, externalGuard?: () => void): Promise<void> =>
  runBasicPlanRecordTransaction(async (resetGuard) => {
    const assertCurrent = currentGuard(resetGuard, externalGuard);
    assertCurrent();
    let pointer: CommitPointer | null;
    try {
      pointer = await readPointer(assertCurrent);
      if (pointer) await readSlot(pointer, assertCurrent);
    } catch (error) {
      throw sanitizeFailure(error);
    }
    await persistRecord(value, pointer, assertCurrent);
  });

export const clearBasicPlanRecord = clearBasicPlanRecordStorage;

/**
 * Internal multi-stage transaction for a durable intent across the draft and
 * compatible saved-message stores. `persist` commits one draft record at a
 * time; the overall callback is deliberately not advertised as atomic. Do not
 * enqueue repository APIs from the callback: it already holds the shared queue.
 */
export const transactBasicPlanRecord = <T>(
  operation: (current: unknown | null, persist: (next: unknown) => Promise<unknown>, assertCurrent: () => void) => Promise<T>,
  externalGuard?: () => void,
): Promise<T> => runBasicPlanRecordTransaction(async resetGuard => {
  const assertCurrent = currentGuard(resetGuard, externalGuard);
  assertCurrent();
  let pointer = await readPointer(assertCurrent);
  const current = pointer === null ? null : await readSlot(pointer, assertCurrent);
  if (pointer !== null && current === null) throw new BasicPlanRecordError("invalid-record");
  const persist = async (next: unknown): Promise<unknown> => {
    assertCurrent();
    const saved = await persistRecord(next, pointer, assertCurrent);
    pointer = {
      version: 1, state: "committed", slot: pointer?.slot === "a" ? "b" : "a",
      generation: (pointer?.generation ?? 0) + 1,
    };
    assertCurrent();
    return saved;
  };
  assertCurrent();
  const result = await operation(current, persist, assertCurrent);
  assertCurrent();
  return result;
});
