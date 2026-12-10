import { Alert } from "react-native";
import * as SecureStore from "expo-secure-store";

import type { MessageData } from "../../components/MessageSetup";
import { decryptData, encryptData } from "../encryption-utils";
import {
  loadEmergencyPlanData,
  migrateToNewFormat,
  saveEmergencyPlanData,
  UNASSIGNED_PLAN_KEY,
} from "../storage-utils";

// Only native boundaries are replaced. Storage, transforms, and both encryption
// readers are real; a loader that silently returns [] must fail these tests.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../secureRandom", () => ({
  generateSecureBytes: (length: number) =>
    new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const PLAN = "emergency_plan_data";
const VERSION = "emergency_data_format_version";
const CHUNKS = "emergency_data_chunk_count";
const CHUNK_PREFIX = "emergency_data_chunk_";
const PHONE_KEY = "user_phone_number";
const PHONE = "+12025550100";
const LEGACY_KEY_NAME = process.env.EXPO_PUBLIC_ENCRYPTION_KEY_NAME || "emergency_plan_encryption_key";
const AEAD_KEY_NAME = `${LEGACY_KEY_NAME}_aead`;
const LEGACY_KEY = "synthetic-retired-key";

// Hand-authored synthetic records, not exports from a real device. Neither
// expected shape is produced with the transformer under test. All seven topics,
// multiple messages/recipients, IDs, custom text, and Unicode are intentional.
const expectedMessages: MessageData[] = [
  { id: "legal-1", topic: "Legal Support", message: "Please call my lawyer.", contacts: [
    { id: "c-1", name: "José", phoneNumber: "2025550101" },
    { id: "c-2", name: "김지원", phoneNumber: "+12025550102" },
  ] },
  { id: "personal-1", topic: "Personal Emergency", message: "I need help. 도와주세요 — أحتاج مساعدة 🧡", contacts: [
    { id: "c-3", name: "أمل", phoneNumber: "(202) 555-0103" },
  ] },
  { id: "child-1", topic: "Child / Family Care", message: "Pick up Ana at 3.\nUse the side entrance.", contacts: [
    { id: "c-4", name: "François", phoneNumber: "2025550104" },
  ] },
  { id: "child-2", topic: "Child / Family Care", message: "Call the school, too.", contacts: [
    { id: "c-5", name: "School", phoneNumber: "2025550105" },
  ] },
  { id: "elder-1", topic: "Elderly Dependent Care", message: "Check on Grandma.", contacts: [
    { id: "c-6", name: "邻居", phoneNumber: "2025550106" },
  ] },
  { id: "pet-1", topic: "Pet Care", message: "Feed Mochi: ½ cup.", contacts: [
    { id: "c-7", name: "Pet sitter", phoneNumber: "2025550107" },
  ] },
  { id: "work-1", topic: "Work Absences", message: "I cannot come to work today.", contacts: [
    { id: "c-8", name: "Manager", phoneNumber: "2025550108" },
  ] },
  { id: "other-1", topic: "Other", message: "Keep this custom wording: <&> 'quoted'.", contacts: [
    { id: "c-9", name: "Private name", phoneNumber: "2025550109" },
  ] },
];

