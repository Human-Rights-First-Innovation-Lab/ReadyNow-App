import * as SecureStore from "expo-secure-store";
import { getCurrentUser, getNativeSessionIdentity, isAuthenticated } from "../../../app/utils/auth-service";
import { decryptData, wipeSensitiveData } from "../../../app/utils/encryption-utils";
import { loadEmergencyPlanData, mutateEmergencyPlanData } from "../../../app/utils/storage-utils";
import { createBasicPlanAccess, invalidateBasicPlanAccess } from "../basic-plan-access-fence";
import { getBasicPlanPermissionReview } from "../basic-plan-completion";
import {
  acknowledgeOwnedBasicPlanCompletion, BasicPlanCompletionMessageConflictError, clearOwnedPendingBasicPlanCompletion,
  commitOwnedBasicPlanCompletion, verifyOwnedBasicPlanCompletion,
} from "../basic-plan-completion-store";
import { BASIC_PLAN_RECORD_POINTER_KEY, basicPlanRecordChunkKey, basicPlanRecordManifestKey } from "../basic-plan-record-storage";
import { BasicPlanDraftConflictError, BasicPlanPublicationPendingError } from "../basic-plan-errors";
import { beginOwnedBasicPlanDraft, discardOwnedBasicPlanDraft, loadOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../owned-basic-plan-store";
import { commitOwnedPersonalMessage, reloadOwnedPersonalMessage } from "../personal-message-store";
import { commitOwnedLegalMessage, reloadOwnedLegalMessage } from "../legal-message-store";
import { commitOwnedLegalSupport } from "../legal-support-store";
import { getLegalLawyerRecipient } from "../basic-plan-legal";
import { writeBasicPlanRecord } from "../recoverable-plan-record";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/auth-service", () => ({ getCurrentUser: jest.fn(), getNativeSessionIdentity: jest.fn(), isAuthenticated: jest.fn() }));
jest.mock("../../../app/utils/secureRandom", () => ({ generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)) }));

