import * as SecureStore from "expo-secure-store";
import { getCurrentUser, getNativeSessionIdentity, isAuthenticated } from "../../../app/utils/auth-service";
import { decryptData, wipeSensitiveData } from "../../../app/utils/encryption-utils";
import { loadEmergencyPlanData, mutateEmergencyPlanData, saveEmergencyPlanData } from "../../../app/utils/storage-utils";
import type { MessageData } from "../../../app/components/MessageSetup";
import { createBasicPlanAccess, invalidateBasicPlanAccess, beginBasicPlanAccessTransition } from "../basic-plan-access-fence";
import { beginOwnedBasicPlanDraft, loadOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../owned-basic-plan-store";
import { BasicPlanDraftConflictError, BasicPlanPublicationPendingError } from "../basic-plan-errors";
import { BASIC_PLAN_RECORD_POINTER_KEY, runBasicPlanRecordTransaction } from "../basic-plan-record-storage";
import { isBasicPlanRecord } from "../basic-plan-draft";
import { writeBasicPlanRecord } from "../recoverable-plan-record";
import { commitOwnedLegalMessage, LegalMessageConflictError, reloadOwnedLegalMessage } from "../legal-message-store";
import { commitOwnedPersonalMessage, reloadOwnedPersonalMessage } from "../personal-message-store";
import { getLegalLawyerRecipient } from "../basic-plan-legal";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/auth-service", () => ({ getCurrentUser: jest.fn(), getNativeSessionIdentity: jest.fn(), isAuthenticated: jest.fn() }));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const ACCOUNT = "auth0|synthetic-a";
const PHONE = "+12025550100";
const OTHER_PHONE = "+12025550200";
const PLAN = "emergency_plan_data";
const VERSION = "emergency_data_format_version";
const store = new Map<string, string>();
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};
const unrelated: MessageData[] = [
  { id: "existing-personal-a", topic: "Personal Emergency", message: "Keep A exactly", contacts: [] },
  { id: "existing-personal-b", topic: "Personal Emergency", message: "Keep B exactly", contacts: [] },
  { id: "existing-legal", topic: "Legal Support", message: "Keep legal", contacts: [] },
  { id: "existing-pet", topic: "Pet Care", message: "Feed Mochi", contacts: [] },
  { id: "existing-legal-b", topic: "Legal Support", message: "Keep another legal message", contacts: [] },
];
const readNative = async (key: string) => store.get(key) ?? null;
const writeNative = async (key: string, value: string) => { store.set(key, value); };
const currentDraft = async (access = createBasicPlanAccess(ACCOUNT)) => {
  const loaded = await loadOwnedBasicPlanDraft(access);
  if (loaded.status !== "ready" || !loaded.record.draft) throw new Error("Expected owned synthetic draft");
  return loaded.record;
};
const setup = async () => {
  const access = createBasicPlanAccess(ACCOUNT);
  const record = await beginOwnedBasicPlanDraft(access, "session/synthetic-a");
  const draft = record.draft!;
  draft.currentStep = "legal-message";
  draft.values.owner.firstName = "Synthetic";
  draft.values.owner.lastName = "Owner";
  draft.stepStatus.owner = "answered";
  draft.values.legal.hasLawyer = "yes";
  draft.values.legal.lawyer = { firstName: "Lawyer", lastName: "Example", phoneNumber: "+12025550101", practice: "Practice" };
  draft.stepStatus["legal-choice"] = "answered";
  draft.stepStatus["lawyer-details"] = "answered";
  draft.stepStatus["share-contact"] = "skipped";
  draft.messageDrafts.legal = {
    generatedText: "Generated fallback", customText: "  Exact custom prose.\n新しい行 🧡\n", recipients: [
      { contactId: "basic-lawyer:session%2Fsynthetic-a", name: "Lawyer Example", phoneNumber: "+12025550101", relationship: "" },
    ],
  };
  return { access, draft, revision: record.revision };
};
const rawSavedDocument = async () => {
  const count = Number(store.get("emergency_data_chunk_count") ?? 0);
  const encrypted = count ? Array.from({ length: count }, (_, index) => store.get(`emergency_data_chunk_${index}`)).join("") : store.get(PLAN)!;
  return JSON.parse(await decryptData(encrypted)) as Record<string, unknown>;
};

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  invalidateBasicPlanAccess();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(readNative);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  jest.mocked(getCurrentUser).mockResolvedValue({ phone: PHONE, userId: ACCOUNT, isAuthenticated: true });
  jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-access", subject: ACCOUNT });
  jest.mocked(isAuthenticated).mockResolvedValue(true);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("Explicit Legal Message publication", () => {
  it("durably publishes exact reviewed text and recipients with a stable per-session ID", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision, "ar");
    const published = (await loadEmergencyPlanData()).messages;
    expect(published).toEqual([{
      id: "basic-legal:session%2Fsynthetic-a", topic: "Legal Support",
      message: draft.messageDrafts.legal!.customText,
      contacts: [{ id: "basic-lawyer:session%2Fsynthetic-a", name: "Lawyer Example", phoneNumber: "+12025550101" }],
    }]);
    expect(saved.draft!.currentStep).toBe("legal-message");
    expect(saved.draft!.stepStatus["legal-message"]).toBe("answered");
    expect(saved.draft!.messageDrafts.legal!.publication).toMatchObject({
      messageId: published[0].id, partitionPhone: PHONE, lastSavedSnapshot: published[0], pending: null,
    });
    expect(store.get("user_phone_number")).toBe(PHONE);
    expect(store.get(VERSION)).toBe("5");
    expect((await rawSavedDocument())[PHONE]).toMatchObject({ language: "ar" });
    expect(isBasicPlanRecord(saved)).toBe(true);
    expect(store.has("hasCompletedEmergencyPlan")).toBe(false);
    expect(store.has("hasCompletedOnboarding")).toBe(false);
    expect(store.has("additionalLegalHelp")).toBe(false);
    const secrets = [...store].filter(([key]) => key !== "user_phone_number").map(([, value]) => value).join("");
    expect(secrets).not.toContain("Exact custom prose");
    expect(secrets).not.toContain("Lawyer Example");
    expect(secrets).not.toContain(ACCOUNT);
  });

  it("preserves every existing Personal message, other topic, partition, language and unknown metadata", async () => {
    store.set("user_phone_number", PHONE);
    store.set(VERSION, "3");
    store.set(PLAN, JSON.stringify({
      [PHONE]: { language: "es", privateMetadata: { keep: [1, 2] },
        basicEmergencyInfo: { help: "keep", messages: unrelated.filter(message => message.topic === "Personal Emergency").map(message => ({ id: message.id, message: message.message, contacts: [] })) },
        lawyerInfo: { messages: [unrelated[2], unrelated[4]].map(message => ({ id: message.id, message: message.message, contacts: [] })) },
        topics: [{ "Pet Care": { futureCategory: true, messages: [{ id: unrelated[3].id, message: unrelated[3].message, contacts: [] }] } }],
      },
      [OTHER_PHONE]: { language: "ko", topics: [{ Other: { messages: [{ id: "foreign", message: "Unrelated account", contacts: [] }] } }] },
      futureRoot: { retain: true },
    }));
    const before = JSON.parse(store.get(PLAN)!);
    const { access, draft, revision } = await setup();
    await commitOwnedLegalMessage(access, draft, revision, "en");
    const messages = (await loadEmergencyPlanData()).messages;
    for (const message of unrelated) expect(messages).toContainEqual(message);
    const after = await rawSavedDocument();
    expect(after[OTHER_PHONE]).toEqual(before[OTHER_PHONE]);
    expect(after.futureRoot).toEqual(before.futureRoot);
    expect(after[PHONE]).toMatchObject({ language: "es", privateMetadata: { keep: [1, 2] }, basicEmergencyInfo: { help: "keep" } });
    expect((after[PHONE] as { topics: unknown[] }).topics).toEqual(before[PHONE].topics);
  });

  it("updates only its own stable ID and repeated saves never add duplicates", async () => {
    const { access, draft, revision } = await setup();
    let saved = await commitOwnedLegalMessage(access, draft, revision);
    await mutateEmergencyPlanData(messages => [...messages, ...unrelated]);
    saved.draft!.messageDrafts.legal!.customText = "Second exact edit";
    saved = await commitOwnedLegalMessage(access, saved.draft!, saved.revision);
    await commitOwnedLegalMessage(access, saved.draft!, saved.revision);
    const messages = (await loadEmergencyPlanData()).messages;
    expect(messages.filter(message => message.id.startsWith("basic-legal:"))).toHaveLength(1);
    expect(messages.find(message => message.id.startsWith("basic-legal:"))?.message).toBe("Second exact edit");
    for (const message of unrelated) expect(messages).toContainEqual(message);
  });

  it.each(["text", "recipients", "duplicate-recipient", "invalid-phone"])("refuses invalid reviewed %s without storage changes", async invalid => {
    const { access, draft, revision } = await setup();
    if (invalid === "text") draft.messageDrafts.legal!.customText = "  \n";
    if (invalid === "recipients") draft.messageDrafts.legal!.recipients = [];
    if (invalid === "duplicate-recipient") draft.messageDrafts.legal!.recipients.push({ ...draft.messageDrafts.legal!.recipients[0] });
    if (invalid === "invalid-phone") draft.messageDrafts.legal!.recipients[0].phoneNumber = "011442055550100";
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toMatchObject({ code: "invalid-legal-message" });
    expect(store).toEqual(before);
  });

  it.each(["native-subject", "profile-subject", "phone-argument", "legacy-selector"])("rejects %s mismatch without touching either plan", async mismatch => {
    const { access, draft, revision } = await setup();
    if (mismatch === "native-subject") jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "other", subject: "auth0|other" });
    if (mismatch === "profile-subject") jest.mocked(getCurrentUser).mockResolvedValue({ phone: PHONE, userId: "auth0|other", isAuthenticated: true });
    if (mismatch === "legacy-selector") store.set("user_phone_number", OTHER_PHONE);
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision, "en", mismatch === "phone-argument" ? OTHER_PHONE : undefined)).rejects.toThrow();
    expect(store).toEqual(before);
  });

  it.each(["flat", "unassigned", "foreign-first"])("never binds an absent selector by hiding an existing %s fallback plan", async format => {
    const { access, draft, revision } = await setup();
    if (format === "flat") store.set(PLAN, JSON.stringify({ messages: unrelated, language: "es" }));
    if (format === "unassigned") await saveEmergencyPlanData(unrelated);
    if (format === "foreign-first") await saveEmergencyPlanData(unrelated, OTHER_PHONE);
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    expect(store).toEqual(before);
    expect(store.has("user_phone_number")).toBe(false);
    expect((await loadEmergencyPlanData()).messages).toEqual(expect.arrayContaining(unrelated));
  });

  it("can initialize an absent selector for an already named authenticated partition", async () => {
    await saveEmergencyPlanData(unrelated, PHONE);
    const { access, draft, revision } = await setup();
    await commitOwnedLegalMessage(access, draft, revision);
    expect(store.get("user_phone_number")).toBe(PHONE);
    expect((await loadEmergencyPlanData()).messages).toEqual(expect.arrayContaining(unrelated));
  });

  it("detects an existing message-ID collision without adopting it by topic or overwriting", async () => {
    store.set("user_phone_number", PHONE);
    const { access, draft, revision } = await setup();
    await saveEmergencyPlanData([{ ...unrelated[0], id: "basic-legal:session%2Fsynthetic-a" }]);
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toBeInstanceOf(LegalMessageConflictError);
    expect(store).toEqual(before);
  });

  it.each(["edit", "delete"])("refuses a concurrent legacy %s of its published ID until explicit review", async change => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    const id = saved.draft!.messageDrafts.legal!.publication!.messageId;
    await mutateEmergencyPlanData(messages => change === "delete" ? messages.filter(message => message.id !== id)
      : messages.map(message => message.id === id ? { ...message, message: "Legacy custom edit", futureMetadata: { keep: true } } : message));
    const before = new Map(store);
    saved.draft!.messageDrafts.legal!.customText = "A stale P5 edit";
    await expect(commitOwnedLegalMessage(access, saved.draft!, saved.revision)).rejects.toBeInstanceOf(LegalMessageConflictError);
    expect(store).toEqual(before);
    const reviewed = await reloadOwnedLegalMessage(access, saved.revision);
    if (change === "edit") {
      expect(reviewed.draft!.messageDrafts.legal!.customText).toBe("Legacy custom edit");
      expect(reviewed.draft!.messageDrafts.legal!.publication!.lastSavedSnapshot).toHaveProperty("futureMetadata", { keep: true });
    } else {
      expect(reviewed.draft!.messageDrafts.legal!.publication!.messageId).not.toBe(id);
      expect(reviewed.draft!.messageDrafts.legal!.publication!.lastSavedSnapshot).toBeNull();
      expect((await loadEmergencyPlanData()).messages.some(message => message.id === id)).toBe(false);
    }
    await commitOwnedLegalMessage(access, reviewed.draft!, reviewed.revision);
    const published = (await loadEmergencyPlanData()).messages;
    expect(published).toHaveLength(1);
    expect(published[0].message).toBe(change === "edit" ? "Legacy custom edit" : draft.messageDrafts.legal!.customText);
    if (change === "delete") expect(published[0].id).not.toBe(id);
  });

  it.each(["canonical", "finalization"])("retains a durable retry intent after %s failure, without duplicate IDs", async failedStage => {
    const { access, draft, revision } = await setup();
    let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!failed && ((failedStage === "canonical" && key === PLAN) ||
          (failedStage === "finalization" && key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === 3))) {
        failed = true;
        throw new Error("Synthetic native write rejection");
      }
      await writeNative(key, value);
    });
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    const retained = await currentDraft(access);
    expect(retained.revision).toBe(revision + 1);
    expect(retained.draft!.stepStatus["legal-message"]).toBe("unanswered");
    expect(retained.draft!.messageDrafts.legal!.publication!.pending).not.toBeNull();
    await expect(saveOwnedBasicPlanDraft(access, retained.draft!, retained.revision)).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
    const retried = await commitOwnedLegalMessage(access, draft, revision);
    expect(retried.draft!.messageDrafts.legal!.publication!.pending).toBeNull();
    expect(retried.draft!.stepStatus["legal-message"]).toBe("answered");
    const messages = (await loadEmergencyPlanData()).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0].message).toBe(draft.messageDrafts.legal!.customText);
  });

  it("keeps prepared intent intact if the saved message changes before retry", async () => {
    const { access, draft, revision } = await setup();
    let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!failed && key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === 3) {
        failed = true; throw new Error("Fail finalization");
      }
      await writeNative(key, value);
    });
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    await mutateEmergencyPlanData(messages => messages.map(message => ({ ...message, message: "Later legacy edit" })));
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toBeInstanceOf(LegalMessageConflictError);
    expect(store).toEqual(before);
    const reviewed = await reloadOwnedLegalMessage(access, revision);
    expect(reviewed.draft!.messageDrafts.legal!.customText).toBe("Later legacy edit");
    expect(reviewed.draft!.messageDrafts.legal!.publication!.pending).toBeNull();
  });

  it("loading a prepared record never publishes, and a fresh admitted session can explicitly retry", async () => {
    const { access, draft, revision } = await setup();
    let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!failed && key === PLAN) { failed = true; throw new Error("Fail canonical mutation"); }
      await writeNative(key, value);
    });
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    // Retired journal recovery is part of canonical reads, not publication.
    expect((await loadEmergencyPlanData()).messages).toEqual([]);
    invalidateBasicPlanAccess();
    const resumedAccess = createBasicPlanAccess(ACCOUNT);
    jest.mocked(SecureStore.setItemAsync).mockClear();
    const resumed = await currentDraft(resumedAccess);
    expect(resumed.draft!.messageDrafts.legal!.publication!.pending).not.toBeNull();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    await commitOwnedLegalMessage(resumedAccess, resumed.draft!, resumed.revision);
    expect((await loadEmergencyPlanData()).messages).toHaveLength(1);
  });

  it("does not publish anything when the encrypted intent commit fails", async () => {
    const { access, draft, revision } = await setup();
    const original = await currentDraft(access);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === 2) throw new Error("Fail prepare");
      await writeNative(key, value);
    });
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    expect(await currentDraft(access)).toEqual(original);
    expect(store.has(PLAN)).toBe(false);
    expect(store.has("user_phone_number")).toBe(false);
  });

  it("reserves revision capacity for both intent and finalization before any saved-message write", async () => {
    const { access, draft } = await setup();
    const original = await currentDraft(access);
    await writeBasicPlanRecord({ ...original, revision: Number.MAX_SAFE_INTEGER - 1, draft });
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, Number.MAX_SAFE_INTEGER - 1)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(store).toEqual(before);
    expect(store.has(PLAN)).toBe(false);
  });

  it("rejects simultaneous stale publications instead of allocating a second ID", async () => {
    const { access, draft, revision } = await setup();
    const outcomes = await Promise.allSettled([
      commitOwnedLegalMessage(access, draft, revision), commitOwnedLegalMessage(access, draft, revision),
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
    expect((await loadEmergencyPlanData()).messages).toHaveLength(1);
  });

  it("will not replace a prepared review with edited text during retry", async () => {
    const { access, draft, revision } = await setup();
    let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!failed && key === PLAN) { failed = true; throw new Error("Fail canonical"); }
      await writeNative(key, value);
    });
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    const before = new Map(store);
    draft.messageDrafts.legal!.customText = "An unreviewed replacement";
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(store).toEqual(before);
  });

  it("rejects ordinary draft attempts to forge a publication baseline", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    saved.draft!.messageDrafts.legal!.publication!.lastSavedSnapshot = null;
    await expect(saveOwnedBasicPlanDraft(access, saved.draft!, saved.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
  });

  it("serializes legacy edits after publication, so they remain authoritative on the next P5 save", async () => {
    const { access, draft, revision } = await setup();
    const publishing = commitOwnedLegalMessage(access, draft, revision);
    const saved = await publishing;
    await mutateEmergencyPlanData(messages => messages.map(message => ({ ...message, message: "Legacy latest" })));
    await expect(commitOwnedLegalMessage(access, saved.draft!, saved.revision)).rejects.toBeInstanceOf(LegalMessageConflictError);
    expect((await loadEmergencyPlanData()).messages[0].message).toBe("Legacy latest");
  });

  it("does not reveal or replace foreign owned drafts", async () => {
    const { access, draft, revision } = await setup();
    invalidateBasicPlanAccess();
    const foreignAccess = createBasicPlanAccess("auth0|other");
    jest.mocked(getCurrentUser).mockResolvedValue({ phone: OTHER_PHONE, userId: "auth0|other", isAuthenticated: true });
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "other", subject: "auth0|other" });
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(foreignAccess, draft, revision)).rejects.toMatchObject({ reason: "different-account" });
    expect(store).toEqual(before);
    expect(() => access.assertCurrent()).toThrow();
  });

  it("does not overwrite unreadable canonical data or prepare a draft intent", async () => {
    const { access, draft, revision } = await setup();
    store.set(PLAN, "RN1.corrupt"); store.set(VERSION, "5");
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toThrow();
    expect(store).toEqual(before);
  });

  it("invalidates in-flight publication synchronously when auth changes during encryption/native IO", async () => {
    const { access, draft, revision } = await setup();
    const entered = deferred(); const release = deferred();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (key === "user_phone_number") { entered.resolve(); await release.promise; }
      return readNative(key);
    });
    const publishing = commitOwnedLegalMessage(access, draft, revision);
    await entered.promise;
    const endTransition = beginBasicPlanAccessTransition();
    release.resolve();
    await expect(publishing).rejects.toThrow();
    endTransition();
    expect(store.has(PLAN)).toBe(false);
  });

  it("full reset clears both canonical messages and encrypted publication intent, without recreation", async () => {
    const { access, draft, revision } = await setup();
    await commitOwnedLegalMessage(access, draft, revision);
    const entered = deferred(); const release = deferred();
    const block = runBasicPlanRecordTransaction(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const publishing = commitOwnedLegalMessage(access, draft, revision);
    const wipe = wipeSensitiveData();
    release.resolve();
    await block;
    await expect(publishing).rejects.toThrow();
    await wipe;
    expect(store.has(PLAN)).toBe(false);
    expect([...store.keys()].some(key => key.startsWith("basic_plan_record_v1"))).toBe(false);
    expect(store.has("user_phone_number")).toBe(false);
  });

  it("captures caller values before the first await", async () => {
    const { access, draft, revision } = await setup();
    const publishing = commitOwnedLegalMessage(access, draft, revision);
    draft.messageDrafts.legal!.customText = "Later keystroke";
    draft.messageDrafts.legal!.recipients[0].name = "Later label";
    await publishing;
    const actual = (await loadEmergencyPlanData()).messages[0];
    expect(actual.message).not.toBe("Later keystroke");
    expect(actual.contacts[0].name).toBe("Lawyer Example");
  });

  it("validates additive publication metadata without requiring it on older schema-1 drafts", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    expect(isBasicPlanRecord(saved)).toBe(true);
    const malformed = JSON.parse(JSON.stringify(saved)) as typeof saved;
    malformed.draft!.messageDrafts.legal!.publication!.pending = { before: null, after: { id: "wrong", topic: "Legal Support", message: "x", contacts: [] } };
    expect(isBasicPlanRecord(malformed)).toBe(false);
    const old = JSON.parse(JSON.stringify(saved)) as typeof saved;
    delete old.draft!.messageDrafts.legal!.publication;
    expect(isBasicPlanRecord(old)).toBe(true);
  });

  it.each(["no", "unknown", "unanswered"] as const)("never publishes retained lawyer details for a %s answer", async answer => {
    const { access, draft, revision } = await setup();
    draft.values.legal.hasLawyer = answer;
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toMatchObject({ code: "invalid-legal-message" });
    expect(store).toEqual(before);
  });

  it.each(["lawyer-first", "lawyer-last", "lawyer-phone", "unanswered-details", "changed-lawyer", "additional-recipient"])(
    "refuses malformed or unreviewed lawyer destination: %s", async invalid => {
      const { access, draft, revision } = await setup();
      if (invalid === "lawyer-first") draft.values.legal.lawyer.firstName = " ";
      if (invalid === "lawyer-last") draft.values.legal.lawyer.lastName = " ";
      if (invalid === "lawyer-phone") draft.values.legal.lawyer.phoneNumber = "011442055550100";
      if (invalid === "unanswered-details") draft.stepStatus["lawyer-details"] = "unanswered";
      if (invalid === "changed-lawyer") draft.values.legal.lawyer.phoneNumber = "+12025550102";
      if (invalid === "additional-recipient") draft.messageDrafts.legal!.recipients.push({
        contactId: "friend", name: "Friend", phoneNumber: "+12025550102", relationship: "Friend",
      });
      const before = new Map(store);
      await expect(commitOwnedLegalMessage(access, draft, revision)).rejects.toMatchObject({ code: "invalid-legal-message" });
      expect(store).toEqual(before);
    },
  );

  it("preserves legacy recipient edits on reload and requires explicit lawyer review before another save", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    const id = saved.draft!.messageDrafts.legal!.publication!.messageId;
    await mutateEmergencyPlanData(messages => messages.map(message => message.id === id ? {
      ...message, message: "Exact legacy custom text\n", contacts: [
        { id: "legacy-other", name: "Other Lawyer", phoneNumber: "+12025550103", futureContactMetadata: true },
      ],
    } : message));
    const reloaded = await reloadOwnedLegalMessage(access, saved.revision);
    expect(reloaded.draft!.messageDrafts.legal!.customText).toBe("Exact legacy custom text\n");
    expect(reloaded.draft!.messageDrafts.legal!.recipients).toEqual([
      { contactId: "legacy-other", name: "Other Lawyer", phoneNumber: "+12025550103", relationship: "" },
    ]);
    const before = new Map(store);
    await expect(commitOwnedLegalMessage(access, reloaded.draft!, reloaded.revision)).rejects.toMatchObject({ code: "invalid-legal-message" });
    expect(store).toEqual(before);
    reloaded.draft!.messageDrafts.legal!.recipients = [getLegalLawyerRecipient(reloaded.draft!)];
    const reviewed = await commitOwnedLegalMessage(access, reloaded.draft!, reloaded.revision);
    expect(reviewed.draft!.messageDrafts.legal!.customText).toBe("Exact legacy custom text\n");
    expect((await loadEmergencyPlanData()).messages[0].contacts).toEqual([
      { id: "basic-lawyer:session%2Fsynthetic-a", name: "Lawyer Example", phoneNumber: "+12025550101" },
    ]);
  });

  it.each(["personal", "legal"] as const)("serializes recovery by refusing another topic while %s has a pending intent", async pendingKey => {
    const { access, draft, revision } = await setup();
    draft.messageDrafts.personal = {
      generatedText: "Personal draft", customText: null, recipients: [
        { contactId: "friend", name: "Friend", phoneNumber: "+12025550102", relationship: "Friend" },
      ],
    };
    const firstCommit = pendingKey === "personal" ? commitOwnedPersonalMessage : commitOwnedLegalMessage;
    const secondCommit = pendingKey === "personal" ? commitOwnedLegalMessage : commitOwnedPersonalMessage;
    const secondReload = pendingKey === "personal" ? reloadOwnedLegalMessage : reloadOwnedPersonalMessage;
    let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (!failed && key === PLAN) { failed = true; throw new Error("Fail canonical"); }
      await writeNative(key, value);
    });
    await expect(firstCommit(access, draft, revision)).rejects.toThrow();
    const retained = await currentDraft(access);
    expect(retained.draft!.messageDrafts[pendingKey]!.publication!.pending).not.toBeNull();
    const before = new Map(store);
    await expect(secondCommit(access, retained.draft!, retained.revision)).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
    await expect(secondReload(access, retained.revision)).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
    await expect(saveOwnedBasicPlanDraft(access, retained.draft!, retained.revision)).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
    expect(store).toEqual(before);
    await firstCommit(access, draft, revision);
  });

  it("protects Legal publication metadata during a Personal commit as well as ordinary draft saves", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    saved.draft!.messageDrafts.personal = {
      generatedText: "Personal draft", customText: null, recipients: [
        { contactId: "friend", name: "Friend", phoneNumber: "+12025550102", relationship: "Friend" },
      ],
    };
    saved.draft!.messageDrafts.legal!.publication!.lastSavedSnapshot = null;
    const before = new Map(store);
    await expect(commitOwnedPersonalMessage(access, saved.draft!, saved.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    await expect(saveOwnedBasicPlanDraft(access, saved.draft!, saved.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(store).toEqual(before);
  });

  it("rejects publication snapshots from another topic without changing schema-1 compatibility", async () => {
    const { access, draft, revision } = await setup();
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    saved.draft!.messageDrafts.legal!.publication!.lastSavedSnapshot!.topic = "Personal Emergency";
    expect(isBasicPlanRecord(saved)).toBe(false);
  });

  it("leaves existing support decisions, enrollment and completion flags byte-for-byte unchanged", async () => {
    const { access, draft, revision } = await setup();
    const externalValues = {
      has_legal_support: "false", additionalLegalHelp: '{"consent":false,"retained":"legacy"}',
      additionalLegalHelp_draft: '{"retained":"intake draft"}', emergency_plan_completed: "false",
      hasCompletedEmergencyPlan: "false", hasCompletedOnboarding: "true",
    };
    Object.entries(externalValues).forEach(([key, value]) => store.set(key, value));
    draft.values.legal.supportDecision = "accepted";
    draft.values.legal.intake.countryOfBirth = "Retained draft field";
    const saved = await commitOwnedLegalMessage(access, draft, revision);
    await reloadOwnedLegalMessage(access, saved.revision);
    expect(Object.fromEntries(Object.keys(externalValues).map(key => [key, store.get(key)]))).toEqual(externalValues);
  });
});
