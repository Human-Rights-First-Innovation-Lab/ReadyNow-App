import * as SecureStore from "expo-secure-store";
import type { BasicPlanDraft, BasicPlanRecord } from "../../../types/basic-plan";
import { beginOwnedBasicPlanDraft, discardOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../owned-basic-plan-store";
import { createBasicPlanAccess, invalidateBasicPlanAccess, beginBasicPlanAccessTransition } from "../basic-plan-access-fence";
import { BasicPlanDraftConflictError, BasicPlanPublicationPendingError } from "../basic-plan-errors";
import { BASIC_PLAN_RECORD_POINTER_KEY } from "../basic-plan-record-storage";
import { loadBasicPlanRecord, writeBasicPlanRecord } from "../recoverable-plan-record";
import { commitOwnedLegalSupport, loadAlertLegalSupport } from "../legal-support-store";
import { wipeSensitiveData } from "../../../app/utils/encryption-utils";
import { loadEmergencyPlanData, saveEmergencyPlanData } from "../../../app/utils/storage-utils";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const ACCOUNT = "auth0|synthetic-support";
const store = new Map<string, string>();
const read = async (key: string) => store.get(key) ?? null;
const write = async (key: string, value: string) => { store.set(key, value); };
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const legacy = { firstName: "Legacy", enableLocationSharing: true, location: { latitude: 10, longitude: 20 } };

const prepare = async () => {
  const access = createBasicPlanAccess(ACCOUNT);
  const record = await beginOwnedBasicPlanDraft(access, "support-session");
  const draft = record.draft!;
  draft.values.owner.firstName = "Synthetic";
  draft.values.owner.lastName = "Owner";
  draft.values.owner.hasANumber = "no";
  draft.values.legal.hasLawyer = "no";
  draft.values.legal.supportDecision = "accepted";
  draft.values.legal.intake = {
    countryOfBirth: "United States", dateOfBirth: "1990-01-15", email: "synthetic@example.org",
    emergencyContact: { contactId: "support-contact", name: "Synthetic Contact", phoneNumber: "+12025550101", relationship: "Family" },
    locationPermission: "yes", locationAuthorization: "granted",
  };
  draft.currentStep = "legal-intake";
  for (const step of ["owner", "a-number", "legal-choice", "legal-offer", "legal-intake"] as const) draft.stepStatus[step] = "answered";
  return { access, draft, revision: record.revision };
};
const enable = async () => {
  const prepared = await prepare();
  const record = await commitOwnedLegalSupport(prepared.access, prepared.draft, prepared.revision, "intake");
  return { ...prepared, record };
};
const requireReady = async (): Promise<BasicPlanRecord> => {
  const loaded = await loadBasicPlanRecord();
  if (loaded.status !== "ready") throw new Error("Expected committed fixture");
  return loaded.value as BasicPlanRecord;
};

beforeEach(() => {
  jest.clearAllMocks(); store.clear(); invalidateBasicPlanAccess();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(read);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(write);
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  store.set("user_info", JSON.stringify({ isAuthenticated: true, userId: ACCOUNT, phone: "+12025550100" }));
});

describe("Explicit encrypted legal support eligibility", () => {
  it("publishes the full validated payload only in the encrypted record, without touching deployed messages or flags", async () => {
    const { access, draft, revision } = await prepare();
    const untouched = ["additionalLegalHelp", "additionalLegalHelp_draft", "emergency_plan_data", "has_legal_support", "emergency_plan_completed", "alert_credential"];
    untouched.forEach(key => store.set(key, `existing-${key}`));
    const result = await commitOwnedLegalSupport(access, draft, revision, "intake");
    expect(result.revision).toBe(revision + 1);
    expect(result.legalSupportEligibility).toMatchObject({ state: "enabled", version: 1, sessionId: draft.sessionId,
      intake: { firstName: "Synthetic", lastName: "Owner", hasImmigrationAttorney: "No", countryOfBirth: "United States", dateOfBirth: "1990-01-15",
        emergencyContactName: "Synthetic Contact", emergencyContactEmail: "synthetic@example.org", canContactEmergencyContact: true, enableLocationSharing: true, canHRFContact: false } });
    expect(await requireReady()).toEqual(result);
    untouched.forEach(key => expect(store.get(key)).toBe(`existing-${key}`));
    const encryptedValues = [...store].filter(([key]) => key.startsWith("basic_plan_")).map(([, value]) => value).join("");
    expect(encryptedValues).not.toContain("Synthetic");
    expect(encryptedValues).not.toContain("1990-01-15");
    expect(encryptedValues).not.toContain(ACCOUNT);
  });

  it.each(["no", "unknown"] as const)("a fresh %s branch selection disables old intake until explicit completion", async answer => {
    const { access, record } = await enable();
    const draft = copy(record.draft!);
    draft.values.legal.hasLawyer = answer;
    draft.currentStep = "legal-offer";
    const saved = await commitOwnedLegalSupport(access, draft, record.revision, "branch");
    expect(saved.legalSupportEligibility).toEqual({ version: 1, sessionId: draft.sessionId, state: "disabled", reason: "incomplete" });
    expect(saved.draft!.values.legal.intake).toEqual(draft.values.legal.intake);
  });

  it("a Yes lawyer answer withdraws referral without clearing prior intake or messages", async () => {
    const { access, record } = await enable(); const draft = copy(record.draft!);
    draft.values.legal.hasLawyer = "yes";
    draft.values.legal.lawyer = { firstName: "Counsel", lastName: "Example", phoneNumber: "+12025550102", practice: "" };
    const saved = await commitOwnedLegalSupport(access, draft, record.revision, "branch");
    expect(saved.legalSupportEligibility).toMatchObject({ state: "disabled", reason: "has-lawyer" });
    expect(saved.draft!.values.legal.intake).toEqual(draft.values.legal.intake);
    expect(saved.draft!.messageDrafts).toEqual(draft.messageDrafts);
  });

  it.each(["accepted", "declined"] as const)("offer %s never enrolls from a retained old intake", async decision => {
    const { access, record } = await enable(); const draft = copy(record.draft!);
    draft.values.legal.supportDecision = decision;
    const saved = await commitOwnedLegalSupport(access, draft, record.revision, "offer");
    expect(saved.legalSupportEligibility).toMatchObject({ state: "disabled", reason: decision === "declined" ? "declined" : "incomplete" });
  });

  it.each([
    (draft: BasicPlanDraft) => { draft.values.legal.supportDecision = "declined"; },
    (draft: BasicPlanDraft) => { draft.values.legal.hasLawyer = "yes"; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.email = "changed@example.org"; },
    (draft: BasicPlanDraft) => { draft.stepStatus["legal-intake"] = "unanswered"; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.locationPermission = "no"; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.locationAuthorization = "denied"; },
  ])("ordinary Back/tab saves withdraw changed consent/intake and cannot re-enable by flipping back", async edit => {
    const { access, record } = await enable();
    const draft = copy(record.draft!); edit(draft);
    const changed = await saveOwnedBasicPlanDraft(access, draft, record.revision);
    expect(changed.legalSupportEligibility?.state).toBe("disabled");
    const restored = await saveOwnedBasicPlanDraft(access, record.draft!, changed.revision);
    expect(restored.legalSupportEligibility?.state).toBe("disabled");
    const explicit = await commitOwnedLegalSupport(access, restored.draft!, restored.revision, "intake");
    expect(explicit.legalSupportEligibility?.state).toBe("enabled");
  });

  it("ordinary source edits preserve the exact reviewed snapshot rather than silently republishing", async () => {
    const { access, record } = await enable(); const draft = copy(record.draft!);
    draft.values.owner.firstName = "Unsaved for referral";
    const saved = await saveOwnedBasicPlanDraft(access, draft, record.revision);
    expect(saved.legalSupportEligibility).toEqual(record.legalSupportEligibility);
  });

  it("discards with a disabled tombstone and retains withdrawal through a new session", async () => {
    const { access, record } = await enable();
    const discarded = await discardOwnedBasicPlanDraft(access, record.draft!.sessionId, record.revision);
    expect(discarded.legalSupportEligibility?.state).toBe("disabled");
    const next = await beginOwnedBasicPlanDraft(access, "next-session");
    expect(next.legalSupportEligibility?.state).toBe("disabled");
  });

  it("full wipe removes encrypted enrollment and invalidates a previously selected alert snapshot", async () => {
    await enable();
    const selected = await loadAlertLegalSupport();
    expect(await selected.isCurrent()).toBe(true);
    expect([...store.keys()].some(key => key.startsWith("basic_plan_record_v1"))).toBe(true);
    await wipeSensitiveData();
    expect(await loadBasicPlanRecord()).toEqual({ status: "empty" });
    expect([...store.keys()].some(key => key.startsWith("basic_plan_record_v1"))).toBe(false);
    expect(await selected.isCurrent()).toBe(false);
    expect((await loadAlertLegalSupport()).data).toBeNull();
  });

  it("generic saving an older flow without an eligibility field retains legacy behavior", async () => {
    const { access, draft, revision } = await prepare();
    const saved = await saveOwnedBasicPlanDraft(access, draft, revision);
    expect(Object.prototype.hasOwnProperty.call(saved, "legalSupportEligibility")).toBe(false);
  });

  it("captures caller values and preserves unrelated additive metadata", async () => {
    const { access, draft, revision } = await prepare();
    const current = await requireReady();
    await writeBasicPlanRecord({ ...current, futureRoot: "keep", draft: { ...current.draft, futureDraft: "keep" } });
    const saving = commitOwnedLegalSupport(access, draft, revision, "intake");
    draft.values.legal.intake.email = "later@example.org";
    const result = await saving;
    expect(result).toMatchObject({ futureRoot: "keep", draft: { futureDraft: "keep" }, legalSupportEligibility: { intake: { emergencyContactEmail: "synthetic@example.org" } } });
    result.draft!.values.legal.intake.email = "caller@example.org";
    expect((await requireReady()).draft!.values.legal.intake.email).toBe("synthetic@example.org");
  });

  it.each([
    (draft: BasicPlanDraft) => { draft.values.legal.intake.email = ""; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.dateOfBirth = ""; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.countryOfBirth = ""; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.locationAuthorization = "denied"; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.locationPermission = "no"; },
    (draft: BasicPlanDraft) => { draft.values.legal.intake.emergencyContact = null; },
    (draft: BasicPlanDraft) => { draft.stepStatus["legal-intake"] = "unanswered"; },
    (draft: BasicPlanDraft) => { draft.values.legal.supportDecision = "declined"; },
  ])("invalid or unreviewed intake never changes eligibility", async edit => {
    const { access, draft, revision } = await prepare(); edit(draft); const before = new Map(store);
    await expect(commitOwnedLegalSupport(access, draft, revision, "intake")).rejects.toThrow();
    expect(store).toEqual(before);
  });

  it("rejects stale revisions and simultaneous saves", async () => {
    const { access, draft, revision } = await prepare();
    const results = await Promise.allSettled([commitOwnedLegalSupport(access, draft, revision, "intake"), commitOwnedLegalSupport(access, draft, revision, "intake")]);
    expect(results.map(item => item.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(BasicPlanDraftConflictError);
  });

  it("rejects missing/foreign ownership and cannot resurrect an absent session", async () => {
    const { draft, revision } = await prepare(); const before = new Map(store);
    const other = createBasicPlanAccess("auth0|other");
    await expect(commitOwnedLegalSupport(other, draft, revision, "intake")).rejects.toThrow();
    expect(store).toEqual(before);
    store.clear();
    await expect(commitOwnedLegalSupport(other, draft, 0, "intake")).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
  });

  it("never overrides a pending publication or changes its protected baseline", async () => {
    const { access, draft, revision } = await prepare(); const current = await requireReady();
    const message = { id: "m", topic: "Personal Emergency", message: "Retain exact", contacts: [] };
    draft.messageDrafts.personal = { generatedText: message.message, customText: null, recipients: [], publication: {
      messageId: message.id, partitionPhone: "+12025550100", lastSavedSnapshot: null, pending: { before: null, after: message },
    } };
    await writeBasicPlanRecord({ ...current, draft });
    await expect(commitOwnedLegalSupport(access, draft, revision, "intake")).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
  });

  it("leaves prior committed eligibility readable when pointer replacement fails", async () => {
    const { access, record } = await enable(); const draft = copy(record.draft!); draft.values.legal.supportDecision = "declined";
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === BASIC_PLAN_RECORD_POINTER_KEY) throw new Error("synthetic native failure");
      await write(key, value);
    });
    await expect(commitOwnedLegalSupport(access, draft, record.revision, "offer")).rejects.toThrow();
    expect(await requireReady()).toEqual(record);
  });

  it("reloads the actual durable outcome after a pointer write succeeds then rejects", async () => {
    const { access, draft, revision } = await prepare();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      await write(key, value); if (key === BASIC_PLAN_RECORD_POINTER_KEY) throw new Error("uncertain native result");
    });
    await expect(commitOwnedLegalSupport(access, draft, revision, "intake")).rejects.toThrow();
    expect((await requireReady()).legalSupportEligibility?.state).toBe("enabled");
    await expect(commitOwnedLegalSupport(access, draft, revision, "intake")).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
  });
});