const ACCOUNT = "auth0|synthetic-completion";
const PHONE = "+12025550100";
const FLAG = "emergency_plan_completed";
const store = new Map<string, string>();
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const readNative = async (key: string) => store.get(key) ?? null;
const writeNative = async (key: string, value: string) => { store.set(key, value); };
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};
const current = async (access = createBasicPlanAccess(ACCOUNT)) => {
  const loaded = await loadOwnedBasicPlanDraft(access);
  if (loaded.status !== "ready" || !loaded.record.draft) throw new Error("Expected synthetic owned draft");
  return loaded.record;
};
const setup = async (lawyer = false) => {
  const access = createBasicPlanAccess(ACCOUNT);
  let record = await beginOwnedBasicPlanDraft(access, "synthetic-completion/session");
  const draft = record.draft!;
  draft.values.owner.firstName = "Synthetic";
  draft.values.owner.lastName = "Owner";
  draft.stepStatus.owner = "answered";
  for (const step of ["a-number", "documents", "medications", "doctor", "medical-needs"] as const) draft.stepStatus[step] = "skipped";
  draft.currentStep = "personal-message";
  draft.messageDrafts.personal = {
    generatedText: "Generated fallback", customText: "  Exact published personal\n新しい行 🧡\n",
    recipients: [{ contactId: "contact-a", name: "Contact Example", phoneNumber: "+12025550101", relationship: "Friend" }],
  };
  record = await commitOwnedPersonalMessage(access, draft, record.revision, "ar");
  record.draft!.values.legal.hasLawyer = lawyer ? "yes" : "no";
  record.draft!.stepStatus["legal-choice"] = "answered";
  record.draft!.currentStep = lawyer ? "share-contact" : "legal-offer";
  if (lawyer) {
    record.draft!.stepStatus["lawyer-details"] = "answered";
    record.draft!.values.legal.lawyer = { firstName: "Lawyer", lastName: "Example", phoneNumber: "+12025550102", practice: "Practice" };
  }
  record = await commitOwnedLegalSupport(access, record.draft!, record.revision, "branch");
  if (lawyer) {
    record.draft!.stepStatus["share-contact"] = "skipped";
    record.draft!.currentStep = "legal-message";
    record.draft!.messageDrafts.legal = { generatedText: "Legal baseline", customText: "Legal exact custom", recipients: [getLegalLawyerRecipient(record.draft!)] };
    record = await commitOwnedLegalMessage(access, record.draft!, record.revision, "ar");
  } else {
    record.draft!.values.legal.supportDecision = "declined";
    record.draft!.stepStatus["legal-offer"] = "answered";
    record = await commitOwnedLegalSupport(access, record.draft!, record.revision, "offer");
  }
  record.draft!.currentStep = "heads-up";
  record = await saveOwnedBasicPlanDraft(access, record.draft!, record.revision);
  return { access, record, draft: record.draft!, revision: record.revision, review: getBasicPlanPermissionReview(record.draft!)! };
};
const finish = (fixture: Awaited<ReturnType<typeof setup>>) => commitOwnedBasicPlanCompletion(fixture.access, fixture.draft, fixture.revision, fixture.review);
const setupAcceptedSupport = async () => {
  const fixture = await setup();
  fixture.record.draft!.values.legal.supportDecision = "accepted";
  fixture.record.draft!.values.legal.intake = {
    countryOfBirth: "Synthetic Country", dateOfBirth: "1990-01-15", email: "synthetic@example.invalid",
    emergencyContact: { contactId: "intake-only", name: "Intake Only", phoneNumber: "+12025550109", relationship: "Sibling" },
    locationPermission: "yes", locationAuthorization: "granted",
  };
  fixture.record.draft!.stepStatus["legal-intake"] = "answered";
  fixture.record.draft!.currentStep = "legal-intake";
  let saved = await commitOwnedLegalSupport(fixture.access, fixture.record.draft!, fixture.record.revision, "intake");
  saved.draft!.currentStep = "heads-up";
  saved = await saveOwnedBasicPlanDraft(fixture.access, saved.draft!, saved.revision);
  return { ...fixture, record: saved, draft: saved.draft!, revision: saved.revision, review: getBasicPlanPermissionReview(saved.draft!)! };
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

describe("Owned durable Basic Plan completion", () => {
  it.each([false, true])("commits the encrypted exact milestone before old readiness; lawyer=%s", async lawyer => {
    const fixture = await setup(lawyer);
    const beforeMessages = await loadEmergencyPlanData();
    const events: { key: string; value: string }[] = [];
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { events.push({ key, value }); await writeNative(key, value); });
    const saved = await finish(fixture);
    expect(saved.revision).toBe(fixture.revision + 2);
    expect(saved.completion).toMatchObject({ version: 1, sessionId: fixture.draft.sessionId, partitionPhone: PHONE, state: "complete", acknowledged: false, legacyAlreadyCompleted: false, permissionReview: fixture.review });
    expect(saved.completion!.messages).toHaveLength(lawyer ? 2 : 1);
    expect(saved.draft!.stepStatus["heads-up"]).toBe("answered");
    expect(events.filter(event => event.key === BASIC_PLAN_RECORD_POINTER_KEY)).toHaveLength(2);
    const pointers = events.map((event, index) => event.key === BASIC_PLAN_RECORD_POINTER_KEY ? index : -1).filter(index => index >= 0);
    const flag = events.findIndex(event => event.key === FLAG);
    expect(flag).toBeGreaterThan(pointers[0]);
    expect(flag).toBeLessThan(pointers[1]);
    expect(store.get(FLAG)).toBe("true");
    expect(await loadEmergencyPlanData()).toEqual(beforeMessages);
    expect(await verifyOwnedBasicPlanCompletion(fixture.access, saved.revision)).toBe(true);
    expect(store.has("additionalLegalHelp")).toBe(false);
    const encrypted = [...store].filter(([key]) => key.startsWith("basic_plan_record_")).map(([, value]) => value).join("");
    expect(encrypted).not.toContain("Contact Example");
    expect(encrypted).not.toContain(ACCOUNT);
  });

  it("protects existing completed legacy access and preserves every unrelated key", async () => {
    store.set(FLAG, "true");
    store.set("future-marker", "untouched");
    const fixture = await setup();
    const saved = await finish(fixture);
    expect(saved.completion!.legacyAlreadyCompleted).toBe(true);
    expect(store.get(FLAG)).toBe("true");
    expect(store.get("future-marker")).toBe("untouched");
    expect(saved.legalSupportEligibility).toEqual(fixture.record.legalSupportEligibility);
  });

  it("finishes accepted support only after the full eligible intake and separate Next Steps acknowledgement", async () => {
    const fixture = await setupAcceptedSupport();
    const saved = await finish(fixture);
    expect(saved.legalSupportEligibility?.state).toBe("enabled");
    expect(saved.completion!.messages).toHaveLength(1);
    expect(saved.completion!.permissionReview.messages[0].recipients.map(recipient => recipient.id)).toEqual(["contact-a"]);
    expect(store.has("additionalLegalHelp")).toBe(false);
  });

  it.each(["unacknowledged", "disabled", "stale-intake"])("refuses accepted support %s before any completion projection", async condition => {
    const fixture = await setupAcceptedSupport();
    if (condition === "unacknowledged") fixture.draft.currentStep = "legal-intake";
    if (condition === "disabled") fixture.record.legalSupportEligibility = { version: 1, sessionId: fixture.draft.sessionId, state: "disabled", reason: "incomplete" };
    if (condition === "stale-intake" && fixture.record.legalSupportEligibility?.state === "enabled") fixture.record.legalSupportEligibility.intake.emergencyContactName = "Old Name";
    await writeBasicPlanRecord(fixture.record);
    const before = new Map(store);
    await expect(finish(fixture)).rejects.toThrow();
    expect(store).toEqual(before);
    expect(store.has(FLAG)).toBe(false);
  });

  it.each(["permission", "owner", "status", "personal-text", "source-edit", "wrong-step"])("rejects unreviewed %s before any marker or readiness write", async kind => {
    const fixture = await setup();
    if (kind === "owner") fixture.draft.values.owner.firstName = "";
    if (kind === "status") fixture.draft.stepStatus.documents = "unanswered";
    if (kind === "personal-text") fixture.draft.messageDrafts.personal!.customText = "Unpublished";
    if (kind === "source-edit") fixture.draft.values.owner.firstName = "Unsaved";
    if (kind === "wrong-step") fixture.draft.currentStep = "owner";
    const before = new Map(store);
    await expect(commitOwnedBasicPlanCompletion(fixture.access, fixture.draft, fixture.revision, kind === "permission" ? null : fixture.review)).rejects.toThrow();
    expect(store).toEqual(before);
    expect(store.has(FLAG)).toBe(false);
  });

  it.each(["personal", "legal"] as const)("requires the current canonical %s snapshot and reports its review destination", async key => {
    const fixture = await setup(true);
    const id = fixture.draft.messageDrafts[key]!.publication!.messageId;
    await mutateEmergencyPlanData(messages => messages.map(message => message.id === id ? { ...message, message: "Exact changed legacy prose" } : message));
    const before = new Map(store);
    await expect(finish(fixture)).rejects.toMatchObject({ code: "basic-completion-message-conflict", messageKey: key });
    expect(store).toEqual(before);
  });

  it("does not confuse metadata edits, deletion or same-topic extra messages with the bound publication", async () => {
    const fixture = await setup();
    const id = fixture.draft.messageDrafts.personal!.publication!.messageId;
    await mutateEmergencyPlanData(messages => [...messages, { id: "legacy-extra", topic: "Personal Emergency", message: "Do not adopt", contacts: [] }].filter(message => message.id !== id));
    await expect(finish(fixture)).rejects.toBeInstanceOf(BasicPlanCompletionMessageConflictError);
    expect(store.has(FLAG)).toBe(false);
  });

  it.each(["subject", "profile", "phone", "selector"])("rejects %s account/partition mismatch", async mismatch => {
    const fixture = await setup();
    if (mismatch === "subject") jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "foreign", subject: "auth0|foreign" });
    if (mismatch === "profile") jest.mocked(getCurrentUser).mockResolvedValue({ phone: PHONE, userId: "auth0|foreign", isAuthenticated: true });
    if (mismatch === "phone") jest.mocked(getCurrentUser).mockResolvedValue({ phone: "+12025550200", userId: ACCOUNT, isAuthenticated: true });
    if (mismatch === "selector") store.set("user_phone_number", "+12025550200");
    const before = new Map(store);
    await expect(finish(fixture)).rejects.toThrow();
    expect(store).toEqual(before);
  });

  it.each(["stale-revision", "foreign-owner", "unowned", "discarded", "source-revision"])("rejects %s without taking completion ownership", async failure => {
    const fixture = await setup();
    if (failure === "stale-revision") fixture.revision -= 1;
    if (failure === "foreign-owner") await writeBasicPlanRecord({ ...fixture.record, ownerAccountId: "auth0|foreign" });
    if (failure === "unowned") { const record = copy(fixture.record); delete record.ownerAccountId; await writeBasicPlanRecord(record); }
    if (failure === "discarded") await discardOwnedBasicPlanDraft(fixture.access, fixture.draft.sessionId, fixture.revision);
    if (failure === "source-revision") fixture.draft.sourceRevision += 1;
    const before = new Map(store);
    await expect(finish(fixture)).rejects.toThrow();
    expect(store).toEqual(before);
  });

  it.each(["intent", "flag-before", "flag-after", "flag-verification", "final-before", "final-after"])("recovers %s uncertainty without a false completed read or duplicate canonical message", async failure => {
    const fixture = await setup();
    const generation = JSON.parse(store.get(BASIC_PLAN_RECORD_POINTER_KEY)!).generation;
    let rejected = false;
    let projected = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === FLAG) projected = true;
      const reject = !rejected && ((failure === "intent" && key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === generation + 1) ||
        ((failure === "flag-before" || failure === "flag-after") && key === FLAG) ||
        ((failure === "final-before" || failure === "final-after") && key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === generation + 2));
      if (reject) {
        rejected = true;
        if (failure.endsWith("after")) await writeNative(key, value);
        throw new Error("Synthetic uncertain native write");
      }
      await writeNative(key, value);
    });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (!rejected && failure === "flag-verification" && key === FLAG && projected) { rejected = true; throw new Error("Synthetic read rejection"); }
      return readNative(key);
    });
    await expect(finish(fixture)).rejects.toThrow();
    const resumed = await current(fixture.access);
    if (failure === "intent") expect(resumed.completion).toBeUndefined();
    else expect(resumed.completion!.state).toBe(failure === "final-after" ? "complete" : "pending-projection");
    if (failure !== "final-after") expect(await verifyOwnedBasicPlanCompletion(fixture.access, resumed.revision)).toBe(false);
    const saved = await finish(fixture);
    expect(saved.completion!.state).toBe("complete");
    expect(saved.completion!.legacyAlreadyCompleted).toBe(false);
    expect((await loadEmergencyPlanData()).messages).toHaveLength(1);
    expect(await verifyOwnedBasicPlanCompletion(fixture.access, saved.revision)).toBe(true);
  });

  it("a silent native flag failure is not reported as completion", async () => {
    const fixture = await setup();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { if (key !== FLAG) await writeNative(key, value); });
    await expect(finish(fixture)).rejects.toThrow("could not be verified");
    expect((await current(fixture.access)).completion!.state).toBe("pending-projection");
    expect(store.has(FLAG)).toBe(false);
  });

  it("reads a prepared marker without retrying and permits explicit retry after restart", async () => {
    const fixture = await setup();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { if (key === FLAG) throw new Error("Fail projection"); await writeNative(key, value); });
    await expect(finish(fixture)).rejects.toThrow();
    invalidateBasicPlanAccess();
    const access = createBasicPlanAccess(ACCOUNT);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative).mockClear();
    const resumed = await current(access);
    expect(await verifyOwnedBasicPlanCompletion(access, resumed.revision)).toBe(false);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    const saved = await commitOwnedBasicPlanCompletion(access, resumed.draft!, resumed.revision, resumed.completion!.permissionReview);
    expect(saved.completion!.state).toBe("complete");
  });

  it("requires explicit canonical review after a legacy edit between prepare and retry", async () => {
    const fixture = await setup();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { if (key === FLAG) throw new Error("Fail projection"); await writeNative(key, value); });
    await expect(finish(fixture)).rejects.toThrow();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    await mutateEmergencyPlanData(messages => messages.map(message => ({ ...message, message: "Legacy exact edit after interruption" })));
    await expect(finish(fixture)).rejects.toBeInstanceOf(BasicPlanCompletionMessageConflictError);
    const pending = await current(fixture.access);
    const reviewed = await reloadOwnedPersonalMessage(fixture.access, pending.revision);
    expect(reviewed.completion!.state).toBe("invalidated");
    expect(reviewed.draft!.messageDrafts.personal!.customText).toBe("Legacy exact edit after interruption");
    reviewed.draft!.currentStep = "heads-up";
    const saved = await saveOwnedBasicPlanDraft(fixture.access, reviewed.draft!, reviewed.revision);
    const complete = await commitOwnedBasicPlanCompletion(fixture.access, saved.draft!, saved.revision, getBasicPlanPermissionReview(saved.draft!));
    expect(complete.completion!.state).toBe("complete");
  });

  it("offers explicit abandonment of a pending review without clearing existing readiness", async () => {
    const fixture = await setup();
    const generation = JSON.parse(store.get(BASIC_PLAN_RECORD_POINTER_KEY)!).generation;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === generation + 2) throw new Error("Fail final commit");
      await writeNative(key, value);
    });
    await expect(finish(fixture)).rejects.toThrow();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    const pending = await current(fixture.access);
    const abandoned = await clearOwnedPendingBasicPlanCompletion(fixture.access, pending.revision);
    expect(abandoned.completion!.state).toBe("invalidated");
    expect(store.get(FLAG)).toBe("true");
    await expect(clearOwnedPendingBasicPlanCompletion(fixture.access, abandoned.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
  });

  it("serializes completion verification/projection against concurrent legacy editing", async () => {
    const fixture = await setup();
    const entered = deferred();
    const release = deferred();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === FLAG) { entered.resolve(); await release.promise; }
      await writeNative(key, value);
    });
    const finishing = finish(fixture);
    await entered.promise;
    let edited = false;
    const editing = mutateEmergencyPlanData(messages => { edited = true; return messages.map(message => ({ ...message, message: "After Finish" })); });
    await Promise.resolve();
    expect(edited).toBe(false);
    release.resolve();
    const saved = await finishing;
    expect(saved.completion!.state).toBe("complete");
    await editing;
    expect(await verifyOwnedBasicPlanCompletion(fixture.access, saved.revision)).toBe(false);
    expect(store.get(FLAG)).toBe("true");
  });

  it("never projects readiness after auth revocation during an encrypted marker write", async () => {
    const fixture = await setup();
    const generation = JSON.parse(store.get(BASIC_PLAN_RECORD_POINTER_KEY)!).generation;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      await writeNative(key, value);
      if (key === BASIC_PLAN_RECORD_POINTER_KEY && JSON.parse(value).generation === generation + 1) invalidateBasicPlanAccess();
    });
    await expect(finish(fixture)).rejects.toThrow();
    expect(store.has(FLAG)).toBe(false);
  });

  it("a wipe requested during native projection invalidates finalization and removes all markers", async () => {
    const fixture = await setup();
    const entered = deferred();
    const release = deferred();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === FLAG) { entered.resolve(); await release.promise; }
      await writeNative(key, value);
    });
    const finishing = finish(fixture);
    const rejected = expect(finishing).rejects.toThrow();
    await entered.promise;
    const wiping = wipeSensitiveData();
    release.resolve();
    await rejected;
    await wiping;
    expect(store.has(FLAG)).toBe(false);
    expect(store.has(BASIC_PLAN_RECORD_POINTER_KEY)).toBe(false);
  });

  it("reserves revision capacity before a marker or old flag can commit", async () => {
    const fixture = await setup();
    await writeBasicPlanRecord({ ...fixture.record, revision: Number.MAX_SAFE_INTEGER - 1 });
    const before = new Map(store);
    await expect(commitOwnedBasicPlanCompletion(fixture.access, fixture.draft, Number.MAX_SAFE_INTEGER - 1, fixture.review)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(store).toEqual(before);
  });

  it("duplicate Finish retries are idempotent; explicit later Finish reopens a reviewed confirmation", async () => {
    const fixture = await setup();
    const [one, two] = await Promise.all([finish(fixture), finish(fixture)]);
    expect(one).toEqual(two);
    let saved = await acknowledgeOwnedBasicPlanCompletion(fixture.access, two.revision);
    expect(saved.completion!.acknowledged).toBe(true);
    saved = await commitOwnedBasicPlanCompletion(fixture.access, saved.draft!, saved.revision, saved.completion!.permissionReview);
    expect(saved.completion!.acknowledged).toBe(false);
    expect((await loadEmergencyPlanData()).messages).toHaveLength(1);
  });
});

