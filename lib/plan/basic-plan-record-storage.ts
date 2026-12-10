import * as SecureStore from "expo-secure-store";

/** Separate from legacy saved alert messages; never migrate those keys here. */
export const BASIC_PLAN_RECORD_PREFIX = "basic_plan_record_v1";
export const BASIC_PLAN_RECORD_CHUNK_SIZE = 1800;
export const BASIC_PLAN_RECORD_MAX_CHUNKS = 128;
export type BasicPlanRecordSlot = "a" | "b";
const SLOTS: readonly BasicPlanRecordSlot[] = ["a", "b"];
export const BASIC_PLAN_RECORD_POINTER_KEY = `${BASIC_PLAN_RECORD_PREFIX}_pointer`;
export const basicPlanRecordManifestKey = (slot: BasicPlanRecordSlot) =>
  `${BASIC_PLAN_RECORD_PREFIX}_${slot}_manifest`;
export const basicPlanRecordChunkKey = (slot: BasicPlanRecordSlot, index: number) =>
  `${BASIC_PLAN_RECORD_PREFIX}_${slot}_chunk_${index}`;

/** Includes every possible orphan chunk, even when metadata cannot be read. */
export const BASIC_PLAN_RECORD_KEYS: readonly string[] = Object.freeze([
  BASIC_PLAN_RECORD_POINTER_KEY,
  ...SLOTS.flatMap((slot) => [
    basicPlanRecordManifestKey(slot),
    ...Array.from({ length: BASIC_PLAN_RECORD_MAX_CHUNKS }, (_, index) =>
      basicPlanRecordChunkKey(slot, index)
    ),
  ]),
]);

export interface BasicPlanRecordManifest {
  version: 1;
  generation: number;
  chunkCount: number;
  ciphertextLength: number;
  /** Never shrink this without first deleting the superseded chunks. */
  allocatedChunkCount: number;
}

export const isBasicPlanRecordManifest = (
  value: unknown
): value is BasicPlanRecordManifest => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const metadata = value as Record<string, unknown>;
  const keys = ["version", "generation", "chunkCount", "ciphertextLength", "allocatedChunkCount"];
  const positiveInteger = (item: unknown): item is number =>
    typeof item === "number" && Number.isSafeInteger(item) && item > 0;
  return (
    Object.keys(metadata).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(metadata, key)) &&
    metadata.version === 1 &&
    positiveInteger(metadata.generation) &&
    positiveInteger(metadata.chunkCount) &&
    metadata.chunkCount <= BASIC_PLAN_RECORD_MAX_CHUNKS &&
    positiveInteger(metadata.allocatedChunkCount) &&
    metadata.allocatedChunkCount >= metadata.chunkCount &&
    metadata.allocatedChunkCount <= BASIC_PLAN_RECORD_MAX_CHUNKS &&
    positiveInteger(metadata.ciphertextLength) &&
    metadata.ciphertextLength <= BASIC_PLAN_RECORD_MAX_CHUNKS * BASIC_PLAN_RECORD_CHUNK_SIZE &&
    Math.ceil(metadata.ciphertextLength / BASIC_PLAN_RECORD_CHUNK_SIZE) === metadata.chunkCount
  );
};

export class BasicPlanRecordStorageError extends Error {
  readonly code: "operation-invalidated" | "reset-failed";

  constructor(code: "operation-invalidated" | "reset-failed") {
    super(`Basic plan record: ${code}`);
    this.name = "BasicPlanRecordStorageError";
    this.code = code;
  }
}

let resetEpoch = 0;
let pendingResetCount = 0;
export const isBasicPlanRecordResetPending = (): boolean => pendingResetCount > 0;
/** Nonqueued read fence; a completed reset still revokes an earlier advisory read. */
export const captureBasicPlanRecordReadGuard = (): (() => void) => {
  const requestedEpoch = resetEpoch;
  const requestedWhileReset = pendingResetCount > 0;
  return () => {
    if (requestedEpoch !== resetEpoch || requestedWhileReset || pendingResetCount > 0) {
      throw new BasicPlanRecordStorageError("operation-invalidated");
    }
  };
};
let transactionTail: Promise<void> = Promise.resolve();
const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = transactionTail.then(operation);
  transactionTail = result.then(() => undefined, () => undefined);
  return result;
};

/** A reset request invalidates already queued and in-flight record operations. */
export const runBasicPlanRecordTransaction = <T>(
  operation: (assertCurrent: () => void) => Promise<T>
): Promise<T> => {
  const requestedEpoch = resetEpoch;
  const requestedWhileReset = pendingResetCount > 0;
  const assertCurrent = () => {
    if (requestedEpoch !== resetEpoch || requestedWhileReset) {
      throw new BasicPlanRecordStorageError("operation-invalidated");
    }
  };
  return enqueue(async () => {
    assertCurrent();
    return operation(assertCurrent);
  });
};