describe("Optional referral and alert-time location reader", () => {
  it.each([false, true])("retains a legacy intake without new account/profile requirements (existing draft: %s)", async draftExists => {
    if (draftExists) await prepare();
    store.delete("user_info"); store.set("additionalLegalHelp", JSON.stringify(legacy));
    const selected = await loadAlertLegalSupport();
    expect(selected.source).toBe("legacy"); expect(selected.data).toEqual(legacy);
    expect(await selected.isCurrent()).toBe(true);
  });

  it("ignores stale legacy intake and coordinates after explicit decline", async () => {
    const { access, draft, revision } = await prepare();
    draft.values.legal.supportDecision = "declined";
    await commitOwnedLegalSupport(access, draft, revision, "offer");
    store.set("additionalLegalHelp", JSON.stringify(legacy));
    const selected = await loadAlertLegalSupport();
    expect(selected.source).toBe("disabled"); expect(selected.data).toBeNull();
    expect(await selected.isCurrent()).toBe(false);
  });

  it("uses only the owned reviewed snapshot, never the old plain intake or saved coordinates", async () => {
    const { record } = await enable(); store.set("additionalLegalHelp", JSON.stringify(legacy));
    const selected = await loadAlertLegalSupport();
    expect(selected.source).toBe("owned"); expect(selected.data).toEqual(record.legalSupportEligibility!.state === "enabled" ? record.legalSupportEligibility!.intake : null);
    expect(selected.data?.location).toBeUndefined(); expect(await selected.isCurrent()).toBe(true);
  });

  it.each([null, { isAuthenticated: true, userId: "auth0|other" }, { isAuthenticated: false, userId: ACCOUNT }, { isAuthenticated: true }])("fails closed for missing/mismatched account identity %j", async identity => {
    await enable(); if (identity === null) store.delete("user_info"); else store.set("user_info", JSON.stringify(identity));
    expect((await loadAlertLegalSupport()).data).toBeNull();
  });

  it("rechecks a withdrawal before using async location or submitting a referral", async () => {
    const { access, record } = await enable(); const selected = await loadAlertLegalSupport();
    const draft = copy(record.draft!); draft.values.legal.supportDecision = "declined";
    await commitOwnedLegalSupport(access, draft, record.revision, "offer");
    expect(await selected.isCurrent()).toBe(false);
  });

  it("rechecks explicit new enrollment/withdrawal even when alert started from legacy data", async () => {
    store.set("additionalLegalHelp", JSON.stringify(legacy)); const selected = await loadAlertLegalSupport();
    const { access, draft, revision } = await prepare(); draft.values.legal.supportDecision = "declined";
    await commitOwnedLegalSupport(access, draft, revision, "offer");
    expect(await selected.isCurrent()).toBe(false);
  });

  it("revokes a pending optional referral across account/sign-out transitions", async () => {
    await enable(); const selected = await loadAlertLegalSupport();
    const finish = beginBasicPlanAccessTransition();
    expect(await selected.isCurrent()).toBe(false); finish();
    expect(await selected.isCurrent()).toBe(false);
  });

  it("fails closed on unreadable encrypted data while preserving all stored data for recovery", async () => {
    await enable(); store.set("additionalLegalHelp", JSON.stringify(legacy));
    store.set(BASIC_PLAN_RECORD_POINTER_KEY, "corrupted"); const before = new Map(store);
    expect((await loadAlertLegalSupport()).data).toBeNull(); expect(store).toEqual(before);
  });

  it("fails closed for a structurally invalid or missing-required-fields eligibility snapshot", async () => {
    const { record } = await enable();
    await writeBasicPlanRecord({ ...record, legalSupportEligibility: { version: 1, sessionId: "support-session", state: "enabled", intake: { firstName: "incomplete" } } });
    store.set("additionalLegalHelp", JSON.stringify(legacy));
    expect((await loadAlertLegalSupport()).data).toBeNull();
  });

  it("does not create or mutate storage when no optional intake exists", async () => {
    const before = new Map(store); const context = await loadAlertLegalSupport();
    expect(context.data).toBeNull(); expect(await context.isCurrent()).toBe(false);
    expect(store).toEqual(before);
  });

  it("a stalled optional native read fails closed within a bounded time and performs no writes", async () => {
    jest.useFakeTimers();
    let resume!: (value: string | null) => void;
    let stall = true;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (stall && key === BASIC_PLAN_RECORD_POINTER_KEY) {
        stall = false;
        return new Promise<string | null>(resolve => { resume = resolve; });
      }
      return read(key);
    });
    try {
      const waiting = loadAlertLegalSupport();
      await Promise.resolve(); await Promise.resolve();
      await jest.advanceTimersByTimeAsync(1000);
      const selected = await waiting;
      expect(selected.source).toBe("disabled"); expect(selected.data).toBeNull();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      resume(null);
      await loadBasicPlanRecord();
    } finally { jest.useRealTimers(); }
  });

  it.each(["pointer", "decryption-key"])("a stalled optional %s read never holds the actual legacy saved-message reader", async boundary => {
    const { record } = await enable();
    const messages = [{ id: "legacy-personal", topic: "Personal Emergency", message: "Legacy exact text", contacts: [{ id: "legacy-contact", name: "Legacy Contact", phoneNumber: "+12025550101" }] }];
    await saveEmergencyPlanData(messages, "+12025550100");
    store.set("user_phone_number", "+12025550100");
    const target = boundary === "pointer" ? BASIC_PLAN_RECORD_POINTER_KEY : "emergency_plan_encryption_key_aead";
    let release!: (value: string | null) => void;
    let enter!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    let stalled = false;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (key === target && !stalled) {
        stalled = true;
        enter();
        return new Promise(resolve => { release = resolve; });
      }
      return read(key);
    });
    jest.useFakeTimers();
    try {
      const optional = loadAlertLegalSupport();
      await entered;
      // This is the real encrypted canonical reader and shared transaction queue.
      // The optional record/key read is still unresolved at this point.
      expect((await loadEmergencyPlanData()).messages).toEqual(messages);
      await jest.advanceTimersByTimeAsync(1000);
      expect((await optional).source).toBe("disabled");
      expect(record.legalSupportEligibility?.state).toBe("enabled");
      release(store.get(target) ?? null);
      await Promise.resolve();
    } finally { jest.useRealTimers(); }
  });
});
