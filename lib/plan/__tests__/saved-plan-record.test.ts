import * as SecureStore from "expo-secure-store";
import { decryptData, encryptData } from "../../../app/utils/encryption-utils";
import { readSavedPlanRecord, writeSavedPlanRecord } from "../saved-plan-record";
import {
  SAVED_PLAN_DATA_KEY as DATA, SAVED_PLAN_COUNT_KEY as COUNT,
  SAVED_PLAN_FORMAT_KEY as FORMAT, SAVED_PLAN_JOURNAL_POINTER_KEY as POINTER,
  SAVED_PLAN_JOURNAL_INVENTORY_KEY as INVENTORY,
  SAVED_PLAN_CHUNK_SIZE, SAVED_PLAN_MAX_CHUNKS,
  SAVED_PLAN_JOURNAL_MAX_CHUNKS, savedPlanChunkKey as chunkKey,
  savedPlanJournalChunkKey as undoKey, clearSavedPlanRecordStorage,
} from "../saved-plan-record-storage";

// Exercise real AEAD, journal, read-back and recovery; replace only native
// keychain/authentication/randomness with synthetic test boundaries.
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const records = new Map<string, string>();
const get = jest.mocked(SecureStore.getItemAsync);
const set = jest.mocked(SecureStore.setItemAsync);
const remove = jest.mocked(SecureStore.deleteItemAsync);
const current = () => undefined;
const installStore = () => {
  get.mockReset().mockImplementation(async key => records.get(key) ?? null);
  set.mockReset().mockImplementation(async (key, value) => { records.set(key, value); });
  remove.mockReset().mockImplementation(async key => { records.delete(key); });
};
const seed = (record: string | null, format: string | null, chunked = false) => {
  if (record !== null) {
    if (chunked) {
      const chunks = [record.slice(0, 3), record.slice(3)];
      records.set(COUNT, "2");
      chunks.forEach((value, index) => records.set(chunkKey(index), value));
    } else records.set(DATA, record);
  }
  if (format !== null) records.set(FORMAT, format);
};
const journalKeys = () => [...records.keys()].filter(key => key.startsWith("saved_plan_undo_v1"));
const flatCiphertext = async () => encryptData(JSON.stringify({ messages: ["Synthetic new message"] }));
const chunkedCiphertext = async () => encryptData(JSON.stringify({ messages: ["Synthetic message. ".repeat(250)] }));

