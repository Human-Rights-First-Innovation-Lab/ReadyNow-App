import * as SecureStore from "expo-secure-store";

import {
  BASIC_PLAN_RECORD_POINTER_KEY,
  BASIC_PLAN_RECORD_PREFIX,
  basicPlanRecordChunkKey,
  runBasicPlanRecordTransaction,
} from "../basic-plan-record-storage";
import { encryptData, getEncryptionKey, wipeSensitiveData } from "../../../app/utils/encryption-utils";
import { beginBasicPlanDraft } from "../basic-plan-draft-store";
import { loadBasicPlanRecord, writeBasicPlanRecord } from "../recoverable-plan-record";
import { readSavedPlanRecord, writeSavedPlanRecord } from "../saved-plan-record";
import {
  SAVED_PLAN_JOURNAL_POINTER_KEY,
  SAVED_PLAN_JOURNAL_PREFIX,
  savedPlanChunkKey,
} from "../saved-plan-record-storage";

// Exercise the real record queue, recoverable storage and encryption. Only the
// native keychain and randomness boundary are replaced with synthetic values.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) =>
    new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const LEGACY_KEY = process.env.EXPO_PUBLIC_ENCRYPTION_KEY_NAME || "emergency_plan_encryption_key";
const AEAD_KEY = `${LEGACY_KEY}_aead`;
const planValue = (label: string) => ({
  owner: { firstName: "Synthetic", lastName: label },
  medicalNotes: "Synthetic questionnaire draft. ".repeat(180),
});
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => { resolve = settle; });
  return { promise, resolve };
};

