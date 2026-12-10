import * as SecureStore from "expo-secure-store";

import type { MessageData } from "../../../app/components/MessageSetup";
import { decryptData, encryptData } from "../../../app/utils/encryption-utils";
import {
  EmergencyPlanReadError,
  loadEmergencyPlanData,
  loadEmergencyPlanSnapshot,
  mutateEmergencyPlanData,
  resetEmergencyPlanData,
  saveEmergencyPlanData,
} from "../../../app/utils/storage-utils";
import { runBasicPlanRecordTransaction } from "../basic-plan-record-storage";
import {
  SAVED_PLAN_COUNT_KEY,
  SAVED_PLAN_DATA_KEY,
  SAVED_PLAN_FORMAT_KEY,
  SAVED_PLAN_JOURNAL_POINTER_KEY,
  savedPlanChunkKey,
} from "../saved-plan-record-storage";

// Exercise the public adapter, parser, recovery and authenticated encryption
// together. Only the native storage/randomness boundaries are replaced.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) =>
    new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const PHONE = "+12025550100";
const OTHER_PHONE = "+12025550200";
const message = (id: string, topic: string, text = `Saved ${id}`): MessageData => ({
  id, topic, message: text,
  contacts: [{ id: `${id}-contact`, name: "Synthetic contact", phoneNumber: "2025550101" }],
});
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

