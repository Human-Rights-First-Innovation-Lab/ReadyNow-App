import type { BasicPlanDraft, BasicPlanLegalSupportEligibility, BasicPlanSavedMessageSnapshot } from "../../../types/basic-plan";
import { createEmptyBasicPlanDraft, isBasicPlanRecord } from "../basic-plan-draft";
import {
  getBasicPlanCompletionErrors, getBasicPlanPermissionRecipients, getBasicPlanPermissionReview,
  getBasicPlanPublishedMessages, invalidateBasicPlanCompletion, validateBasicPlanCompletion,
} from "../basic-plan-completion";
import { getLegalLawyerRecipient } from "../basic-plan-legal";
import { getBasicPlanSupportPayload } from "../basic-plan-support";

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const ready = (): BasicPlanDraft => {
  const draft = createEmptyBasicPlanDraft("synthetic-session");
  draft.currentStep = "heads-up";
  draft.values.owner.firstName = "Synthetic";
  draft.values.owner.lastName = "Owner";
  draft.stepStatus.owner = "answered";
  for (const step of ["a-number", "documents", "medications", "doctor", "medical-needs"] as const) draft.stepStatus[step] = "skipped";
  draft.values.legal.hasLawyer = "no";
  draft.values.legal.supportDecision = "declined";
  draft.stepStatus["legal-choice"] = "answered";
  draft.stepStatus["legal-offer"] = "answered";
  draft.stepStatus["personal-message"] = "answered";
  const snapshot: BasicPlanSavedMessageSnapshot = {
    id: "basic-personal:synthetic-session", topic: "Personal Emergency", message: "  Exact custom prose\n🧡 ",
    contacts: [{ id: "contact-a", name: "Contact Example", phoneNumber: "+12025550101", futureContact: { keep: true } }],
    futureMessage: { keep: true },
  };
  draft.messageDrafts.personal = {
    generatedText: "Old generated baseline", customText: snapshot.message,
    recipients: [{ contactId: "contact-a", name: "Contact Example", phoneNumber: "+12025550101", relationship: "Friend" }],
    publication: { messageId: snapshot.id, partitionPhone: "+12025550100", lastSavedSnapshot: snapshot, pending: null },
  };
  return draft;
};
const withLawyer = () => {
  const draft = ready();
  draft.values.legal.hasLawyer = "yes";
  draft.values.legal.lawyer = { firstName: "Lawyer", lastName: "Example", phoneNumber: "+12025550102", practice: "Practice" };
  draft.stepStatus["lawyer-details"] = "answered";
  draft.stepStatus["share-contact"] = "skipped";
  draft.stepStatus["legal-message"] = "answered";
  const recipient = getLegalLawyerRecipient(draft);
  const snapshot: BasicPlanSavedMessageSnapshot = {
    id: "basic-legal:synthetic-session", topic: "Legal Support", message: "Legal exact custom", contacts: [{ id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber }],
  };
  draft.messageDrafts.legal = {
    generatedText: "Lawyer template", customText: snapshot.message, recipients: [recipient],
    publication: { messageId: snapshot.id, partitionPhone: "+12025550100", lastSavedSnapshot: snapshot, pending: null },
  };
  return draft;
};
const enabledSupport = (draft: BasicPlanDraft): BasicPlanLegalSupportEligibility => {
  draft.values.legal.supportDecision = "accepted";
  draft.values.legal.intake = {
    countryOfBirth: "Synthetic country", dateOfBirth: "1990-03-01", email: "synthetic@example.invalid",
    emergencyContact: { contactId: "intake-only", name: "Intake Only", phoneNumber: "+12025550109", relationship: "Sibling" },
    locationPermission: "yes", locationAuthorization: "granted",
  };
  draft.stepStatus["legal-intake"] = "answered";
  return { version: 1, sessionId: draft.sessionId, state: "enabled", intake: getBasicPlanSupportPayload(draft) };
};
const marker = (draft = ready()) => ({
  version: 1 as const, sessionId: draft.sessionId, partitionPhone: "+12025550100", state: "complete" as const,
  permissionReview: getBasicPlanPermissionReview(draft)!, messages: getBasicPlanPublishedMessages(draft)!, acknowledged: false,
});