describe("Basic Plan draft integration with sensitive-data wipe", () => {
  const records = new Map<string, string>();
  const operations: { kind: "set" | "delete"; key: string }[] = [];
  const recordKeys = () => [...records.keys()].filter((key) => key.startsWith(BASIC_PLAN_RECORD_PREFIX));
  const deleteCalls = () => jest.mocked(SecureStore.deleteItemAsync).mock.calls.map(([key]) => key);

  beforeEach(() => {
    records.clear();
    operations.length = 0;
    jest.mocked(SecureStore.getItemAsync).mockReset().mockImplementation(async (key) => records.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockReset().mockImplementation(async (key, value) => {
      operations.push({ kind: "set", key });
      records.set(key, value);
    });
    jest.mocked(SecureStore.deleteItemAsync).mockReset().mockImplementation(async (key) => {
      operations.push({ kind: "delete", key });
      records.delete(key);
    });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("removes both encrypted draft slots before deleting their shared encryption key", async () => {
    await writeBasicPlanRecord(planValue("First"));
    await writeBasicPlanRecord(planValue("Second"));
    expect(await loadBasicPlanRecord()).toEqual({ status: "ready", value: planValue("Second") });
    const seededKeys = recordKeys();
    expect(seededKeys.some((key) => key.includes("_a_chunk_"))).toBe(true);
    expect(seededKeys.some((key) => key.includes("_b_chunk_"))).toBe(true);
    records.set("emergency_plan_data", await encryptData(JSON.stringify({ messages: [] })));
    records.set("additionalLegalHelp", JSON.stringify({ firstName: "Synthetic saved intake" }));
    records.set("additionalLegalHelp_draft", JSON.stringify({ firstName: "Synthetic draft intake" }));
    records.set("auth_token", "synthetic-session-preserved-until-session-reset");
    operations.length = 0;
    jest.mocked(SecureStore.setItemAsync).mockClear();
    jest.mocked(SecureStore.deleteItemAsync).mockClear();

    await wipeSensitiveData();

    const deletedKeys = deleteCalls();
    const keyDeletion = deletedKeys.indexOf(AEAD_KEY);
    expect(keyDeletion).toBeGreaterThan(-1);
    for (const key of seededKeys) {
      expect(deletedKeys.indexOf(key)).toBeGreaterThanOrEqual(0);
      expect(deletedKeys.indexOf(key)).toBeLessThan(keyDeletion);
    }
    expect(recordKeys()).toEqual([]);
    expect(records.has(AEAD_KEY)).toBe(false);
    expect(records.has("emergency_plan_data")).toBe(false);
    expect(records.has("additionalLegalHelp")).toBe(false);
    expect(records.has("additionalLegalHelp_draft")).toBe(false);
    expect(records.get("auth_token")).toBe("synthetic-session-preserved-until-session-reset");
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    // Reset may persist only its durable clearing marker, never a new draft or key.
    for (const [key, value] of jest.mocked(SecureStore.setItemAsync).mock.calls) {
      expect([BASIC_PLAN_RECORD_POINTER_KEY, SAVED_PLAN_JOURNAL_POINTER_KEY]).toContain(key);
      expect(JSON.parse(value)).toMatchObject({ state: "clearing" });
    }
  });

  it("does not create any record or encryption key when no draft exists", async () => {
    records.set("additionalLegalHelp_draft", JSON.stringify({ firstName: "Synthetic intake" }));

    await wipeSensitiveData();

    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(recordKeys()).toEqual([]);
    expect(records.has(AEAD_KEY)).toBe(false);
    expect(records.has("additionalLegalHelp_draft")).toBe(false);
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("removes prepared encrypted undo copies before their key and never restores them after a full wipe", async () => {
    records.set("emergency_plan_data", await encryptData(JSON.stringify({ messages: ["Synthetic previous saved message"] })));
    records.set("emergency_data_format_version", "5");
    const next = await encryptData(JSON.stringify({ messages: ["Synthetic interrupted new message. ".repeat(250)] }));
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === savedPlanChunkKey(1)) throw new Error("Synthetic process interruption");
      records.set(key, value);
    });
    await expect(runBasicPlanRecordTransaction(assertCurrent => writeSavedPlanRecord(next, assertCurrent))).rejects.toThrow();
    expect(JSON.parse(records.get(SAVED_PLAN_JOURNAL_POINTER_KEY)!)).toMatchObject({ state: "prepared" });
    const undoKeys = [...records.keys()].filter(key => key.startsWith(SAVED_PLAN_JOURNAL_PREFIX));
    expect(undoKeys.some(key => key.includes("_chunk_"))).toBe(true);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { records.set(key, value); });
    operations.length = 0;
    jest.mocked(SecureStore.deleteItemAsync).mockClear();

    await wipeSensitiveData();

    const deleted = deleteCalls();
    const keyDeletion = deleted.indexOf(AEAD_KEY);
    expect(keyDeletion).toBeGreaterThan(-1);
    for (const key of undoKeys) {
      expect(deleted.indexOf(key)).toBeGreaterThanOrEqual(0);
      expect(deleted.indexOf(key)).toBeLessThan(keyDeletion);
    }
    expect([...records.keys()].filter(key => key.startsWith(SAVED_PLAN_JOURNAL_PREFIX))).toEqual([]);
    expect(records.has(AEAD_KEY)).toBe(false);
    const remaining = new Map(records);
    expect(await runBasicPlanRecordTransaction(assertCurrent => readSavedPlanRecord(assertCurrent))).toEqual({ record: null, formatVersion: null });
    expect(records).toEqual(remaining); // A read cannot restore a backup or create a key.
  });

  it("rejects session creation and key requests for the full duration of a wipe", async () => {
    await beginBasicPlanDraft("existing-session");
    const enteredKeyDeletion = deferred();
    const releaseKeyDeletion = deferred();
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
      if (key === AEAD_KEY) {
        enteredKeyDeletion.resolve();
        await releaseKeyDeletion.promise;
      }
      operations.push({ kind: "delete", key });
      records.delete(key);
    });
    const wiping = wipeSensitiveData();
    let opening: Promise<unknown> | undefined;
    try {
      await enteredKeyDeletion.promise;
      opening = beginBasicPlanDraft("requested-during-reset").then(
        () => ({ status: "opened" }),
        (error: unknown) => ({ status: "rejected", error })
      );
      await expect(getEncryptionKey()).rejects.toThrow("Sensitive data reset is in progress.");
      releaseKeyDeletion.resolve();
      await wiping;
      expect(await opening).toMatchObject({ status: "rejected", error: { code: "operation-invalidated" } });
    } finally {
      releaseKeyDeletion.resolve();
      await Promise.allSettled([wiping, ...(opening ? [opening] : [])]);
    }
    expect(recordKeys()).toEqual([]);
    expect(records.has(AEAD_KEY)).toBe(false);
    // An explicit new session is allowed only after the complete reset settles.
    await expect(beginBasicPlanDraft("fresh-session-after-reset")).resolves.toMatchObject({ draft: { sessionId: "fresh-session-after-reset" } });
  });

  it("reports failed draft cleanup as critical and still attempts every legacy wipe", async () => {
    await writeBasicPlanRecord(planValue("First"));
    await writeBasicPlanRecord(planValue("Second"));
    records.set("emergency_plan_data", "synthetic legacy record");
    records.set("additionalLegalHelp_draft", "synthetic legacy intake draft");
    const failedChunk = basicPlanRecordChunkKey("a", 0);
    jest.mocked(SecureStore.deleteItemAsync).mockClear().mockImplementation(async (key) => {
      operations.push({ kind: "delete", key });
      if (key === failedChunk) throw new Error("Synthetic native deletion failure");
      records.delete(key);
    });

    await expect(wipeSensitiveData()).rejects.toThrow(/Critical deletion\(s\) failed/);

    expect(deleteCalls()).toEqual(expect.arrayContaining([
      AEAD_KEY,
      LEGACY_KEY,
      "emergency_plan_data",
      "additionalLegalHelp",
      "additionalLegalHelp_draft",
      "user_phone_number",
      "saved_contacts_data",
    ]));
    expect(records.has(failedChunk)).toBe(true);
    expect(JSON.parse(records.get(BASIC_PLAN_RECORD_POINTER_KEY)!)).toMatchObject({ state: "clearing" });
    expect(await loadBasicPlanRecord()).toEqual({ status: "unreadable", reason: "reset-incomplete" });
    expect(records.has(AEAD_KEY)).toBe(false);

    // The durable marker/allocation metadata also allow a later reset to finish.
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { records.delete(key); });
    await wipeSensitiveData();
    expect(recordKeys()).toEqual([]);
  });

  it("invalidates an in-flight autosave so it cannot recreate data after the wipe", async () => {
    await writeBasicPlanRecord(planValue("Saved"));
    const enteredChunkWrite = deferred();
    const releaseChunkWrite = deferred();
    const blockedChunk = basicPlanRecordChunkKey("b", 0);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === blockedChunk) {
        enteredChunkWrite.resolve();
        await releaseChunkWrite.promise;
      }
      operations.push({ kind: "set", key });
      records.set(key, value);
    });
    const saving = writeBasicPlanRecord(planValue("Stale editor"));
    // Observe rejection immediately, including if the write fails before the block.
    const outcome = saving.then(
      () => ({ status: "saved" as const }),
      (error: unknown) => ({ status: "rejected" as const, error })
    );
    let wiping: Promise<void> | undefined;
    try {
      await Promise.race([
        enteredChunkWrite.promise,
        outcome.then(() => { throw new Error("Autosave did not reach the expected native write"); }),
      ]);
      wiping = wipeSensitiveData();
      releaseChunkWrite.resolve();
      expect(await outcome).toMatchObject({
        status: "rejected",
        error: { code: "operation-invalidated" },
      });
      await wiping;
    } finally {
      releaseChunkWrite.resolve();
      await Promise.allSettled([saving, ...(wiping ? [wiping] : [])]);
    }

    expect(recordKeys()).toEqual([]);
    expect(records.has(AEAD_KEY)).toBe(false);
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    const keyDeletion = operations.findIndex(({ kind, key }) => kind === "delete" && key === AEAD_KEY);
    expect(keyDeletion).toBeGreaterThan(-1);
    expect(operations.slice(keyDeletion + 1).filter(({ kind }) => kind === "set")).toEqual([]);
  });
});
