import * as SecureStore from "expo-secure-store";
import { encryptData, decryptData, decryptDataReadOnly } from "../../../app/utils/encryption-utils";
import {
  BASIC_PLAN_RECORD_CHUNK_SIZE,
  BASIC_PLAN_RECORD_KEYS,
  BASIC_PLAN_RECORD_MAX_CHUNKS,
  BASIC_PLAN_RECORD_PREFIX,
  clearBasicPlanRecord,
  loadBasicPlanRecord,
  peekBasicPlanRecord,
  updateBasicPlanRecord,
  writeBasicPlanRecord,
} from "../recoverable-plan-record";
import {
  BASIC_PLAN_RECORD_POINTER_KEY as pointerKey,
  basicPlanRecordChunkKey as chunkKey,
  basicPlanRecordManifestKey as manifestKey,
  withBasicPlanRecordReset,
} from "../basic-plan-record-storage";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("../../../app/utils/encryption-utils", () => ({
  encryptData: jest.fn(),
  decryptData: jest.fn(),
  decryptDataReadOnly: jest.fn(),
}));

describe("recoverable encrypted Basic Plan record", () => {
  const store = new Map<string, string>();
  const ciphertexts = new Map<string, string>();
  const get = jest.mocked(SecureStore.getItemAsync);
  const set = jest.mocked(SecureStore.setItemAsync);
  const remove = jest.mocked(SecureStore.deleteItemAsync);
  const encrypt = jest.mocked(encryptData);
  const decrypt = jest.mocked(decryptData);
  let ciphertextId = 0;

  const seal = (plaintext: string) => {
    const encrypted = `RN1.${++ciphertextId}.` + "x".repeat(plaintext.length * 2);
    ciphertexts.set(encrypted, plaintext);
    return encrypted;
  };
  const pointer = () => JSON.parse(store.get(pointerKey)!);
  const manifest = (slot: "a" | "b") => JSON.parse(store.get(manifestKey(slot))!);
  const activeCiphertext = () => {
    const current = pointer();
    return Array.from({ length: manifest(current.slot).chunkCount }, (_, index) =>
      store.get(chunkKey(current.slot, index))!
    ).join("");
  };
  const defaultSet = async (key: string, value: string) => { store.set(key, value); };
  const expectReady = async (value: unknown) => {
    expect(await loadBasicPlanRecord()).toEqual({ status: "ready", value });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    ciphertexts.clear();
    ciphertextId = 0;
    get.mockImplementation(async (key) => store.get(key) ?? null);
    set.mockImplementation(defaultSet);
    remove.mockImplementation(async (key) => { store.delete(key); });
    encrypt.mockImplementation(async (plaintext) => seal(plaintext));
    decrypt.mockImplementation(async (encrypted) => {
      const plaintext = ciphertexts.get(encrypted);
      if (plaintext === undefined) throw new Error("Untrusted error with private contents");
      return plaintext;
    });
    jest.mocked(decryptDataReadOnly).mockImplementation(async encrypted => {
      const plaintext = ciphertexts.get(encrypted);
      if (plaintext === undefined) throw new Error("Untrusted optional read");
      return plaintext;
    });
  });

  it("peeks at the committed envelope with the read-only decryptor and no storage writes", async () => {
    const value = { revision: 1, future: "retained" };
    await writeBasicPlanRecord(value);
    jest.clearAllMocks();
    expect(await peekBasicPlanRecord()).toEqual({ status: "ready", value });
    expect(decryptDataReadOnly).toHaveBeenCalledTimes(1);
    expect(decrypt).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("rejects an advisory value when its committed pointer changes during decryption", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    jest.mocked(decryptDataReadOnly).mockImplementation(async encrypted => {
      const plaintext = ciphertexts.get(encrypted)!;
      store.set(pointerKey, JSON.stringify({ ...pointer(), generation: pointer().generation + 1 }));
      return plaintext;
    });
    expect(await peekBasicPlanRecord()).toEqual({ status: "unreadable", reason: "operation-invalidated" });
  });

  it("does not select an orphan slot or heal a failed optional decryption", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    await writeBasicPlanRecord({ revision: 2 });
    jest.clearAllMocks();
    jest.mocked(decryptDataReadOnly).mockRejectedValue(new Error("Missing read-only key"));
    expect(await peekBasicPlanRecord()).toEqual({ status: "unreadable", reason: "decryption-failed" });
    expect(set).not.toHaveBeenCalled();
    expect(decryptDataReadOnly).toHaveBeenCalledTimes(1);
  });

  it("does not acquire the mutation queue while an optional native peek is stalled", async () => {
    let release!: (value: string | null) => void;
    let stalled = false;
    get.mockImplementation(async key => {
      if (key === pointerKey && !stalled) { stalled = true; return new Promise(resolve => { release = resolve; }); }
      return store.get(key) ?? null;
    });
    const peeking = peekBasicPlanRecord();
    await Promise.resolve();
    await writeBasicPlanRecord({ revision: 1 });
    await expectReady({ revision: 1 });
    release(null);
    expect(await peeking).toEqual({ status: "unreadable", reason: "operation-invalidated" });
  });

  it("revokes an old decrypted hint after a completed reset even when slot/generation restart identically", async () => {
    await writeBasicPlanRecord({ privateValue: "Old enabled intake" });
    const oldPointer = store.get(pointerKey);
    let entered!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    jest.mocked(decryptDataReadOnly).mockImplementation(async encrypted => {
      const oldPlaintext = ciphertexts.get(encrypted)!;
      entered();
      await held;
      return oldPlaintext;
    });
    const peeking = peekBasicPlanRecord();
    await reading;
    await clearBasicPlanRecord();
    await writeBasicPlanRecord({ privateValue: "New unrelated data" });
    expect(store.get(pointerKey)).toBe(oldPointer);
    release();
    expect(await peeking).toEqual({ status: "unreadable", reason: "operation-invalidated" });
  });

  it("distinguishes no committed record from an unreadable record", async () => {
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    expect(set).not.toHaveBeenCalled();
    store.set(pointerKey, "broken");
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "invalid-metadata" });
  });

  it("round trips JSON, Unicode and unknown domain fields through ciphertext only", async () => {
    const value = { name: "José العربية 🚨", notes: "private medical details", future: { anything: [1, null, false] } };
    await writeBasicPlanRecord(value);
    await expectReady(value);
    for (const stored of store.values()) {
      expect(stored).not.toContain("private medical details");
      expect(stored).not.toContain("José");
    }
    expect(encrypt).toHaveBeenCalledTimes(1);
    expect(decrypt).toHaveBeenCalledTimes(2); // Verify before commit and load.
  });

  it("supports an explicitly committed null value", async () => {
    await writeBasicPlanRecord(null);
    await expectReady(null);
    const updater = jest.fn();
    await expect(updateBasicPlanRecord(updater)).rejects.toThrow("invalid-record");
    expect(updater).not.toHaveBeenCalled();
  });

  it("alternates slots with monotonically increasing authenticated generations", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    expect(pointer()).toMatchObject({ slot: "a", generation: 1 });
    await writeBasicPlanRecord({ revision: 2 });
    expect(pointer()).toMatchObject({ slot: "b", generation: 2 });
    await writeBasicPlanRecord({ revision: 3 });
    expect(pointer()).toMatchObject({ slot: "a", generation: 3 });
    await expectReady({ revision: 3 });
  });

  it("registers every prospective chunk before staging and commits only after verification", async () => {
    const events: string[] = [];
    set.mockImplementation(async (key, value) => {
      events.push(key);
      store.set(key, value);
    });
    decrypt.mockImplementation(async (encrypted) => {
      events.push("verified");
      return ciphertexts.get(encrypted)!;
    });
    await writeBasicPlanRecord({ notes: "a".repeat(5000) });
    const count = manifest("a").chunkCount;
    expect(count).toBeGreaterThan(1);
    expect(events[0]).toBe(manifestKey("a"));
    expect(events.slice(1, count + 1)).toEqual(
      Array.from({ length: count }, (_, index) => chunkKey("a", index))
    );
    expect(events.slice(-2)).toEqual(["verified", pointerKey]);
    for (let index = 0; index < count; index++) {
      expect(store.get(chunkKey("a", index))!.length).toBeLessThanOrEqual(BASIC_PLAN_RECORD_CHUNK_SIZE);
    }
  });

  it("leaves the committed record untouched when encryption fails", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    const previousStore = new Map(store);
    encrypt.mockRejectedValueOnce(new Error("private input in platform error"));
    await expect(writeBasicPlanRecord({ revision: 2 })).rejects.toThrow("storage-unavailable");
    expect(store).toEqual(previousStore);
    await expectReady({ revision: 1 });
  });

  it("preserves the last commit after a middle chunk failure and enumerates its staged orphans", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    const previousPointer = store.get(pointerKey);
    set.mockImplementation(async (key, value) => {
      if (key === chunkKey("b", 1)) throw new Error("disk failure");
      store.set(key, value);
    });
    await expect(writeBasicPlanRecord({ notes: "b".repeat(4000) })).rejects.toThrow();
    expect(store.get(pointerKey)).toBe(previousPointer);
    expect(manifest("b").allocatedChunkCount).toBeGreaterThan(1);
    expect(store.has(chunkKey("b", 0))).toBe(true);
    await expectReady({ revision: 1 });
    await clearBasicPlanRecord();
    expect([...store.keys()]).toEqual([]);
  });

  it("preserves the last commit when the single commit pointer write fails", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    const previousPointer = store.get(pointerKey);
    set.mockImplementation(async (key, value) => {
      if (key === pointerKey) throw new Error("disk failure");
      store.set(key, value);
    });
    await expect(writeBasicPlanRecord({ revision: 2 })).rejects.toThrow();
    expect(store.get(pointerKey)).toBe(previousPointer);
    await expectReady({ revision: 1 });
  });

  it("treats an interrupted first save as uncommitted and removes its orphan chunks on reset", async () => {
    set.mockImplementation(async (key, value) => {
      if (key === chunkKey("a", 1)) throw new Error("interruption");
      store.set(key, value);
    });
    await expect(writeBasicPlanRecord({ notes: "a".repeat(4000) })).rejects.toThrow();
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    expect(store.has(manifestKey("a"))).toBe(true);
    expect(store.has(chunkKey("a", 0))).toBe(true);
    await clearBasicPlanRecord();
    expect(store.size).toBe(0);
  });

  it("does not commit a staged slot whose chunks cannot be read back", async () => {
    set.mockImplementation(async (key, value) => {
      if (key !== chunkKey("a", 0)) store.set(key, value);
    });
    await expect(writeBasicPlanRecord({ revision: 1 })).rejects.toThrow("incomplete-record");
    expect(store.has(pointerKey)).toBe(false);
  });

  it("does not commit a staged slot that fails authenticated decryption", async () => {
    decrypt.mockRejectedValueOnce(new Error("invalid tag"));
    await expect(writeBasicPlanRecord({ revision: 1 })).rejects.toThrow("decryption-failed");
    expect(store.has(pointerKey)).toBe(false);
  });

  it("never silently falls back to the previous generation when the committed ciphertext is corrupt", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    await writeBasicPlanRecord({ revision: 2 });
    ciphertexts.delete(activeCiphertext());
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "decryption-failed" });
    const updater = jest.fn();
    await expect(updateBasicPlanRecord(updater)).rejects.toThrow("decryption-failed");
    expect(updater).not.toHaveBeenCalled();
  });

  it.each(["manifest", "chunk"])("reports a missing committed %s as unreadable", async (part) => {
    await writeBasicPlanRecord({ revision: 1 });
    store.delete(part === "manifest" ? manifestKey("a") : chunkKey("a", 0));
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "incomplete-record" });
    await expect(writeBasicPlanRecord({ revision: 2 })).rejects.toThrow("incomplete-record");
  });

  it.each([
    { version: 2, state: "committed", slot: "a", generation: 1 },
    { version: 999, state: "committed", slot: "a", generation: 1 },
  ])("rejects unsupported pointer versions without reading any chunks", async (metadata) => {
    store.set(pointerKey, JSON.stringify(metadata));
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "unsupported-format" });
    expect(get.mock.calls).toEqual([[pointerKey]]);
  });

  it.each([
    {},
    { version: 1, state: "committed", slot: "c", generation: 1 },
    { version: 1, state: "committed", slot: "a", generation: -1 },
    { version: 1, state: "committed", slot: "a", generation: 1, unknown: true },
  ])("rejects corrupt pointer metadata: %j", async (metadata) => {
    store.set(pointerKey, JSON.stringify(metadata));
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "invalid-metadata" });
  });

  it.each([0, -1, 1.5, "2", BASIC_PLAN_RECORD_MAX_CHUNKS + 1, Number.MAX_SAFE_INTEGER])(
    "rejects an invalid/unbounded chunk count %p before chunk reads", async (chunkCount) => {
      await writeBasicPlanRecord({ revision: 1 });
      store.set(manifestKey("a"), JSON.stringify({ ...manifest("a"), chunkCount }));
      get.mockClear();
      expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "invalid-metadata" });
      expect(get.mock.calls).toEqual([[pointerKey], [manifestKey("a")]]);
    }
  );

  it.each([
    { version: 2 },
    { generation: 99 },
    { ciphertextLength: 1 },
    { allocatedChunkCount: 0 },
    { allocatedChunkCount: BASIC_PLAN_RECORD_MAX_CHUNKS + 1 },
    { unknown: true },
  ])("rejects inconsistent or unsupported slot metadata: %j", async (changes) => {
    await writeBasicPlanRecord({ notes: "x".repeat(3000) });
    store.set(manifestKey("a"), JSON.stringify({ ...manifest("a"), ...changes }));
    expect(await loadBasicPlanRecord()).toEqual({
      status: "unreadable", reason: changes.version === 2 ? "unsupported-format" : "invalid-metadata",
    });
  });

  it.each(["slot", "generation", "version", "json"])("rejects authenticated contents with an invalid %s", async (field) => {
    await writeBasicPlanRecord({ revision: 1 });
    const encrypted = activeCiphertext();
    const record = JSON.parse(ciphertexts.get(encrypted)!);
    if (field === "json") ciphertexts.set(encrypted, "not JSON");
    else ciphertexts.set(encrypted, JSON.stringify({ ...record, [field]: "invalid" }));
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "invalid-record" });
  });

  it.each([undefined, () => true, Symbol("unsupported"), BigInt(1)])(
    "rejects a non-serializable root value %p without writing", async (value) => {
      await expect(writeBasicPlanRecord(value)).rejects.toThrow("serialization-failed");
      expect(set).not.toHaveBeenCalled();
    }
  );

  it("rejects cyclic values without writing or exposing their contents", async () => {
    const value: Record<string, unknown> = { secret: "sensitive contents" };
    value.circular = value;
    await expect(writeBasicPlanRecord(value)).rejects.toThrow("serialization-failed");
    expect(set).not.toHaveBeenCalled();
  });

  it("rejects records beyond the bounded allocation without writing metadata", async () => {
    encrypt.mockResolvedValueOnce("x".repeat(BASIC_PLAN_RECORD_CHUNK_SIZE * BASIC_PLAN_RECORD_MAX_CHUNKS + 1));
    await expect(writeBasicPlanRecord({})).rejects.toThrow("record-too-large");
    expect(set).not.toHaveBeenCalled();
  });

  it("reports storage failures without logging or forwarding private platform errors", async () => {
    const log = jest.spyOn(console, "log").mockImplementation();
    const warn = jest.spyOn(console, "warn").mockImplementation();
    const error = jest.spyOn(console, "error").mockImplementation();
    try {
      get.mockRejectedValue(new Error("private medical contents"));
      expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "storage-unavailable" });
      await expect(writeBasicPlanRecord({})).rejects.toThrow("Basic plan record: storage-unavailable");
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      log.mockRestore(); warn.mockRestore(); error.mockRestore();
    }
  });

  it("serializes concurrent read/modify/writes so revision checks cannot race", async () => {
    await writeBasicPlanRecord({ revision: 0 });
    const increment = (current: unknown) => ({ revision: (current as { revision: number }).revision + 1 });
    const result = await Promise.all([updateBasicPlanRecord(increment), updateBasicPlanRecord(increment)]);
    expect(result).toEqual([{ revision: 1 }, { revision: 2 }]);
    await expectReady({ revision: 2 });
  });

  it("returns the current reference as a read-only resume without another commit", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    set.mockClear();
    encrypt.mockClear();
    expect(await updateBasicPlanRecord((current) => current)).toEqual({ revision: 1 });
    expect(set).not.toHaveBeenCalled();
    expect(encrypt).not.toHaveBeenCalled();
  });

  it("preserves domain validation errors from the atomic updater", async () => {
    const conflict = new Error("domain revision conflict");
    await expect(updateBasicPlanRecord(() => { throw conflict; })).rejects.toBe(conflict);
    expect(set).not.toHaveBeenCalled();
  });

  it("gives an updater null only when there is no committed record", async () => {
    const updater = jest.fn(() => ({ revision: 1 }));
    await updateBasicPlanRecord(updater);
    expect(updater).toHaveBeenCalledWith(null);
    await expectReady({ revision: 1 });
  });

  it("invalidates writes already queued when reset is requested, then allows new writes", async () => {
    const write = writeBasicPlanRecord({ stale: true });
    const rejectedWrite = expect(write).rejects.toMatchObject({ code: "operation-invalidated" });
    const clear = clearBasicPlanRecord();
    await Promise.all([rejectedWrite, clear]);
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    await writeBasicPlanRecord({ fresh: true });
    await expectReady({ fresh: true });
  });

  it("rejects writes requested during full reset and admits new writes only after reset settles", async () => {
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
    const events: string[] = [];
    const reset = withBasicPlanRecordReset(async (clearFailed) => {
      expect(clearFailed).toBe(false);
      events.push("key deletion started");
      start();
      await new Promise<void>((resolve) => { finish = resolve; });
      events.push("key deletion finished");
    });
    await started;
    encrypt.mockImplementation(async (plaintext) => {
      events.push("new record encrypted");
      return seal(plaintext);
    });
    const write = writeBasicPlanRecord({ fresh: true });
    const rejectedWrite = expect(write).rejects.toMatchObject({ code: "operation-invalidated" });
    await Promise.resolve();
    expect(encrypt).not.toHaveBeenCalled();
    finish();
    await Promise.all([reset, rejectedWrite]);
    expect(encrypt).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
    await writeBasicPlanRecord({ fresh: true });
    expect(events).toEqual(["key deletion started", "key deletion finished", "new record encrypted"]);
    await expectReady({ fresh: true });
  });

  it("releases the reset guard when full-wipe callback fails", async () => {
    const error = new Error("legacy cleanup failed");
    await expect(withBasicPlanRecordReset(async () => { throw error; })).rejects.toBe(error);
    await writeBasicPlanRecord({ fresh: true });
    await expectReady({ fresh: true });
  });

  it("runs full-wipe cleanup callback even if draft deletion fails", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    remove.mockRejectedValue(new Error("cannot delete draft"));
    const afterClear = jest.fn(async () => "continued legacy cleanup");
    expect(await withBasicPlanRecordReset(afterClear)).toBe("continued legacy cleanup");
    expect(afterClear).toHaveBeenCalledWith(true);
  });

  it("invalidates in-flight encrypted staging and prevents it from committing after a reset request", async () => {
    let start!: () => void;
    let finish!: (ciphertext: string) => void;
    let pendingPlaintext = "";
    const started = new Promise<void>((resolve) => { start = resolve; });
    encrypt.mockImplementationOnce(async (plaintext) => {
      pendingPlaintext = plaintext;
      start();
      return new Promise<string>((resolve) => { finish = resolve; });
    });
    const write = writeBasicPlanRecord({ stale: true });
    const rejectedWrite = expect(write).rejects.toMatchObject({ code: "operation-invalidated" });
    await started;
    const queuedWrite = writeBasicPlanRecord({ alsoStale: true });
    const rejectedQueued = expect(queuedWrite).rejects.toMatchObject({ code: "operation-invalidated" });
    const clear = clearBasicPlanRecord();
    finish(seal(pendingPlaintext));
    await Promise.all([rejectedWrite, rejectedQueued, clear]);
    expect(store.size).toBe(0);
    expect(set).not.toHaveBeenCalledWith(pointerKey, expect.stringContaining("committed"));
  });

  it("retains maximum allocated count when a shorter write reuses a larger staged slot", async () => {
    await writeBasicPlanRecord({ notes: "a".repeat(5000) });
    const oldAllocation = manifest("a").allocatedChunkCount;
    await writeBasicPlanRecord({ revision: 2 });
    await writeBasicPlanRecord({ revision: 3 });
    expect(manifest("a").chunkCount).toBeLessThan(oldAllocation);
    expect(manifest("a").allocatedChunkCount).toBe(oldAllocation);
    expect(store.has(chunkKey("a", oldAllocation - 1))).toBe(true);
    await clearBasicPlanRecord();
    expect(store.size).toBe(0);
    expect(remove).toHaveBeenCalledWith(chunkKey("a", oldAllocation - 1));
  });

  it("drains an in-flight chunk write before clearing staging and never commits the invalidated generation", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
    set.mockImplementation(async (key, value) => {
      store.set(key, value);
      if (key === chunkKey("b", 0)) {
        start();
        await new Promise<void>((resolve) => { finish = resolve; });
      }
    });
    set.mockClear();
    const write = writeBasicPlanRecord({ notes: "x".repeat(4000) });
    const rejectedWrite = expect(write).rejects.toMatchObject({ code: "operation-invalidated" });
    await started;
    const clear = clearBasicPlanRecord();
    finish();
    await Promise.all([rejectedWrite, clear]);
    expect(store.size).toBe(0);
    expect(set).not.toHaveBeenCalledWith(pointerKey, expect.stringContaining("committed"));
  });

  it("does not report a canceled read as a new empty record", async () => {
    const read = loadBasicPlanRecord();
    const clear = clearBasicPlanRecord();
    expect(await read).toEqual({ status: "unreadable", reason: "reset-incomplete" });
    await clear;
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
  });

  it("removes both slots and all registered chunks, retaining unrelated legacy/key records", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    await writeBasicPlanRecord({ revision: 2 });
    store.set("emergency_plan_data", "legacy record");
    store.set("emergency_plan_encryption_key_aead", "shared key");
    await clearBasicPlanRecord();
    expect([...store.keys()]).toEqual(["emergency_plan_data", "emergency_plan_encryption_key_aead"]);
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
  });

  it("keeps ordinary wipes fast when there was never a Basic Plan record", async () => {
    await clearBasicPlanRecord();
    expect(get).toHaveBeenCalledTimes(3);
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("uses allocated counts rather than a full sweep for healthy records", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    const count = manifest("a").allocatedChunkCount;
    await clearBasicPlanRecord();
    expect(remove).toHaveBeenCalledTimes(count + 3); // a chunks, both manifests, pointer.
  });

  it("falls back to bounded inventory for corrupt allocation metadata", async () => {
    store.set(manifestKey("a"), JSON.stringify({ chunkCount: Number.MAX_SAFE_INTEGER }));
    store.set(chunkKey("a", BASIC_PLAN_RECORD_MAX_CHUNKS - 1), "orphan");
    await clearBasicPlanRecord();
    expect(remove).toHaveBeenCalledWith(chunkKey("a", BASIC_PLAN_RECORD_MAX_CHUNKS - 1));
    expect(remove.mock.calls.length).toBeLessThanOrEqual(BASIC_PLAN_RECORD_KEYS.length);
    expect(store.size).toBe(0);
  });

  it("sweeps bounded keys even when allocation reads fail during reset", async () => {
    store.set(chunkKey("a", BASIC_PLAN_RECORD_MAX_CHUNKS - 1), "orphan");
    get.mockRejectedValue(new Error("storage read failure"));
    await clearBasicPlanRecord();
    expect(store.size).toBe(0);
    expect(remove).toHaveBeenCalledTimes(BASIC_PLAN_RECORD_KEYS.length);
  });

  it("surfaces failed deletion, continues cleanup, and keeps a durable marker until retry succeeds", async () => {
    await writeBasicPlanRecord({ notes: "x".repeat(3000) });
    await writeBasicPlanRecord({ revision: 2 });
    remove.mockImplementation(async (key) => {
      if (key === chunkKey("a", 0)) throw new Error("cannot delete");
      store.delete(key);
    });
    await expect(clearBasicPlanRecord()).rejects.toMatchObject({ code: "reset-failed" });
    expect(pointer()).toEqual({ version: 1, state: "clearing" });
    expect(store.has(manifestKey("a"))).toBe(true);
    expect(store.has(manifestKey("b"))).toBe(false);
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "reset-incomplete" });
    await expect(writeBasicPlanRecord({})).rejects.toThrow("reset-incomplete");
    remove.mockImplementation(async (key) => { store.delete(key); });
    await clearBasicPlanRecord();
    expect(store.size).toBe(0);
  });

  it("surfaces failure to remove the final reset marker and permits retry", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    remove.mockImplementation(async (key) => {
      if (key === pointerKey) throw new Error("cannot delete pointer");
      store.delete(key);
    });
    await expect(clearBasicPlanRecord()).rejects.toMatchObject({ code: "reset-failed" });
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "reset-incomplete" });
    remove.mockImplementation(async (key) => { store.delete(key); });
    await clearBasicPlanRecord();
    expect(store.size).toBe(0);
  });

  it("still removes data when writing the clearing marker fails, and surfaces that failure", async () => {
    await writeBasicPlanRecord({ revision: 1 });
    set.mockRejectedValueOnce(new Error("cannot stage reset"));
    await expect(clearBasicPlanRecord()).rejects.toMatchObject({ code: "reset-failed" });
    expect(remove).toHaveBeenCalledWith(chunkKey("a", 0));
    expect(remove).toHaveBeenCalledWith(pointerKey);
    expect(store.size).toBe(0);
  });

  it("exports a unique bounded complete inventory under the dedicated prefix", () => {
    expect(new Set(BASIC_PLAN_RECORD_KEYS).size).toBe(BASIC_PLAN_RECORD_KEYS.length);
    expect(BASIC_PLAN_RECORD_KEYS).toHaveLength(2 * BASIC_PLAN_RECORD_MAX_CHUNKS + 3);
    expect(BASIC_PLAN_RECORD_KEYS.every((key) => key.startsWith(BASIC_PLAN_RECORD_PREFIX))).toBe(true);
  });
});