describe("Basic Plan completion readiness and reviewed permission", () => {
  it("allows addressed optional skips and exact published custom text without copying, auth or time policy", () => {
    const draft = ready();
    const before = copy(draft);
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toEqual([]);
    expect(() => validateBasicPlanCompletion(draft, undefined, getBasicPlanPermissionReview(draft))).not.toThrow();
    expect(draft).toEqual(before);
  });

  it.each(["owner", "a-number", "documents", "medications", "doctor", "medical-needs"] as const)("requires addressed %s", step => {
    const draft = ready();
    draft.stepStatus[step] = "unanswered";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toContainEqual({ step, reason: "source" });
  });

  it.each(["owner", "a-number", "documents", "medications", "doctor", "medical-needs"] as const)("revalidates answered %s", step => {
    const draft = ready();
    draft.stepStatus[step] = "answered";
    if (step === "owner") draft.values.owner.firstName = " ";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toContainEqual({ step, reason: "source" });
  });

  it("cannot skip owner and ignores retained optional invalid fields only when explicitly skipped", () => {
    const draft = ready();
    draft.values.owner.aNumber = "bad";
    draft.values.owner.hasANumber = "yes";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toEqual([]);
    draft.stepStatus.owner = "skipped";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toContainEqual({ step: "owner", reason: "source" });
  });

  it.each(["null", "text", "empty-custom", "recipients", "recipient-phone", "missing-binding", "missing-snapshot", "wrong-id", "wrong-topic", "draft-text", "draft-recipient", "pending"])("rejects %s personal publication", kind => {
    const draft = ready();
    const message = draft.messageDrafts.personal!;
    if (kind === "null") draft.messageDrafts.personal = null;
    if (kind === "text") { message.customText = " "; message.publication!.lastSavedSnapshot!.message = " "; }
    if (kind === "empty-custom") message.customText = "";
    if (kind === "recipients") message.recipients = [];
    if (kind === "recipient-phone") message.recipients[0].phoneNumber = "invalid";
    if (kind === "missing-binding") delete message.publication;
    if (kind === "missing-snapshot") message.publication!.lastSavedSnapshot = null;
    if (kind === "wrong-id") message.publication!.messageId = "legacy-personal";
    if (kind === "wrong-topic") message.publication!.lastSavedSnapshot!.topic = "Other";
    if (kind === "draft-text") message.customText = "Unpublished edit";
    if (kind === "draft-recipient") message.recipients[0].name = "Unpublished name";
    if (kind === "pending") message.publication!.pending = { before: null, after: message.publication!.lastSavedSnapshot! };
    expect(() => validateBasicPlanCompletion(draft, undefined, getBasicPlanPermissionReview(draft))).toThrow(expect.objectContaining({ code: "invalid-basic-completion" }));
  });

  it("captures only published Basic recipient identities, excluding address book, shared and intake-only contacts", () => {
    const draft = withLawyer();
    draft.values.contacts.push({ id: "book-only", displayName: "Book Only", firstName: "Book", lastName: "Only", phoneNumber: "+12025550108", relationship: "" });
    draft.values.legal.sharedContact = { contactId: "shared-only", name: "Shared Only", phoneNumber: "+12025550109", relationship: "" };
    draft.values.legal.intake.emergencyContact = draft.values.legal.sharedContact;
    const review = getBasicPlanPermissionReview(draft)!;
    expect(review.messages.map(message => message.topic)).toEqual(["Personal Emergency", "Legal Support"]);
    expect(getBasicPlanPermissionRecipients(review).map(recipient => recipient.name)).toEqual(["Contact Example", "Lawyer Example"]);
    review.messages[0].recipients[0].name = "Detached mutation";
    expect(draft.messageDrafts.personal!.recipients[0].name).toBe("Contact Example");
  });

  it.each(["none", "old-session", "missing-lawyer", "name", "phone", "id", "extra"])("requires explicit matching permission for %s", kind => {
    const draft = withLawyer();
    const review = getBasicPlanPermissionReview(draft)!;
    if (kind === "old-session") review.sessionId = "old-session";
    if (kind === "missing-lawyer") review.messages.pop();
    if (kind === "name") review.messages[0].recipients[0].name = "Other";
    if (kind === "phone") review.messages[0].recipients[0].phoneNumber = "+12025550103";
    if (kind === "id") review.messages[0].recipients[0].id = "Other";
    if (kind === "extra") review.messages[0].recipients.push({ id: "extra", name: "Extra", phoneNumber: "+12025550104" });
    expect(getBasicPlanCompletionErrors(draft, undefined, kind === "none" ? null : review)).toContainEqual({ step: "heads-up", reason: "permission" });
  });

  it("requires a current fixed lawyer and published legal message only on Yes", () => {
    const draft = withLawyer();
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toEqual([]);
    draft.values.legal.lawyer.phoneNumber = "+12025550103";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toContainEqual({ step: "legal-message", reason: "message" });
    draft.values.legal.hasLawyer = "unknown";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toEqual([]);
  });

  it.each(["legal-choice", "lawyer-details", "share-contact", "legal-message"] as const)("requires addressed has-lawyer %s", step => {
    const draft = withLawyer();
    draft.stepStatus[step] = "unanswered";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft)).some(issue => issue.step === step)).toBe(true);
  });

  it.each(["no", "unknown"] as const)("accepts explicit %s decline without intake or an inactive Legal Message", answer => {
    const draft = ready();
    draft.values.legal.hasLawyer = answer;
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toEqual([]);
    draft.values.legal.supportDecision = "unanswered";
    expect(getBasicPlanCompletionErrors(draft, undefined, getBasicPlanPermissionReview(draft))).toContainEqual({ step: "legal-offer", reason: "support" });
  });

  it.each(["valid", "absent", "disabled", "stale-session", "stale-payload", "unanswered", "unacknowledged", "permission"])("validates accepted support %s", state => {
    const draft = ready();
    let eligibility: BasicPlanLegalSupportEligibility | undefined = enabledSupport(draft);
    if (state === "absent") eligibility = undefined;
    if (state === "disabled") eligibility = { version: 1, sessionId: draft.sessionId, state: "disabled", reason: "incomplete" };
    if (state === "stale-session") eligibility!.sessionId = "other-session";
    if (state === "stale-payload" && eligibility?.state === "enabled") eligibility.intake.emergencyContactName = "Old Name";
    if (state === "unanswered") draft.stepStatus["legal-intake"] = "unanswered";
    if (state === "unacknowledged") draft.currentStep = "legal-intake";
    if (state === "permission") draft.values.legal.intake.locationAuthorization = "denied";
    const errors = getBasicPlanCompletionErrors(draft, eligibility, getBasicPlanPermissionReview(draft));
    expect(errors.some(error => error.step === "legal-intake")).toBe(state !== "valid");
  });

  it("ignores object key order in reviews and preserves exact snapshot metadata", () => {
    const draft = ready();
    const review = getBasicPlanPermissionReview(draft)!;
    review.messages[0].recipients[0] = { phoneNumber: "+12025550101", name: "Contact Example", id: "contact-a" };
    expect(getBasicPlanCompletionErrors(draft, undefined, review)).toEqual([]);
    expect(getBasicPlanPublishedMessages(draft)![0]).toHaveProperty("futureMessage", { keep: true });
  });

  it("accepts explicit replacement stable identities but rejects fabricated replacement IDs", () => {
    const draft = ready();
    const binding = draft.messageDrafts.personal!.publication!;
    binding.replacement = 2;
    binding.messageId += ":replacement-2";
    binding.lastSavedSnapshot!.id = binding.messageId;
    expect(getBasicPlanPermissionReview(draft)).not.toBeNull();
    binding.messageId += "-fabricated";
    expect(getBasicPlanPermissionReview(draft)).toBeNull();
  });
});