const historicalRecord = {
  [PHONE]: {
    language: "en",
    lawyerInfo: { messages: [
      { id: "legal-1", message: "Please call my lawyer.", contacts: [
        { id: "c-1", contactName: "José", contactNumber: "2025550101" },
        { id: "c-2", contactName: "김지원", contactNumber: "+12025550102" },
      ] },
    ] },
    basicEmergencyInfo: { messages: [
      { id: "personal-1", message: "I need help. 도와주세요 — أحتاج مساعدة 🧡", contacts: [
        { id: "c-3", contactName: "أمل", contactNumber: "(202) 555-0103" },
      ] },
    ] },
    topics: [{
      "Child / Family Care": { messages: [
        { id: "child-1", message: "Pick up Ana at 3.\nUse the side entrance.", contacts: [
          { id: "c-4", contactName: "François", contactNumber: "2025550104" },
        ] },
        { id: "child-2", message: "Call the school, too.", contacts: [
          { id: "c-5", contactName: "School", contactNumber: "2025550105" },
        ] },
      ] },
      "Elderly Dependent Care": { messages: [
        { id: "elder-1", message: "Check on Grandma.", contacts: [
          { id: "c-6", contactName: "邻居", contactNumber: "2025550106" },
        ] },
      ] },
      "Pet Care": { messages: [
        { id: "pet-1", message: "Feed Mochi: ½ cup.", contacts: [
          { id: "c-7", contactName: "Pet sitter", contactNumber: "2025550107" },
        ] },
      ] },
      "Work Absences": { messages: [
        { id: "work-1", message: "I cannot come to work today.", contacts: [
          { id: "c-8", contactName: "Manager", contactNumber: "2025550108" },
        ] },
      ] },
      Other: { messages: [
        { id: "other-1", message: "Keep this custom wording: <&> 'quoted'.", contacts: [
          { id: "c-9", contactName: "Private name", contactNumber: "2025550109" },
        ] },
      ] },
    }],
  },
};

// Independent historical writer: UTF-8 bytes -> repeating-key XOR -> UTF-8
// re-encoding of the binary string -> base64. Current code never writes XOR.
const legacyCiphertext = (plaintext: string): string => {
  const bytes = new TextEncoder().encode(plaintext);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ^ LEGACY_KEY.charCodeAt(i % LEGACY_KEY.length));
  }
  return Buffer.from(binary, "utf8").toString("base64");
};