const clearUnlocked = async (): Promise<void> => {
  const allocations: Record<BasicPlanRecordSlot, number> = { a: 0, b: 0 };
  let rawPointer: string | null = null;
  let pointerUnknown = false;
  let activeSlot: BasicPlanRecordSlot | null = null;
  try {
    rawPointer = await SecureStore.getItemAsync(BASIC_PLAN_RECORD_POINTER_KEY);
    if (rawPointer !== null) {
      const pointer: unknown = JSON.parse(rawPointer);
      if (
        typeof pointer === "object" && pointer !== null &&
        "version" in pointer && pointer.version === 1 &&
        "state" in pointer && pointer.state === "committed" &&
        "slot" in pointer && (pointer.slot === "a" || pointer.slot === "b") &&
        "generation" in pointer && typeof pointer.generation === "number" &&
        Number.isSafeInteger(pointer.generation) && pointer.generation > 0
      ) {
        activeSlot = pointer.slot;
      } else {
        pointerUnknown = true;
      }
    }
  } catch {
    pointerUnknown = true;
  }
  for (const slot of SLOTS) {
    try {
      const raw = await SecureStore.getItemAsync(basicPlanRecordManifestKey(slot));
      if (raw === null) {
        // A failed previous reset may already have removed the manifest.
        allocations[slot] = pointerUnknown || activeSlot === slot
          ? BASIC_PLAN_RECORD_MAX_CHUNKS : 0;
      } else {
        const manifest: unknown = JSON.parse(raw);
        allocations[slot] = isBasicPlanRecordManifest(manifest)
          ? manifest.allocatedChunkCount : BASIC_PLAN_RECORD_MAX_CHUNKS;
      }
    } catch {
      allocations[slot] = BASIC_PLAN_RECORD_MAX_CHUNKS;
    }
  }
  if (rawPointer === null && !pointerUnknown && allocations.a === 0 && allocations.b === 0) {
    return; // Common ordinary wipe: no draft was ever stored.
  }
  let markerFailed = false;
  try {
    await SecureStore.setItemAsync(
      BASIC_PLAN_RECORD_POINTER_KEY,
      JSON.stringify({ version: 1, state: "clearing" })
    );
  } catch {
    // Writes can fail (for example, low space) while deletes still succeed.
    // Continue removing sensitive data and report the marker failure later.
    markerFailed = true;
  }
  let failed = false;
  for (const slot of SLOTS) {
    let slotFailed = false;
    for (let index = 0; index < allocations[slot]; index++) {
      try {
        await SecureStore.deleteItemAsync(basicPlanRecordChunkKey(slot, index));
      } catch {
        slotFailed = true;
        failed = true;
      }
    }
    // Preserve allocation metadata if any chunk deletion failed, so retry
    // remains fast and knows all staged/trailing chunks still need deletion.
    if (!slotFailed) {
      try {
        await SecureStore.deleteItemAsync(basicPlanRecordManifestKey(slot));
      } catch {
        failed = true;
      }
    }
  }
  if (failed) throw new BasicPlanRecordStorageError("reset-failed");
  try {
    await SecureStore.deleteItemAsync(BASIC_PLAN_RECORD_POINTER_KEY);
  } catch {
    throw new BasicPlanRecordStorageError("reset-failed");
  }
  if (markerFailed) throw new BasicPlanRecordStorageError("reset-failed");
};

/**
 * Hold the same queue through a complete sensitive-data wipe. Operations
 * requested during reset are rejected so a stale component cannot recreate
 * sensitive data after the wipe; older operations are also invalidated. The callback runs even if
 * draft cleanup failed and is responsible for reporting that critical failure.
 * It must not enqueue another Basic Plan record operation (which would wait
 * for this callback). Accepting the callback keeps this module crypto-free.
 */
export const withBasicPlanRecordReset = <T>(
  afterClear: (clearFailed: boolean) => Promise<T>
): Promise<T> => {
  resetEpoch++;
  pendingResetCount++;
  const result = enqueue(async () => {
    let clearFailed = false;
    try {
      await clearUnlocked();
    } catch {
      clearFailed = true;
    }
    return afterClear(clearFailed);
  });
  return result.then(
    (value) => { pendingResetCount--; return value; },
    (error) => { pendingResetCount--; throw error; }
  );
};

export const clearBasicPlanRecordStorage = (): Promise<void> =>
  withBasicPlanRecordReset(async (clearFailed) => {
    if (clearFailed) throw new BasicPlanRecordStorageError("reset-failed");
  });
