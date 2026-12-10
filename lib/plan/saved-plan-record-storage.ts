import * as SecureStore from "expo-secure-store";

/** The released clients' canonical keys and format are deliberately unchanged. */
export const SAVED_PLAN_DATA_KEY = "emergency_plan_data";
export const SAVED_PLAN_COUNT_KEY = "emergency_data_chunk_count";
export const SAVED_PLAN_FORMAT_KEY = "emergency_data_format_version";
export const savedPlanChunkKey = (index: number) => `emergency_data_chunk_${index}`;
export const SAVED_PLAN_CHUNK_SIZE = 1800;
// Over 7 million ciphertext characters; reject before touching a larger record.
// This is a resource ceiling, not truncation or a migration limit.
export const SAVED_PLAN_MAX_CHUNKS = 4096;
export const SAVED_PLAN_MAX_LENGTH = SAVED_PLAN_CHUNK_SIZE * SAVED_PLAN_MAX_CHUNKS;

export const SAVED_PLAN_JOURNAL_PREFIX = "saved_plan_undo_v1";
export const SAVED_PLAN_JOURNAL_POINTER_KEY = `${SAVED_PLAN_JOURNAL_PREFIX}_pointer`;
export const SAVED_PLAN_JOURNAL_INVENTORY_KEY = `${SAVED_PLAN_JOURNAL_PREFIX}_inventory`;
export const savedPlanJournalChunkKey = (index: number) => `${SAVED_PLAN_JOURNAL_PREFIX}_chunk_${index}`;
export const SAVED_PLAN_JOURNAL_CHUNK_SIZE = 1800;
// The encrypted undo envelope can expand legacy Unicode/plaintext records.
export const SAVED_PLAN_JOURNAL_MAX_CHUNKS = 32768;

export type SavedPlanRecordFailure =
  | "invalid-metadata" | "incomplete-record" | "invalid-record"
  | "storage-unavailable" | "decryption-failed" | "verification-failed"
  | "record-too-large" | "reset-incomplete" | "reset-failed"
  | "operation-invalidated";

/** No serialized plan, ciphertext, or native exception appears in errors. */
export class SavedPlanRecordError extends Error {
  constructor(readonly code: SavedPlanRecordFailure) {
    super(`Saved plan record: ${code}`);
    this.name = "SavedPlanRecordError";
  }
}

export interface SavedPlanRecordInventory {
  version: 1;
  canonicalChunks: number;
  journalChunks: number;
}

export const boundedCount = (value: unknown, maximum: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum;

export const isSavedPlanRecordInventory = (value: unknown): value is SavedPlanRecordInventory => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === 3 && item.version === 1 &&
    boundedCount(item.canonicalChunks, SAVED_PLAN_MAX_CHUNKS) &&
    boundedCount(item.journalChunks, SAVED_PLAN_JOURNAL_MAX_CHUNKS);
};

/**
 * Crypto-free, UNLOCKED reset participant. Call inside withBasicPlanRecordReset,
 * before deleting encryption keys. Never attempts to recover/restore a plan.
 *
 * Expo SecureStore cannot enumerate keys. Healthy records use their registered
 * counts; corrupt metadata/unknown interrupted states use the complete bounded
 * namespace. Journal allocation registers every prospective chunk before any
 * write, including trailing orphans. Failed
 * deletes never prevent attempts on the remaining keys. Metadata remains until
 * all sensitive chunks are gone so another reset can retry.
 */
export const clearSavedPlanRecordStorage = async (): Promise<void> => {
  let journalChunks = SAVED_PLAN_JOURNAL_MAX_CHUNKS;
  let canonicalChunks = SAVED_PLAN_MAX_CHUNKS;
  let hasMetadata = false;
  try {
    const raw = await SecureStore.getItemAsync(SAVED_PLAN_JOURNAL_INVENTORY_KEY);
    const pointer = await SecureStore.getItemAsync(SAVED_PLAN_JOURNAL_POINTER_KEY);
    hasMetadata = raw !== null || pointer !== null;
    if (raw !== null) {
      const inventory: unknown = JSON.parse(raw);
      if (isSavedPlanRecordInventory(inventory)) {
        journalChunks = inventory.journalChunks;
        canonicalChunks = inventory.canonicalChunks;
      }
    } else {
      // New journal chunks are never written before this inventory. An absent
      // inventory and pointer cannot have been produced by a journal writer.
      if (pointer === null) journalChunks = 0;
    }
    const count = await SecureStore.getItemAsync(SAVED_PLAN_COUNT_KEY);
    const flat = await SecureStore.getItemAsync(SAVED_PLAN_DATA_KEY);
    const format = await SecureStore.getItemAsync(SAVED_PLAN_FORMAT_KEY);
    if (count !== null || flat !== null || format !== null) hasMetadata = true;
    if (raw === null && pointer === null) {
      if (count !== null && /^[1-9]\d*$/.test(count) && boundedCount(Number(count), SAVED_PLAN_MAX_CHUNKS)) canonicalChunks = Number(count);
      else if (count === null) canonicalChunks = 0;
    }
  } catch { hasMetadata = true; /* Fall back to the complete journal namespace. */ }

  let failed = false;
  const markClearing = async () => {
    try {
      await SecureStore.setItemAsync(SAVED_PLAN_JOURNAL_POINTER_KEY, JSON.stringify({ version: 1, state: "clearing" }));
    } catch { failed = true; }
  };
  if (hasMetadata) await markClearing();
  const remove = async (key: string) => {
    try { await SecureStore.deleteItemAsync(key); } catch { failed = true; }
  };
  await remove(SAVED_PLAN_DATA_KEY);
  for (let index = 0; index < canonicalChunks; index++) await remove(savedPlanChunkKey(index));
  for (let index = 0; index < journalChunks; index++) await remove(savedPlanJournalChunkKey(index));
  if (failed) {
    if (!hasMetadata) await markClearing();
    throw new SavedPlanRecordError("reset-failed");
  }

  // Keep a durable reset fence if deleting metadata fails. Reads must not
  // interpret a partly wiped record as a new, empty plan.
  await remove(SAVED_PLAN_COUNT_KEY);
  await remove(SAVED_PLAN_FORMAT_KEY);
  await remove(SAVED_PLAN_JOURNAL_INVENTORY_KEY);
  if (!failed) await remove(SAVED_PLAN_JOURNAL_POINTER_KEY);
  if (failed) throw new SavedPlanRecordError("reset-failed");
};