describe("legacy plan storage integration", () => {
  const store = new Map<string, string>();
  const unrelatedState = {
    emergency_plan_completed: "true",
    has_legal_support: "yes",
    selected_additional_topics: JSON.stringify(["Pet Care", "Other"]),
    additionalLegalHelp: JSON.stringify({ consent: true, firstName: "Synthetic" }),
    additionalLegalHelp_draft: JSON.stringify({ firstName: "Draft" }),
    alert_credential_id: "synthetic-credential-id",
    alert_credential_secret: "synthetic-secret",
    hasCompletedOnboarding: "true",
    auth_token: "synthetic-access-token",
    session_token: "synthetic-session-token",
    user_info: JSON.stringify({ phone: PHONE, isAuthenticated: true }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    store.set(PHONE_KEY, PHONE);
    for (const [key, value] of Object.entries(unrelatedState)) store.set(key, value);
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const seedChunks = (record: string) => {
    store.delete(PLAN);
    const chunks = record.match(/.{1,1800}/g)!;
    chunks.forEach((chunk, index) => store.set(`${CHUNK_PREFIX}${index}`, chunk));
    store.set(CHUNKS, String(chunks.length));
  };

  const readPersistedCiphertext = (): string => {
    const count = Number(store.get(CHUNKS));
    if (!count) return store.get(PLAN)!;
    return Array.from({ length: count }, (_, index) => store.get(`${CHUNK_PREFIX}${index}`)!).join("");
  };

  const assertUnrelatedState = () => {
    for (const [key, value] of Object.entries(unrelatedState)) {
      expect(store.get(key)).toBe(value);
    }
  };

  it.each(["unversioned", "1", "2", "3", "4", "5"])(
    "loads, saves, and reloads exact message content from format %s",
    async version => {
      if (version !== "unversioned") store.set(VERSION, version);
      if (version === "unversioned" || version === "1") {
        store.set(PLAN, JSON.stringify({ messages: expectedMessages }));
      } else if (version === "3") {
        store.set(PLAN, JSON.stringify(historicalRecord));
      } else if (version === "5") {
        seedChunks(await encryptData(JSON.stringify(historicalRecord)));
      } else {
        store.set(LEGACY_KEY_NAME, LEGACY_KEY);
        const record = legacyCiphertext(JSON.stringify(historicalRecord));
        if (version === "4") seedChunks(record);
        else store.set(PLAN, record);
      }

      const loaded = await loadEmergencyPlanData();
      expect(loaded.messages).toHaveLength(8);
      expect(loaded).toEqual({ messages: expectedMessages });
      expect(store.get(VERSION)).toBe("5");
      expect(readPersistedCiphertext()).toMatch(/^RN1\./);
      expect(JSON.parse(await decryptData(readPersistedCiphertext()))).toEqual(historicalRecord);

      // A second load must use the newly committed record, not the old input.
      const migratedRecord = readPersistedCiphertext();
      expect(await loadEmergencyPlanData()).toEqual(loaded);
      expect(readPersistedCiphertext()).toBe(migratedRecord);
      await saveEmergencyPlanData(loaded);
      expect(await loadEmergencyPlanData()).toEqual(loaded);
      assertUnrelatedState();
      expect(store.get(PHONE_KEY)).toBe(PHONE);
      if (version === "2" || version === "4") expect(store.get(LEGACY_KEY_NAME)).toBe(LEGACY_KEY);
    }
  );

  it("migrates an unversioned plan twice without changing or duplicating its content", async () => {
    store.set(PLAN, JSON.stringify({ messages: expectedMessages }));
    await migrateToNewFormat();
    expect(store.get(VERSION)).toBe("5");
    const committed = new Map(store);
    await migrateToNewFormat();
    expect(store).toEqual(committed);
    expect(await loadEmergencyPlanData()).toEqual({ messages: expectedMessages });
    assertUnrelatedState();
  });

  it("keeps untouched messages and recipients when an existing message is edited", async () => {
    store.set(VERSION, "3");
    store.set(PLAN, JSON.stringify(historicalRecord));
    const loaded = await loadEmergencyPlanData();
    const edited = loaded.messages.map(message => message.id === "child-2"
      ? { ...message, message: "Updated custom text: también llamar 📞" }
      : message);
    await saveEmergencyPlanData(edited);
    expect(await loadEmergencyPlanData()).toEqual({ messages: edited });
    expect(edited.filter(message => message.id !== "child-2")).toEqual(
      expectedMessages.filter(message => message.id !== "child-2")
    );
  });

  it("retains partial message drafts without introducing owner or medical fields", async () => {
    const partial: MessageData[] = [
      { id: "unfinished", topic: "Personal Emergency", message: "", contacts: [] },
      { id: "recipient-draft", topic: "Other", message: "Draft only", contacts: [
        { id: "blank", name: "", phoneNumber: "" },
      ] },
    ];
    store.set("emergency_plan_completed", "false");
    store.set(PLAN, JSON.stringify({ messages: partial }));
    expect(await loadEmergencyPlanData()).toEqual({ messages: partial });
    expect(await loadEmergencyPlanData()).toEqual({ messages: partial });
    expect(store.get("emergency_plan_completed")).toBe("false");
    expect(JSON.parse(await decryptData(readPersistedCiphertext()))).toEqual({
      [PHONE]: {
        language: "en",
        basicEmergencyInfo: { messages: [{ id: "unfinished", message: "", contacts: [] }] },
        topics: [{ Other: { messages: [{ id: "recipient-draft", message: "Draft only", contacts: [
          { id: "blank", contactName: "", contactNumber: "" },
        ] }] } }],
      },
    });
  });

  it.each(["load", "migrate"])("uses a non-dialable partition when %s has no stored owner phone", async action => {
    store.delete(PHONE_KEY);
    store.set(PLAN, JSON.stringify({ messages: [expectedMessages[0]] }));
    if (action === "migrate") await migrateToNewFormat();
    expect(await loadEmergencyPlanData()).toEqual({ messages: [expectedMessages[0]] });
    expect(Object.keys(JSON.parse(await decryptData(readPersistedCiphertext())))).toEqual([UNASSIGNED_PLAN_KEY]);
    expect(store.has(PHONE_KEY)).toBe(false);
  });

  it("keeps an already-current single record and its non-English metadata intact on read", async () => {
    const current = { [PHONE]: { language: "es", lawyerInfo: historicalRecord[PHONE].lawyerInfo } };
    store.set(VERSION, "5");
    store.set(PLAN, await encryptData(JSON.stringify(current)));
    const committed = new Map(store);
    expect(await loadEmergencyPlanData()).toEqual({ messages: [expectedMessages[0]] });
    expect(store).toEqual(committed);
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    expect(JSON.parse(await decryptData(readPersistedCiphertext()))).toEqual(current);
  });

  it.each(["법적지원", "Apoyo Legal"])("normalizes legacy %s while retaining IDs, text, and contacts", async topic => {
    const legacy = { ...expectedMessages[0], topic };
    store.set(PLAN, JSON.stringify({ messages: [legacy] }));
    expect(await loadEmergencyPlanData()).toEqual({ messages: [expectedMessages[0]] });
    expect(await loadEmergencyPlanData()).toEqual({ messages: [expectedMessages[0]] });
  });

  it("bounds encrypted chunks and removes stale chunks when the plan shrinks", async () => {
    const large = { ...expectedMessages[0], message: "大きな計画 🧡 مرحبا ".repeat(1000) };
    await saveEmergencyPlanData([large]);
    const count = Number(store.get(CHUNKS));
    expect(count).toBeGreaterThan(1);
    expect(store.has(PLAN)).toBe(false);
    for (let index = 0; index < count; index++) {
      expect(store.get(`${CHUNK_PREFIX}${index}`)!.length).toBeLessThanOrEqual(1800);
    }
    expect(await loadEmergencyPlanData()).toEqual({ messages: [large] });
    await saveEmergencyPlanData([expectedMessages[0]]);
    expect(store.has(CHUNKS)).toBe(false);
    for (let index = 0; index < count; index++) expect(store.has(`${CHUNK_PREFIX}${index}`)).toBe(false);
    expect(store.get(PLAN)).toMatch(/^RN1\./);
    expect(await loadEmergencyPlanData()).toEqual({ messages: [expectedMessages[0]] });
  });

  it("does not overwrite a recoverable source when encryption cannot start", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    store.set(PLAN, JSON.stringify({ messages: expectedMessages }));
    store.set(AEAD_KEY_NAME, "AA=="); // Wrong key length; do not replace it.
    const original = new Map(store);
    await expect(saveEmergencyPlanData(expectedMessages)).rejects.toThrow("malformed");
    expect(store).toEqual(original);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    await migrateToNewFormat();
    expect(store).toEqual(original);
    // Load-time upgrade also fails, but this read still returns usable messages.
    expect(await loadEmergencyPlanData()).toEqual({ messages: expectedMessages });
    expect(store).toEqual(original);
  });

  it.each(["missing chunk", "tampered ciphertext", "malformed JSON"])(
    "leaves %s untouched instead of replacing it with an empty plan",
    async failure => {
      jest.spyOn(console, "error").mockImplementation(() => {});
      if (failure === "malformed JSON") {
        store.set(PLAN, "{broken source");
      } else {
        store.set(VERSION, "5");
        const encrypted = await encryptData(JSON.stringify(historicalRecord));
        if (failure === "missing chunk") {
          seedChunks(encrypted);
          store.delete(`${CHUNK_PREFIX}1`);
        } else {
          const bytes = Buffer.from(encrypted.slice(4), "base64");
          bytes[bytes.length - 1] ^= 1;
          store.set(PLAN, `RN1.${bytes.toString("base64")}`);
        }
      }
      const original = new Map(store);
      jest.mocked(SecureStore.setItemAsync).mockClear();
      await expect(loadEmergencyPlanData()).rejects.toMatchObject({ code: "unreadable-plan" });
      await expect(saveEmergencyPlanData([])).rejects.toMatchObject({ code: "unreadable-plan" });
      expect(store).toEqual(original);
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
      // A damaged plan is explicitly unreadable, never an empty editable plan.
      expect(console.error).toHaveBeenCalled();
    }
  );
});