describe("P7 acknowledgement, reentry and review invalidation", () => {
  it.each(["lawyer", "declined", "accepted"])("restores Heads Up in the acknowledgement commit after a %s cursor-only revisit", async branch => {
    const fixture = branch === "accepted" ? await setupAcceptedSupport() : await setup(branch === "lawyer");
    let saved = await finish(fixture);
    saved.draft!.currentStep = "owner";
    saved = await saveOwnedBasicPlanDraft(fixture.access, saved.draft!, saved.revision);
    expect(saved.completion!.state).toBe("complete");
    expect(await verifyOwnedBasicPlanCompletion(fixture.access, saved.revision)).toBe(true);
    const acknowledged = await acknowledgeOwnedBasicPlanCompletion(fixture.access, saved.revision);
    expect(acknowledged.draft!.currentStep).toBe("heads-up");
    expect(acknowledged.completion!.acknowledged).toBe(true);
  });
  it("persists acknowledgement separately and rejects stale callbacks", async () => {
    const fixture = await setup();
    const saved = await finish(fixture);
    const acknowledged = await acknowledgeOwnedBasicPlanCompletion(fixture.access, saved.revision);
    expect(acknowledged.revision).toBe(saved.revision + 1);
    expect(acknowledged.completion!.acknowledged).toBe(true);
    await expect(acknowledgeOwnedBasicPlanCompletion(fixture.access, saved.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(await acknowledgeOwnedBasicPlanCompletion(fixture.access, acknowledged.revision)).toEqual(acknowledged);
  });
  it("an acknowledgement write failure leaves the durable modal pending", async () => {
    const fixture = await setup();
    const saved = await finish(fixture);
    jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error("Synthetic storage rejection"));
    await expect(acknowledgeOwnedBasicPlanCompletion(fixture.access, saved.revision)).rejects.toThrow();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    expect((await current(fixture.access)).completion!.acknowledged).toBe(false);
  });
  it.each(["legacy-edit", "legacy-delete", "flag-deleted"])("suppresses resumed success and acknowledgement for %s", async change => {
    const fixture = await setup();
    const saved = await finish(fixture);
    if (change === "flag-deleted") store.delete(FLAG);
    else await mutateEmergencyPlanData(messages => change === "legacy-delete" ? [] : messages.map(message => ({ ...message, message: "Changed" })));
    expect(await verifyOwnedBasicPlanCompletion(fixture.access, saved.revision)).toBe(false);
    await expect(acknowledgeOwnedBasicPlanCompletion(fixture.access, saved.revision)).rejects.toThrow();
    expect((await current(fixture.access)).completion!.acknowledged).toBe(false);
  });
  it.each(["cursor", "source", "text", "recipient", "book-only"])("generic save preserves legacy sending while handling %s review", async edit => {
    const fixture = await setup();
    let saved = await finish(fixture);
    saved.draft!.currentStep = "owner";
    if (edit === "source") saved.draft!.values.owner.firstName = "Changed";
    if (edit === "text") saved.draft!.messageDrafts.personal!.customText = "Changed";
    if (edit === "recipient") saved.draft!.messageDrafts.personal!.recipients[0].name = "Changed";
    if (edit === "book-only") saved.draft!.values.contacts.push({ id: "unused", displayName: "Unused", firstName: "Unused", lastName: "", phoneNumber: "+12025550103", relationship: "" });
    saved = await saveOwnedBasicPlanDraft(fixture.access, saved.draft!, saved.revision);
    expect(saved.completion!.state).toBe(edit === "cursor" || edit === "book-only" ? "complete" : "invalidated");
    expect(store.get(FLAG)).toBe("true");
    expect((await loadEmergencyPlanData()).messages[0].message).toBe(fixture.draft.messageDrafts.personal!.customText);
  });
  it.each(["publication", "reload-personal", "reload-legal", "support", "discard"])("owned %s invalidates stale P7 review without disabling old delivery", async action => {
    const fixture = await setup(true);
    let saved = await finish(fixture);
    if (action === "publication") {
      saved.draft!.messageDrafts.personal!.customText = "New explicit publication";
      saved = await commitOwnedPersonalMessage(fixture.access, saved.draft!, saved.revision);
    }
    if (action === "reload-personal") saved = await reloadOwnedPersonalMessage(fixture.access, saved.revision);
    if (action === "reload-legal") saved = await reloadOwnedLegalMessage(fixture.access, saved.revision);
    if (action === "support") {
      saved.draft!.values.legal.hasLawyer = "unknown";
      saved = await commitOwnedLegalSupport(fixture.access, saved.draft!, saved.revision, "branch");
    }
    if (action === "discard") saved = await discardOwnedBasicPlanDraft(fixture.access, saved.draft!.sessionId, saved.revision);
    expect(saved.completion!.state).toBe("invalidated");
    expect(store.get(FLAG)).toBe("true");
  });
  it("cannot finish or acknowledge an unresolved publication intent", async () => {
    const fixture = await setup();
    const saved = copy(fixture.record);
    saved.draft!.messageDrafts.personal!.publication!.pending = { before: null, after: saved.draft!.messageDrafts.personal!.publication!.lastSavedSnapshot! };
    await writeBasicPlanRecord(saved);
    await expect(finish(fixture)).rejects.toBeInstanceOf(BasicPlanPublicationPendingError);
    expect(store.has(FLAG)).toBe(false);
  });
  it("encrypted completion data contains no plaintext draft, recipients or owner identity", async () => {
    const fixture = await setup();
    const saved = await finish(fixture);
    const pointer = JSON.parse(store.get(BASIC_PLAN_RECORD_POINTER_KEY)!);
    const manifest = JSON.parse(store.get(basicPlanRecordManifestKey(pointer.slot))!);
    // Read the actual selected encrypted slot, rather than testing a mocked serializer.
    const ciphertext = Array.from({ length: manifest.chunkCount }, (_, index) => store.get(basicPlanRecordChunkKey(pointer.slot, index))).join("");
    expect(ciphertext).not.toContain(ACCOUNT);
    expect(ciphertext).not.toContain("Exact published personal");
    expect(JSON.parse(await decryptData(ciphertext)).value).toEqual(saved);
  });
});