describe("P7 marker codec and invalidation", () => {
  it("adds no requirement to absent legacy completion metadata", () => {
    expect(isBasicPlanRecord({ schemaVersion: 1, revision: 0, draft: null })).toBe(true);
  });
  it.each(["pending-projection", "complete", "invalidated"] as const)("reads additive %s metadata without schema changes", state => {
    const draft = ready();
    expect(isBasicPlanRecord({ schemaVersion: 1, revision: 1, draft, completion: { ...marker(draft), state, futureMarker: true } })).toBe(true);
  });
  it.each(["version", "state", "session", "phone", "messages", "review", "acknowledged"])("rejects malformed %s marker", field => {
    const completion: Record<string, unknown> = marker();
    if (field === "version") completion.version = 2;
    if (field === "state") completion.state = "pretend-complete";
    if (field === "session") completion.sessionId = "";
    if (field === "phone") completion.partitionPhone = "foreign";
    if (field === "messages") completion.messages = [{ id: "unsafe" }];
    if (field === "review") completion.permissionReview = null;
    if (field === "acknowledged") completion.acknowledged = "true";
    expect(isBasicPlanRecord({ schemaVersion: 1, revision: 1, draft: ready(), completion })).toBe(false);
  });
  it("preserves completion across cursor, Heads Up status and unassigned address-book changes", () => {
    const before = ready();
    const after = copy(before);
    after.currentStep = "owner";
    after.stepStatus["heads-up"] = "answered";
    after.values.contacts.push({ id: "unused", displayName: "Unused", firstName: "Unused", lastName: "", phoneNumber: "+12025550104", relationship: "" });
    const completion = marker(before);
    expect(invalidateBasicPlanCompletion(completion, before, after)).toBe(completion);
  });
  it.each(["owner", "source-status", "medical", "branch", "intake", "text", "recipients", "publication", "eligibility"])("invalidates current review after %s without removing the legacy milestone", field => {
    const before = ready();
    const after = copy(before);
    if (field === "owner") after.values.owner.firstName = "Changed";
    if (field === "source-status") after.stepStatus.documents = "answered";
    if (field === "medical") after.values.medical.otherNeeds = "Changed";
    if (field === "branch") after.values.legal.hasLawyer = "yes";
    if (field === "intake") after.values.legal.intake.email = "changed@example.invalid";
    if (field === "text") after.messageDrafts.personal!.customText = "Changed";
    if (field === "recipients") after.messageDrafts.personal!.recipients[0].name = "Changed";
    if (field === "publication") after.messageDrafts.personal!.publication!.lastSavedSnapshot!.message = "Changed";
    const completion = marker(before);
    const invalid = invalidateBasicPlanCompletion(completion, before, after, undefined,
      field === "eligibility" ? { version: 1, sessionId: before.sessionId, state: "disabled", reason: "incomplete" } : undefined);
    expect(invalid).toEqual({ ...completion, state: "invalidated" });
    expect(completion.state).toBe("complete");
  });
});