describe("saved plan adapter integration", () => {
  const store = new Map<string, string>();
  const writeNative = async (key: string, value: string) => { store.set(key, value); };

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    store.set("user_phone_number", PHONE);
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { store.delete(key); });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const persistedCiphertext = (): string => {
    const count = Number(store.get(SAVED_PLAN_COUNT_KEY));
    return count > 0
      ? Array.from({ length: count }, (_, index) => store.get(savedPlanChunkKey(index)) ?? "").join("")
      : store.get(SAVED_PLAN_DATA_KEY)!;
  };
  const seedCurrent = async (data: unknown) => {
    store.set(SAVED_PLAN_DATA_KEY, await encryptData(JSON.stringify(data)));
    store.set(SAVED_PLAN_FORMAT_KEY, "5");
  };
  const expectNoPlanStorage = () => {
    expect([...store.keys()].filter((key) =>
      key === SAVED_PLAN_DATA_KEY || key.startsWith("emergency_data_") || key.startsWith("saved_plan_undo_v1")
    )).toEqual([]);
  };

  it("serializes simultaneous per-ID edits and additions without losing other IDs or topics", async () => {
    const personal = message("personal-one", "Personal Emergency", "Original personal");
    const secondPersonal = message("personal-two", "Personal Emergency", "Keep this separate message");
    const pet = message("pet-one", "Pet Care", "Original pet");
    const child = message("child-one", "Child / Family Care", "Pick up the children");
    await saveEmergencyPlanData([personal, secondPersonal, pet]);

    await Promise.all([
      mutateEmergencyPlanData((messages) => messages.map((saved) =>
        saved.id === personal.id ? { ...saved, message: "Edited personal" } : saved
      )),
      mutateEmergencyPlanData((messages) => messages.map((saved) =>
        saved.id === pet.id ? { ...saved, message: "Edited pet" } : saved
      )),
      mutateEmergencyPlanData((messages) => [...messages, child]),
    ]);

    const { messages } = await loadEmergencyPlanData();
    expect(messages).toHaveLength(4);
    expect(messages).toEqual(expect.arrayContaining([
      { ...personal, message: "Edited personal" },
      secondPersonal,
      { ...pet, message: "Edited pet" },
      child,
    ]));
    expect(new Set(messages.map((saved) => saved.id)).size).toBe(4);
    expect(persistedCiphertext()).toMatch(/^RN1\./);
    expect(store.get(SAVED_PLAN_JOURNAL_POINTER_KEY)).toBeUndefined();
  });

  it("retains Spanish, unknown metadata at every level and an unrelated account through a known-field edit", async () => {
    const otherAccount = {
      language: "kr", futureAccount: { retain: "原样" },
      lawyerInfo: { futureCategory: true, messages: [{
        id: "other-legal", message: "Unrelated account's exact text", contacts: [],
      }] },
    };
    const input = {
      futureRoot: { retain: ["root", "metadata"] },
      [PHONE]: {
        language: "es", futureAccount: { retain: true },
        basicEmergencyInfo: {
          futureCategory: { retain: "category" },
          messages: [{
            id: "personal-one", message: "Texto original — أحتاج مساعدة", futureMessage: "retain",
            contacts: [{
              id: "contact-one", contactName: "José", contactNumber: "(202) 555-0101",
              relationship: "Friend", futureContact: { retain: true },
            }],
          }],
        },
        topics: [{ " custom Topic ": {
          futureCategory: { exactSpelling: true }, messages: [{
            id: "custom-one", message: "Preserve custom topic and prose", contacts: [],
          }],
        } }],
      },
      [OTHER_PHONE]: otherAccount,
    };
    await seedCurrent(input);

    // Current UI callers may provide only their known fields. The adapter must
    // retain additive metadata using stable message/contact identities.
    await mutateEmergencyPlanData((messages) => messages.map((saved) => saved.id === "personal-one" ? {
      id: saved.id, topic: saved.topic, message: "Texto editado\nKeep exact spacing. ",
      contacts: [{ id: "contact-one", name: "José edited", phoneNumber: "2025550102" }],
    } : saved));

    const persisted = JSON.parse(await decryptData(persistedCiphertext()));
    expect(persisted.futureRoot).toEqual(input.futureRoot);
    expect(persisted[OTHER_PHONE]).toEqual(otherAccount);
    expect(persisted[PHONE]).toMatchObject({
      language: "es", futureAccount: { retain: true },
      basicEmergencyInfo: {
        futureCategory: { retain: "category" }, messages: [{
          id: "personal-one", message: "Texto editado\nKeep exact spacing. ", futureMessage: "retain",
          contacts: [{
            id: "contact-one", contactName: "José edited", contactNumber: "2025550102",
            relationship: "Friend", futureContact: { retain: true },
          }],
        }],
      },
    });
    expect(persisted[PHONE].topics).toEqual(input[PHONE].topics);
    expect((await loadEmergencyPlanData()).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "custom-one", topic: " custom Topic " }),
    ]));
    expect([...store.values()].join("")).not.toContain("Texto editado");
  });

  it.each(["flat", "partitioned"])("keeps generated legacy IDs stable across %s reads, upgrade and later editing", async (shape) => {
    const contact = { name: "Synthetic", phoneNumber: "2025550101" };
    const input = shape === "flat" ? {
      language: "es", messages: [{ topic: "Personal Emergency", message: "Keep text", contacts: [contact] }],
    } : {
      [PHONE]: {
        language: "es", basicEmergencyInfo: { messages: [{
          message: "Keep text", contacts: [{ contactName: contact.name, contactNumber: contact.phoneNumber }],
        }] },
      },
    };
    store.set(SAVED_PLAN_DATA_KEY, JSON.stringify(input));
    store.set(SAVED_PLAN_FORMAT_KEY, shape === "flat" ? "1" : "3");

    const first = await loadEmergencyPlanData();
    expect(first.messages[0].id).toMatch(/^legacy-message-/);
    expect(first.messages[0].contacts[0].id).toMatch(/^legacy-contact-/);
    expect(store.get(SAVED_PLAN_FORMAT_KEY)).toBe("5");
    expect(await loadEmergencyPlanData()).toEqual(first);
    await mutateEmergencyPlanData((messages) => messages.map((saved) => ({ ...saved, message: "Edited text" })));
    expect(await loadEmergencyPlanData()).toEqual({ messages: [{ ...first.messages[0], message: "Edited text" }] });
    const persisted = JSON.parse(await decryptData(persistedCiphertext()));
    expect(persisted[PHONE].language).toBe("es");
    expect(persisted[PHONE].basicEmergencyInfo.messages[0].id).toBe(first.messages[0].id);
    expect(persisted[PHONE].basicEmergencyInfo.messages[0].contacts[0].id).toBe(first.messages[0].contacts[0].id);
  });

  it.each([
    { label: "future storage version", version: "6", data: { messages: [message("one", "Other")] }, encrypted: true },
    { label: "unsupported document", version: "5", data: { futureSchema: { private: "synthetic private data" } }, encrypted: true },
    { label: "malformed plaintext JSON", version: "3", raw: "{synthetic private data", encrypted: false },
    { label: "unprotected current record", version: "5", data: { messages: [message("one", "Other")] }, encrypted: false },
    { label: "invalid message fields", version: "5", data: { messages: [{ id: "one", topic: "Other", message: 7, contacts: [] }] }, encrypted: true },
    { label: "duplicate saved identities", version: "5", data: { messages: [message("one", "Other"), message("one", "Pet Care")] }, encrypted: true },
  ])("exposes $label as unreadable and blocks every save without touching its source", async (example) => {
    const raw = example.raw ?? JSON.stringify(example.data);
    store.set(SAVED_PLAN_DATA_KEY, example.encrypted ? await encryptData(raw) : raw);
    store.set(SAVED_PLAN_FORMAT_KEY, example.version);
    const before = new Map(store);
    jest.mocked(SecureStore.setItemAsync).mockClear();
    jest.mocked(SecureStore.deleteItemAsync).mockClear();
    const log = jest.spyOn(console, "error").mockImplementation();

    const snapshot = await loadEmergencyPlanSnapshot();
    expect(snapshot).toEqual({ status: "unreadable", error: expect.any(EmergencyPlanReadError) });
    await expect(loadEmergencyPlanData()).rejects.toBeInstanceOf(EmergencyPlanReadError);
    await expect(saveEmergencyPlanData([message("replacement", "Other")])).rejects.toBeInstanceOf(EmergencyPlanReadError);
    const updater = jest.fn((messages: MessageData[]) => messages);
    await expect(mutateEmergencyPlanData(updater)).rejects.toBeInstanceOf(EmergencyPlanReadError);
    expect(updater).not.toHaveBeenCalled();
    expect(store).toEqual(before);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).not.toContain("synthetic private data");
  });

  it("does not replace an incomplete chunked record with an empty or partial plan", async () => {
    store.set(SAVED_PLAN_COUNT_KEY, "2");
    store.set(savedPlanChunkKey(0), "RN1.synthetic-partial-ciphertext");
    store.set(SAVED_PLAN_FORMAT_KEY, "5");
    const before = new Map(store);
    const log = jest.spyOn(console, "error").mockImplementation();

    await expect(loadEmergencyPlanSnapshot()).resolves.toMatchObject({ status: "unreadable" });
    await expect(saveEmergencyPlanData([])).rejects.toBeInstanceOf(EmergencyPlanReadError);
    expect(store).toEqual(before);
    expect(log).toHaveBeenCalled();
  });

  it("snapshots a submitted collection before queued work or later keystrokes can mutate it", async () => {
    await saveEmergencyPlanData([message("one", "Personal Emergency", "Old saved text")]);
    const entered = deferred();
    const release = deferred();
    const blocker = runBasicPlanRecordTransaction(async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const submitted = [message("one", "Personal Emergency", "Submitted text")];
    const save = saveEmergencyPlanData(submitted);
    submitted[0].message = "Later keystroke";
    submitted[0].contacts[0].name = "Later contact change";
    submitted.push(message("later", "Other", "Not submitted"));
    release.resolve();
    await Promise.all([blocker, save]);

    expect(await loadEmergencyPlanData()).toEqual({ messages: [message("one", "Personal Emergency", "Submitted text")] });
  });

  it("invalidates queued saved edits and rejects edits admitted during a reset", async () => {
    await saveEmergencyPlanData([message("one", "Other")]);
    const entered = deferred();
    const release = deferred();
    const blocker = runBasicPlanRecordTransaction(async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const queued = mutateEmergencyPlanData((messages) => [...messages, message("queued", "Pet Care")]);
    const reset = resetEmergencyPlanData();
    const duringReset = saveEmergencyPlanData([message("late", "Other")]);
    const settled = Promise.allSettled([queued, duringReset]);
    release.resolve();
    await Promise.all([blocker, reset]);

    expect((await settled).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expectNoPlanStorage();
    await expect(loadEmergencyPlanSnapshot()).resolves.toEqual({ status: "empty", messages: [] });
    expectNoPlanStorage();
  });

  it("clears an in-flight native journal write before reset finishes and never recreates its plan", async () => {
    await saveEmergencyPlanData([message("one", "Personal Emergency")]);
    const entered = deferred();
    const release = deferred();
    let intercepted = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!intercepted && key === SAVED_PLAN_JOURNAL_POINTER_KEY && JSON.parse(value).state === "prepared") {
        intercepted = true;
        entered.resolve();
        await release.promise;
      }
      store.set(key, value);
    });
    const edit = mutateEmergencyPlanData((messages) => messages.map((saved) => ({ ...saved, message: "Late sensitive text" })));
    const settled = Promise.allSettled([edit]);
    await entered.promise;
    const reset = resetEmergencyPlanData();
    release.resolve();
    await reset;

    expect((await settled)[0].status).toBe("rejected");
    expectNoPlanStorage();
    await expect(loadEmergencyPlanSnapshot()).resolves.toEqual({ status: "empty", messages: [] });
    expect([...store.values()].join("")).not.toContain("Late sensitive text");
    expectNoPlanStorage();
  });
});
