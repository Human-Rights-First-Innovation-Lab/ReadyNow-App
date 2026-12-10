import * as SecureStore from "expo-secure-store";
import {
  saveEmergencyPlanData, loadEmergencyPlanData, loadEmergencyPlanSnapshot,
  mutateEmergencyPlanData, resetEmergencyPlanData, UNASSIGNED_PLAN_KEY,
} from "../storage-utils";
import { encryptData, decryptData, wipeSensitiveData } from "../encryption-utils";
import type { MessageData } from "../../components/MessageSetup";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn(),
}));
// Boundary tests use a reversible envelope; real AEAD + retired XOR are covered
// independently by legacy-plan-compatibility and saved-plan-store integration.
jest.mock("../encryption-utils", () => ({
  encryptData: jest.fn(), decryptData: jest.fn(),
  isAeadCiphertext: (value: string) => value.startsWith("RN1."),
  wipeSensitiveData: jest.fn(),
}));
jest.mock("../secureRandom", () => ({ generateSecureBytes: (length: number) => new Uint8Array(length).fill(7) }));

const PHONE = "+12025550100";
const PLAN = "emergency_plan_data";
const VERSION = "emergency_data_format_version";
const store = new Map<string, string>();
const messages: MessageData[] = [
  { id: "personal", topic: "Personal Emergency", message: "Help 🧡 도와주세요", contacts: [
    { id: "c1", name: "José", phoneNumber: "2025550101" },
  ] },
  { id: "legal", topic: "Legal Support", message: "Call my lawyer", contacts: [] },
];
const record = () => {
  const count = Number(store.get("emergency_data_chunk_count") ?? 0);
  return count ? Array.from({ length: count }, (_, index) => store.get(`emergency_data_chunk_${index}`)).join("") : store.get(PLAN)!;
};

