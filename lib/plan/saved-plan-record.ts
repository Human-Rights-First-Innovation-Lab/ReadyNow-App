import * as SecureStore from "expo-secure-store";
import { decryptData, encryptData } from "../../app/utils/encryption-utils";
import { generateSecureBytes } from "../../app/utils/secureRandom";
import {
  SAVED_PLAN_DATA_KEY, SAVED_PLAN_COUNT_KEY, SAVED_PLAN_FORMAT_KEY,
  SAVED_PLAN_CHUNK_SIZE, SAVED_PLAN_MAX_CHUNKS, SAVED_PLAN_MAX_LENGTH,
  SAVED_PLAN_JOURNAL_POINTER_KEY, SAVED_PLAN_JOURNAL_INVENTORY_KEY,
  SAVED_PLAN_JOURNAL_CHUNK_SIZE, SAVED_PLAN_JOURNAL_MAX_CHUNKS,
  savedPlanChunkKey, savedPlanJournalChunkKey, boundedCount,
  isSavedPlanRecordInventory, SavedPlanRecordError,
} from "./saved-plan-record-storage";
import type { SavedPlanRecordInventory } from "./saved-plan-record-storage";

export { SavedPlanRecordError } from "./saved-plan-record-storage";
export interface SavedPlanRecord { record: string | null; formatVersion: string | null }
type AssertCurrent = () => void;
interface Snapshot {
  flat: string | null;
  count: string | null;
  chunks: string[];
  formatVersion: string | null;
}
interface Pointer {
  version: 1;
  state: "prepared" | "committed";
  id: string;
  journalChunks: number;
  journalLength: number;
  canonicalChunks: number;
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const nullableString = (value: unknown): value is string | null => value === null || typeof value === "string";
const parse = (raw: string): unknown => {
  try { return JSON.parse(raw); } catch { throw new SavedPlanRecordError("invalid-metadata"); }
};
const sanitize = (error: unknown): SavedPlanRecordError => {
  if (error instanceof SavedPlanRecordError) return error;
  if (object(error) && error.code === "operation-invalidated") return new SavedPlanRecordError("operation-invalidated");
  return new SavedPlanRecordError("storage-unavailable");
};
const countFromRaw = (raw: string): number => {
  if (!/^[1-9]\d*$/.test(raw)) throw new SavedPlanRecordError("invalid-metadata");
  const count = Number(raw);
  if (!boundedCount(count, SAVED_PLAN_MAX_CHUNKS) || count === 0) throw new SavedPlanRecordError("invalid-metadata");
  return count;
};

const validateSnapshot = (value: unknown): Snapshot => {
  if (!object(value) || !exactKeys(value, ["flat", "count", "chunks", "formatVersion"]) ||
      !nullableString(value.flat) || !nullableString(value.count) || !nullableString(value.formatVersion) ||
      !Array.isArray(value.chunks) || !value.chunks.every(chunk => typeof chunk === "string" && chunk.length > 0)) {
    throw new SavedPlanRecordError("invalid-record");
  }
  const snapshot = value as unknown as Snapshot;
  if ((snapshot.count === null ? 0 : countFromRaw(snapshot.count)) !== snapshot.chunks.length) {
    throw new SavedPlanRecordError("invalid-record");
  }
  const record = snapshot.count === null ? snapshot.flat : snapshot.chunks.join("");
  // Released migrateToNewFormat may leave format5 metadata on a fresh empty
  // install. Report the raw marker; the higher-level decoder validates format.
  if (record === "") throw new SavedPlanRecordError("invalid-record");
  if ((record?.length ?? 0) > SAVED_PLAN_MAX_LENGTH || (snapshot.flat?.length ?? 0) > SAVED_PLAN_MAX_LENGTH) {
    throw new SavedPlanRecordError("record-too-large");
  }
  return snapshot;
};

const readCanonical = async (): Promise<Snapshot> => {
  const flat = await SecureStore.getItemAsync(SAVED_PLAN_DATA_KEY);
  const count = await SecureStore.getItemAsync(SAVED_PLAN_COUNT_KEY);
  const formatVersion = await SecureStore.getItemAsync(SAVED_PLAN_FORMAT_KEY);
  const chunks: string[] = [];
  if (count !== null) {
    const total = countFromRaw(count);
    for (let index = 0; index < total; index++) {
      const chunk = await SecureStore.getItemAsync(savedPlanChunkKey(index));
      if (chunk === null || chunk.length === 0) throw new SavedPlanRecordError("incomplete-record");
      chunks.push(chunk);
    }
  }
  return validateSnapshot({ flat, count, chunks, formatVersion });
};
const resultOf = (snapshot: Snapshot): SavedPlanRecord => ({
  record: snapshot.count === null ? snapshot.flat : snapshot.chunks.join(""),
  formatVersion: snapshot.formatVersion,
});

const pointerFromRaw = (raw: string): Pointer => {
  const value = parse(raw);
  if (object(value) && value.version === 1 && value.state === "clearing") throw new SavedPlanRecordError("reset-incomplete");
  if (!object(value) || !exactKeys(value, ["version", "state", "id", "journalChunks", "journalLength", "canonicalChunks"]) ||
      value.version !== 1 || (value.state !== "prepared" && value.state !== "committed") ||
      typeof value.id !== "string" || !/^[a-f0-9]{32}$/.test(value.id) ||
      !boundedCount(value.journalChunks, SAVED_PLAN_JOURNAL_MAX_CHUNKS) || value.journalChunks === 0 ||
      !boundedCount(value.journalLength, SAVED_PLAN_JOURNAL_MAX_CHUNKS * SAVED_PLAN_JOURNAL_CHUNK_SIZE) || value.journalLength === 0 ||
      Math.ceil(value.journalLength / SAVED_PLAN_JOURNAL_CHUNK_SIZE) !== value.journalChunks ||
      !boundedCount(value.canonicalChunks, SAVED_PLAN_MAX_CHUNKS)) throw new SavedPlanRecordError("invalid-metadata");
  return value as unknown as Pointer;
};
const readInventory = async (): Promise<SavedPlanRecordInventory> => {
  const raw = await SecureStore.getItemAsync(SAVED_PLAN_JOURNAL_INVENTORY_KEY);
  if (raw === null) return { version: 1, canonicalChunks: 0, journalChunks: 0 };
  const inventory = parse(raw);
  if (!isSavedPlanRecordInventory(inventory)) throw new SavedPlanRecordError("invalid-metadata");
  return inventory;
};
const setVerified = async (key: string, value: string, assertCurrent: AssertCurrent): Promise<void> => {
  assertCurrent();
  await SecureStore.setItemAsync(key, value);
  if (await SecureStore.getItemAsync(key) !== value) throw new SavedPlanRecordError("verification-failed");
  assertCurrent();
};
const removeVerified = async (key: string, assertCurrent: AssertCurrent): Promise<void> => {
  assertCurrent();
  await SecureStore.deleteItemAsync(key);
  if (await SecureStore.getItemAsync(key) !== null) throw new SavedPlanRecordError("verification-failed");
  assertCurrent();
};

const readUndo = async (pointer: Pointer): Promise<Snapshot> => {
  const chunks: string[] = [];
  for (let index = 0; index < pointer.journalChunks; index++) {
    const chunk = await SecureStore.getItemAsync(savedPlanJournalChunkKey(index));
    const length = Math.min(SAVED_PLAN_JOURNAL_CHUNK_SIZE, pointer.journalLength - index * SAVED_PLAN_JOURNAL_CHUNK_SIZE);
    if (chunk === null || chunk.length !== length) throw new SavedPlanRecordError("incomplete-record");
    chunks.push(chunk);
  }
  let raw: string;
  try { raw = await decryptData(chunks.join("")); } catch { throw new SavedPlanRecordError("decryption-failed"); }
  const value = parse(raw);
  if (!object(value) || !exactKeys(value, ["version", "id", "previous"]) || value.version !== 1 || value.id !== pointer.id) {
    throw new SavedPlanRecordError("invalid-record");
  }
  return validateSnapshot(value.previous);
};

const writeSnapshot = async (snapshot: Snapshot, assertCurrent: AssertCurrent): Promise<void> => {
  for (let index = 0; index < snapshot.chunks.length; index++) await setVerified(savedPlanChunkKey(index), snapshot.chunks[index], assertCurrent);
  if (snapshot.flat === null) await removeVerified(SAVED_PLAN_DATA_KEY, assertCurrent);
  else await setVerified(SAVED_PLAN_DATA_KEY, snapshot.flat, assertCurrent);
  if (snapshot.count === null) await removeVerified(SAVED_PLAN_COUNT_KEY, assertCurrent);
  else await setVerified(SAVED_PLAN_COUNT_KEY, snapshot.count, assertCurrent);
  if (snapshot.formatVersion === null) await removeVerified(SAVED_PLAN_FORMAT_KEY, assertCurrent);
  else await setVerified(SAVED_PLAN_FORMAT_KEY, snapshot.formatVersion, assertCurrent);
  if (JSON.stringify(await readCanonical()) !== JSON.stringify(snapshot)) throw new SavedPlanRecordError("verification-failed");
  assertCurrent();
};

// A committed pointer no longer needs undo data to read. Keep its pointer and
// allocation inventory until every cleanup has succeeded, allowing safe retry.
const cleanup = async (inventory: SavedPlanRecordInventory, keepCanonicalChunks: number, assertCurrent: AssertCurrent): Promise<void> => {
  let failure: unknown;
  for (let index = keepCanonicalChunks; index < inventory.canonicalChunks; index++) {
    try { await removeVerified(savedPlanChunkKey(index), assertCurrent); } catch (error) { failure ??= error; }
  }
  for (let index = 0; index < inventory.journalChunks; index++) {
    try { await removeVerified(savedPlanJournalChunkKey(index), assertCurrent); } catch (error) { failure ??= error; }
  }
  if (failure) throw failure;
  await removeVerified(SAVED_PLAN_JOURNAL_INVENTORY_KEY, assertCurrent);
};

const tryCleanup = async (inventory: SavedPlanRecordInventory, keep: number, assertCurrent: AssertCurrent): Promise<boolean> => {
  try {
    await cleanup(inventory, keep, assertCurrent);
    return true;
  } catch (error) {
    // A fully verified committed/restored record stays usable when only GC
    // fails. Preserve its pointer/inventory for retry before the next mutation.
    assertCurrent();
    if (sanitize(error).code === "operation-invalidated") throw error;
    return false;
  }
};

/**
 * UNLOCKED: caller must hold runBasicPlanRecordTransaction for the entire
 * read/modify/write. A prepared journal rolls back to its authenticated prior
 * raw record; a committed pointer retains the new canonical format-5 record.
 */
export const recoverSavedPlanRecord = async (assertCurrent: AssertCurrent): Promise<void> => {
  try {
    assertCurrent();
    const rawPointer = await SecureStore.getItemAsync(SAVED_PLAN_JOURNAL_POINTER_KEY);
    if (rawPointer === null) return; // Incomplete journal staging never hides canonical data.
    const pointer = pointerFromRaw(rawPointer);
    if (pointer.state === "prepared") {
      const previous = await readUndo(pointer);
      await writeSnapshot(previous, assertCurrent);
      // Only now may the undo journal be discarded. An interrupted rollback
      // before this deletion is repeatable, including an originally empty plan.
      await removeVerified(SAVED_PLAN_JOURNAL_POINTER_KEY, assertCurrent);
      await tryCleanup(pointer, previous.chunks.length, assertCurrent);
    } else {
      const current = await readCanonical();
      if (current.formatVersion !== "5" || resultOf(current).record === null) throw new SavedPlanRecordError("invalid-record");
      if (await tryCleanup(pointer, current.chunks.length, assertCurrent)) {
        try { await removeVerified(SAVED_PLAN_JOURNAL_POINTER_KEY, assertCurrent); }
        catch { assertCurrent(); /* A lingering committed pointer is safe to retry. */ }
      }
    }
    assertCurrent();
  } catch (error) { throw sanitize(error); }
};

/** UNLOCKED; never turn incomplete/corrupt storage into an empty plan. */
export const readSavedPlanRecord = async (assertCurrent: AssertCurrent): Promise<SavedPlanRecord> => {
  try {
    await recoverSavedPlanRecord(assertCurrent);
    const result = resultOf(await readCanonical());
    assertCurrent();
    return result;
  } catch (error) { throw sanitize(error); }
};

/**
 * UNLOCKED. Keep the released flat/chunk keys and encrypted format 5. A durable
 * encrypted undo copy is verified before the prepared pointer permits canonical
 * mutation. One atomic per-key pointer replacement commits only after native
 * read-back of all canonical data and the format key. No plaintext backup is
 * written, including when the previous record was a retired plaintext format.
 */
export const writeSavedPlanRecord = async (encryptedNew: string, assertCurrent: AssertCurrent): Promise<void> => {
  try {
    assertCurrent();
    if (typeof encryptedNew !== "string" || !encryptedNew.startsWith("RN1.")) throw new SavedPlanRecordError("invalid-record");
    if (encryptedNew.length > SAVED_PLAN_MAX_LENGTH) throw new SavedPlanRecordError("record-too-large");
    await recoverSavedPlanRecord(assertCurrent);
    if (await SecureStore.getItemAsync(SAVED_PLAN_JOURNAL_POINTER_KEY) !== null) {
      throw new SavedPlanRecordError("storage-unavailable");
    }
    const previous = await readCanonical();
    const priorInventory = await readInventory();
    // Remove abandoned, unprepared staging before reusing the journal keys.
    await cleanup(priorInventory, previous.chunks.length, assertCurrent);
    const id = Array.from(generateSecureBytes(16), byte => byte.toString(16).padStart(2, "0")).join("");
    const encryptedUndo = await encryptData(JSON.stringify({ version: 1, id, previous }));
    if (!encryptedUndo.startsWith("RN1.")) throw new SavedPlanRecordError("verification-failed");
    const journalChunks = Math.ceil(encryptedUndo.length / SAVED_PLAN_JOURNAL_CHUNK_SIZE);
    if (journalChunks > SAVED_PLAN_JOURNAL_MAX_CHUNKS) throw new SavedPlanRecordError("record-too-large");
    const chunks: string[] = [];
    if (encryptedNew.length > SAVED_PLAN_CHUNK_SIZE) {
      for (let offset = 0; offset < encryptedNew.length; offset += SAVED_PLAN_CHUNK_SIZE) chunks.push(encryptedNew.slice(offset, offset + SAVED_PLAN_CHUNK_SIZE));
    }
    const next: Snapshot = {
      flat: chunks.length ? null : encryptedNew,
      count: chunks.length ? String(chunks.length) : null,
      chunks,
      formatVersion: "5",
    };
    const inventory: SavedPlanRecordInventory = {
      version: 1,
      canonicalChunks: Math.max(previous.chunks.length, chunks.length),
      journalChunks,
    };
    await setVerified(SAVED_PLAN_JOURNAL_INVENTORY_KEY, JSON.stringify(inventory), assertCurrent);
    for (let index = 0; index < journalChunks; index++) {
      await setVerified(savedPlanJournalChunkKey(index), encryptedUndo.slice(index * SAVED_PLAN_JOURNAL_CHUNK_SIZE, (index + 1) * SAVED_PLAN_JOURNAL_CHUNK_SIZE), assertCurrent);
    }
    const pointer: Pointer = { version: 1, state: "prepared", id, journalChunks, journalLength: encryptedUndo.length, canonicalChunks: inventory.canonicalChunks };
    if (JSON.stringify(await readUndo(pointer)) !== JSON.stringify(previous)) throw new SavedPlanRecordError("verification-failed");
    await setVerified(SAVED_PLAN_JOURNAL_POINTER_KEY, JSON.stringify(pointer), assertCurrent);
    await writeSnapshot(next, assertCurrent);
    assertCurrent();
    await setVerified(SAVED_PLAN_JOURNAL_POINTER_KEY, JSON.stringify({ ...pointer, state: "committed" }), assertCurrent);
    await cleanup(inventory, chunks.length, assertCurrent);
    await removeVerified(SAVED_PLAN_JOURNAL_POINTER_KEY, assertCurrent);
  } catch (error) { throw sanitize(error); }
};