describe("recoverable released-client saved message record", () => {
  beforeEach(() => { records.clear(); installStore(); });

  it.each([null, "1", "2", "3", "4", "5", "future-version"])("reads raw legacy records without changing format %s", async format => {
    seed("synthetic raw record", format);
    expect(await readSavedPlanRecord(current)).toEqual({ record: "synthetic raw record", formatVersion: format });
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("accepts the format5-only empty marker left by released migrateToNewFormat", async () => {
    expect(await readSavedPlanRecord(current)).toEqual({ record: null, formatVersion: null });
    records.set(FORMAT, "5");
    expect(await readSavedPlanRecord(current)).toEqual({ record: null, formatVersion: "5" });
    const value = await flatCiphertext();
    await writeSavedPlanRecord(value, current);
    expect(await readSavedPlanRecord(current)).toEqual({ record: value, formatVersion: "5" });
  });

  it.each(["", "0", "-1", "2junk", "01", "1.2", "NaN", String(SAVED_PLAN_MAX_CHUNKS + 1)])("rejects invalid count %s instead of returning empty or a stale flat record", async count => {
    records.set(DATA, "stale flat copy");
    records.set(COUNT, count);
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "invalid-metadata" });
    expect(set).not.toHaveBeenCalled();
  });

  it("rejects a missing or empty authoritative chunk", async () => {
    seed("synthetic previous record", "5", true);
    records.delete(chunkKey(1));
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "incomplete-record" });
    records.set(chunkKey(1), "");
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "incomplete-record" });
  });

  it.each([false, true])("writes existing format5 with released canonical keys (chunked=%s)", async chunked => {
    seed("synthetic old plaintext", "3", true);
    records.set(DATA, "older stale flat bytes");
    const value = chunked ? await chunkedCiphertext() : await flatCiphertext();
    await writeSavedPlanRecord(value, current);
    expect(await readSavedPlanRecord(current)).toEqual({ record: value, formatVersion: "5" });
    expect(await decryptData(value)).toContain("Synthetic");
    if (chunked) {
      expect(records.has(DATA)).toBe(false);
      const count = Number(records.get(COUNT));
      expect(count).toBe(Math.ceil(value.length / SAVED_PLAN_CHUNK_SIZE));
      for (let index = 0; index < count; index++) expect(records.get(chunkKey(index))!.length).toBeLessThanOrEqual(SAVED_PLAN_CHUNK_SIZE);
    } else {
      expect(records.get(DATA)).toBe(value);
      expect(records.has(COUNT)).toBe(false);
      expect(records.has(chunkKey(0))).toBe(false);
      expect(records.has(chunkKey(1))).toBe(false);
    }
    expect(journalKeys()).toEqual([]);
  });

  it("never stages plaintext undo data, including retired plaintext records", async () => {
    seed("PRIVATE_SYNTHETIC_OLD_PLAN", "1");
    const value = await flatCiphertext();
    await writeSavedPlanRecord(value, current);
    const journalWrites = set.mock.calls.filter(([key]) => key.startsWith("saved_plan_undo_v1"));
    expect(journalWrites.length).toBeGreaterThan(0);
    journalWrites.forEach(([, written]) => expect(written).not.toContain("PRIVATE_SYNTHETIC_OLD_PLAN"));
    expect(set.mock.calls.some(([key, value]) => key === undoKey(0) && value.startsWith("RN1."))).toBe(true);
  });

  it.each(["empty", "flat plaintext", "chunked encrypted"])("recovers old or new valid data after every native mutation (%s)", async mode => {
    const old = mode === "empty" ? null : mode === "flat plaintext" ? '{"private":"synthetic previous plan"}' : await encryptData("synthetic previous encrypted plan");
    const format = mode === "empty" ? null : mode === "flat plaintext" ? "1" : "5";
    seed(old, format, mode === "chunked encrypted");
    if (mode === "chunked encrypted") records.set(DATA, "preserve stale flat bytes exactly");
    const value = await chunkedCiphertext();
    const original = new Map(records);
    let mutationCount = 0;
    set.mockImplementation(async (key, data) => { records.set(key, data); mutationCount++; });
    remove.mockImplementation(async key => { records.delete(key); mutationCount++; });
    await writeSavedPlanRecord(value, current);
    const totalMutations = mutationCount;
    expect(totalMutations).toBeGreaterThan(10);

    for (const timing of ["before", "after"]) {
      for (let cut = 1; cut <= totalMutations; cut++) {
        records.clear(); original.forEach((data, key) => records.set(key, data));
        installStore();
        let mutations = 0;
        let committed = false;
        const interrupt = (mutate: () => void, isCommit: boolean) => {
          mutations++;
          if (timing === "before" && mutations === cut) throw new Error("synthetic process interruption");
          mutate();
          if (isCommit) committed = true;
          if (timing === "after" && mutations === cut) throw new Error("synthetic process interruption");
        };
        set.mockImplementation(async (key, data) => interrupt(() => { records.set(key, data); }, key === POINTER && JSON.parse(data).state === "committed"));
        remove.mockImplementation(async key => interrupt(() => { records.delete(key); }, false));
        await expect(writeSavedPlanRecord(value, current)).rejects.toBeInstanceOf(Error);
        installStore();
        const expected = committed ? { record: value, formatVersion: "5" } : { record: old, formatVersion: format };
        expect(await readSavedPlanRecord(current)).toEqual(expected);
        if (!committed && old !== null) {
          // Recovery restores each original raw chunk, count, flat and format.
          for (const key of [DATA, COUNT, FORMAT, chunkKey(0), chunkKey(1)]) {
            expect(records.get(key)).toBe(original.get(key));
          }
        }
        // Unprepared staging remains non-authoritative and is reusable.
        await writeSavedPlanRecord(value, current);
        expect(await readSavedPlanRecord(current)).toEqual({ record: value, formatVersion: "5" });
        expect(journalKeys()).toEqual([]);
      }
    }
  });

  const interruptPrepared = async () => {
    const value = await chunkedCiphertext();
    set.mockImplementation(async (key, data) => {
      if (key === chunkKey(1)) throw new Error("synthetic interruption");
      records.set(key, data);
    });
    await expect(writeSavedPlanRecord(value, current)).rejects.toThrow();
    installStore();
    expect(JSON.parse(records.get(POINTER)!).state).toBe("prepared");
    return value;
  };

  it("fails closed on damaged authenticated undo data rather than trusting partially replaced canonical data", async () => {
    seed("synthetic previous plan", "3");
    await interruptPrepared();
    const before = new Map(records);
    const value = records.get(undoKey(0))!;
    records.set(undoKey(0), `${value.slice(0, -1)}!`);
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "decryption-failed" });
    expect(records.get(DATA)).toBe(before.get(DATA));
    expect(records.has(POINTER)).toBe(true);
  });

  it("does not overwrite an unreadable existing plan", async () => {
    records.set(COUNT, "2");
    records.set(chunkKey(0), "synthetic first chunk");
    const value = await flatCiphertext();
    set.mockClear();
    await expect(writeSavedPlanRecord(value, current)).rejects.toMatchObject({ code: "incomplete-record" });
    expect(set).not.toHaveBeenCalled();
  });

  it("detects native writes that resolve without persisting their value", async () => {
    seed("synthetic previous plan", "1");
    const value = await chunkedCiphertext();
    set.mockImplementation(async (key, data) => { if (key !== chunkKey(0)) records.set(key, data); });
    await expect(writeSavedPlanRecord(value, current)).rejects.toMatchObject({ code: "verification-failed" });
    installStore();
    expect(await readSavedPlanRecord(current)).toEqual({ record: "synthetic previous plan", formatVersion: "1" });
  });

  it("invalidates before the atomic commit when a reset was requested during a native write", async () => {
    seed("synthetic previous plan", "1");
    const value = await flatCiphertext();
    let invalidated = false;
    set.mockImplementation(async (key, data) => { records.set(key, data); if (key === FORMAT) invalidated = true; });
    const assert = () => { if (invalidated) throw Object.assign(new Error("invalidated"), { code: "operation-invalidated" }); };
    await expect(writeSavedPlanRecord(value, assert)).rejects.toMatchObject({ code: "operation-invalidated" });
    expect(set.mock.calls.some(([key, data]) => key === POINTER && JSON.parse(data).state === "committed")).toBe(false);
    installStore();
    expect(await readSavedPlanRecord(current)).toEqual({ record: "synthetic previous plan", formatVersion: "1" });
  });

  it("keeps committed new data authoritative when journal cleanup is interrupted", async () => {
    seed("synthetic previous plan", "1");
    const value = await flatCiphertext();
    remove.mockImplementation(async key => { if (key === undoKey(0)) throw new Error("synthetic deletion failure"); records.delete(key); });
    await expect(writeSavedPlanRecord(value, current)).rejects.toThrow();
    expect(JSON.parse(records.get(POINTER)!).state).toBe("committed");
    expect(await readSavedPlanRecord(current)).toEqual({ record: value, formatVersion: "5" });
    await expect(writeSavedPlanRecord(value, current)).rejects.toMatchObject({ code: "storage-unavailable" });
    // No decryption of a partially cleaned journal is required after commit.
    records.delete(undoKey(0));
    installStore();
    expect(await readSavedPlanRecord(current)).toEqual({ record: value, formatVersion: "5" });
    expect(journalKeys()).toEqual([]);
  });

  it("fails closed when canonical committed chunks are later missing", async () => {
    const value = await chunkedCiphertext();
    remove.mockImplementation(async key => { if (key === undoKey(0)) throw new Error("synthetic deletion failure"); records.delete(key); });
    await expect(writeSavedPlanRecord(value, current)).rejects.toThrow();
    installStore();
    records.delete(chunkKey(1));
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "incomplete-record" });
  });

  it("retries an interrupted rollback without deleting its undo evidence", async () => {
    seed("synthetic previous plan", "3", true);
    await interruptPrepared();
    set.mockImplementation(async (key, data) => { if (key === COUNT) throw new Error("synthetic rollback interruption"); records.set(key, data); });
    await expect(readSavedPlanRecord(current)).rejects.toThrow();
    expect(records.has(POINTER)).toBe(true);
    expect(records.has(undoKey(0))).toBe(true);
    installStore();
    expect(await readSavedPlanRecord(current)).toEqual({ record: "synthetic previous plan", formatVersion: "3" });
  });

  it("removes canonical, staged and orphan record copies on reset, without deleting the encryption key itself", async () => {
    seed("synthetic previous plan", "3");
    await interruptPrepared();
    const registeredAllocation = JSON.parse(records.get(INVENTORY)!).canonicalChunks;
    records.set(chunkKey(registeredAllocation - 1), "registered interrupted-writer orphan");
    const keyNames = [...records.keys()].filter(key => key.includes("encryption_key"));
    await clearSavedPlanRecordStorage();
    expect([...records.keys()]).toEqual(keyNames);
    expect(await readSavedPlanRecord(current)).toEqual({ record: null, formatVersion: null });
  });

  it("continues all sensitive deletions on reset failure and retains a durable unreadable fence for retry", async () => {
    seed("synthetic previous plan", "3");
    await interruptPrepared();
    remove.mockImplementation(async key => { if (key === undoKey(0)) throw new Error("synthetic deletion failure"); records.delete(key); });
    await expect(clearSavedPlanRecordStorage()).rejects.toMatchObject({ code: "reset-failed" });
    expect(remove).toHaveBeenCalledWith(chunkKey(JSON.parse(records.get(INVENTORY)!).canonicalChunks - 1));
    expect(records.get(POINTER)).toBe(JSON.stringify({ version: 1, state: "clearing" }));
    expect(records.has(INVENTORY)).toBe(true);
    await expect(readSavedPlanRecord(current)).rejects.toMatchObject({ code: "reset-incomplete" });
    installStore();
    await clearSavedPlanRecordStorage();
    expect(journalKeys()).toEqual([]);
  });

  it("sweeps the entire bounded journal namespace when reset metadata is corrupt", async () => {
    records.set(INVENTORY, '{"journalChunks":"broken"}');
    records.set(undoKey(SAVED_PLAN_JOURNAL_MAX_CHUNKS - 1), "orphan ciphertext");
    await clearSavedPlanRecordStorage();
    expect(records.size).toBe(0);
    expect(remove).toHaveBeenCalledWith(undoKey(SAVED_PLAN_JOURNAL_MAX_CHUNKS - 1));
  });

  it("uses only the healthy canonical count during an ordinary reset", async () => {
    seed("synthetic previous plan", "5", true);
    await clearSavedPlanRecordStorage();
    expect(remove).toHaveBeenCalledWith(chunkKey(1));
    expect(remove).not.toHaveBeenCalledWith(chunkKey(2));
    expect(remove.mock.calls.length).toBeLessThan(10);
  });

  it("sweeps all bounded canonical chunks when the stored count is corrupt", async () => {
    records.set(COUNT, "broken");
    records.set(chunkKey(SAVED_PLAN_MAX_CHUNKS - 1), "orphan ciphertext");
    await clearSavedPlanRecordStorage();
    expect(records.size).toBe(0);
    expect(remove).toHaveBeenCalledWith(chunkKey(SAVED_PLAN_MAX_CHUNKS - 1));
  });

  it("rejects oversized and non-AEAD new records before touching legacy data", async () => {
    seed("synthetic previous plan", "1");
    await expect(writeSavedPlanRecord("plaintext must never be written", current)).rejects.toMatchObject({ code: "invalid-record" });
    await expect(writeSavedPlanRecord(`RN1.${"a".repeat(SAVED_PLAN_MAX_CHUNKS * SAVED_PLAN_CHUNK_SIZE)}`, current)).rejects.toMatchObject({ code: "record-too-large" });
    expect(set).not.toHaveBeenCalled();
  });
});