beforeEach(() => {
  jest.resetAllMocks();
  store.clear();
  store.set("user_phone_number", PHONE);
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => store.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  jest.mocked(encryptData).mockImplementation(async value => `RN1.${value}`);
  jest.mocked(decryptData).mockImplementation(async value => value.slice(4));
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("compatible saved message API", () => {
  it.each([false, true])("round-trips the supported collection input (object=%s)", async object => {
    await saveEmergencyPlanData(object ? { messages } : messages);
    expect(store.get(VERSION)).toBe("5");
    expect(record()).toMatch(/^RN1\./);
    // The released phone-keyed shape, rather than a new authoritative schema.
    expect(JSON.parse(record().slice(4))[PHONE].basicEmergencyInfo.messages[0].id).toBe("personal");
    expect(await loadEmergencyPlanData()).toEqual({ messages: [messages[1], messages[0]] });
    expect([...store.keys()].some(key => key.startsWith("saved_plan_undo_"))).toBe(false);
  });

  it("partitions an explicit account without changing the local account identity", async () => {
    await saveEmergencyPlanData(messages, "+12025550200");
    expect(JSON.parse(record().slice(4))["+12025550200"]).toBeDefined();
    expect(store.get("user_phone_number")).toBe(PHONE);
    expect(await loadEmergencyPlanData()).toEqual({ messages: [] });
  });

  it("never invents a phone number when saving before account setup", async () => {
    store.delete("user_phone_number");
    await saveEmergencyPlanData(messages);
    expect(JSON.parse(record().slice(4))[UNASSIGNED_PLAN_KEY]).toBeDefined();
    expect(store.has("user_phone_number")).toBe(false);
  });

  it("distinguishes a never-saved plan from an intentionally empty collection", async () => {
    expect(await loadEmergencyPlanSnapshot()).toEqual({ status: "empty", messages: [] });
    await saveEmergencyPlanData([]);
    expect(await loadEmergencyPlanSnapshot()).toEqual({ status: "ready", messages: [] });
  });

  it("blocks all storage writes when encryption fails", async () => {
    jest.mocked(encryptData).mockRejectedValueOnce(new Error("Encryption failed"));
    await expect(saveEmergencyPlanData(messages)).rejects.toThrow("Encryption failed");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("never writes the retired plaintext format", async () => {
    await saveEmergencyPlanData(messages);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith(VERSION, "3");
    for (const [key, value] of jest.mocked(SecureStore.setItemAsync).mock.calls) {
      if (key === PLAN || /saved_plan_undo_v1_chunk_/.test(key)) expect(value).toMatch(/^RN1\./);
    }
  });

  it("surfaces a storage failure instead of claiming the plan saved", async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("Native detail with private values"));
    await expect(saveEmergencyPlanData(messages)).rejects.toThrow("storage-unavailable");
    expect(store.has(PLAN)).toBe(false);
  });

  it("writes bounded encrypted chunks and cleans them when the plan shrinks", async () => {
    const large = [{ ...messages[0], message: "Private unicode 🧡".repeat(1000) }];
    await saveEmergencyPlanData(large);
    const count = Number(store.get("emergency_data_chunk_count"));
    expect(count).toBeGreaterThan(1);
    for (let index = 0; index < count; index++) expect(store.get(`emergency_data_chunk_${index}`)!.length).toBeLessThanOrEqual(1800);
    expect(await loadEmergencyPlanData()).toEqual({ messages: large });
    await saveEmergencyPlanData([messages[0]]);
    expect(store.has("emergency_data_chunk_count")).toBe(false);
    for (let index = 0; index < count; index++) expect(store.has(`emergency_data_chunk_${index}`)).toBe(false);
  });

  it("reads and upgrades a real plaintext retired shape", async () => {
    store.set(VERSION, "3");
    store.set(PLAN, JSON.stringify({ [PHONE]: { language: "es", lawyerInfo: { messages: [] } } }));
    expect(await loadEmergencyPlanData()).toEqual({ messages: [] });
    expect(store.get(VERSION)).toBe("5");
    expect(JSON.parse(record().slice(4))[PHONE].language).toBe("es");
  });

  it("retains readable plaintext when its optional upgrade fails", async () => {
    const original = JSON.stringify({ messages });
    store.set(PLAN, original);
    jest.mocked(encryptData).mockRejectedValueOnce(new Error("Unavailable key"));
    expect(await loadEmergencyPlanData()).toEqual({ messages });
    expect(store.get(PLAN)).toBe(original);
  });

  it.each(["decryption", "missing-chunk", "malformed-json", "unknown-version", "invalid-count"])(
    "reports %s as unreadable and refuses to overwrite the source", async failure => {
      store.set(VERSION, "5");
      store.set(PLAN, "RN1.{}");
      if (failure === "decryption") jest.mocked(decryptData).mockRejectedValue(new Error("private exception"));
      if (failure === "missing-chunk") { store.set("emergency_data_chunk_count", "2"); store.set("emergency_data_chunk_0", "RN1."); }
      if (failure === "invalid-count") store.set("emergency_data_chunk_count", "2abc");
      if (failure === "malformed-json") store.set(PLAN, "RN1.{broken");
      if (failure === "unknown-version") store.set(VERSION, "99");
      const original = new Map(store);
      expect(await loadEmergencyPlanSnapshot()).toEqual({ status: "unreadable", error: expect.objectContaining({ code: "unreadable-plan" }) });
      await expect(loadEmergencyPlanData()).rejects.toMatchObject({ code: "unreadable-plan" });
      await expect(saveEmergencyPlanData([])).rejects.toMatchObject({ code: "unreadable-plan" });
      expect(store).toEqual(original);
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    },
  );

  it("performs deletion/addition against the latest persisted messages", async () => {
    await saveEmergencyPlanData(messages);
    const addition = { id: "pet", topic: "Pet Care", message: "Feed Mochi", contacts: [] };
    await Promise.all([
      mutateEmergencyPlanData(current => current.filter(message => message.id !== "personal")),
      mutateEmergencyPlanData(current => [...current, addition]),
    ]);
    expect(await loadEmergencyPlanData()).toEqual({ messages: [messages[1], addition] });
  });

  it("rejects malformed caller data without replacing a saved plan", async () => {
    await saveEmergencyPlanData(messages);
    const original = new Map(store);
    await expect(saveEmergencyPlanData({ messages: undefined } as never)).rejects.toThrow("Invalid");
    expect(store).toEqual(original);
  });

  it("delegates reset and propagates reset failure", async () => {
    await resetEmergencyPlanData();
    expect(wipeSensitiveData).toHaveBeenCalledTimes(1);
    jest.mocked(wipeSensitiveData).mockRejectedValueOnce(new Error("Wipe failed"));
    await expect(resetEmergencyPlanData()).rejects.toThrow("Wipe failed");
  });
});
