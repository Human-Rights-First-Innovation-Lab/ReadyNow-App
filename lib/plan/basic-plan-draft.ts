import {
  BASIC_PLAN_SCHEMA_VERSION,
  BASIC_PLAN_STEPS,
  type BasicPlanAnswer,
  type BasicPlanDraft,
  type BasicPlanMessageDraft,
  type BasicPlanRecord,
  type BasicPlanStep,
  type BasicPlanStepStatus,
} from "../../types/basic-plan";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isRevision = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isIdentity = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const hasStrings = (value: unknown, keys: readonly string[]): boolean =>
  isObject(value) && keys.every((key) => typeof value[key] === "string");

const isAnswer = (value: unknown): value is BasicPlanAnswer =>
  value === "unanswered" || value === "yes" || value === "no";

export const isBasicPlanStep = (value: unknown): value is BasicPlanStep =>
  typeof value === "string" &&
  (BASIC_PLAN_STEPS as readonly string[]).includes(value);

const isStepStatus = (value: unknown): value is BasicPlanStepStatus =>
  value === "unanswered" || value === "answered" || value === "skipped";

const isRecipient = (value: unknown): boolean =>
  isObject(value) &&
  isIdentity(value.contactId) &&
  hasStrings(value, ["name", "phoneNumber", "relationship"]);

const isSavedMessage = (value: unknown, topic: string): boolean => isObject(value) &&
  isIdentity(value.id) && value.topic === topic &&
  typeof value.message === "string" && Array.isArray(value.contacts) &&
  value.contacts.every(contact => isObject(contact) && isIdentity(contact.id) &&
    hasStrings(contact, ["name", "phoneNumber"])) &&
  new Set(value.contacts.map(contact => contact.id)).size === value.contacts.length;

const isPublication = (value: unknown, topic: string): boolean => isObject(value) &&
  isIdentity(value.messageId) && typeof value.partitionPhone === "string" &&
  /^\+1[2-9]\d{9}$/.test(value.partitionPhone) &&
  (!Object.prototype.hasOwnProperty.call(value, "replacement") || isRevision(value.replacement)) &&
  (value.lastSavedSnapshot === null || (isSavedMessage(value.lastSavedSnapshot, topic) &&
    (value.lastSavedSnapshot as Record<string, unknown>).id === value.messageId)) &&
  (value.pending === null || (isObject(value.pending) &&
    (value.pending.before === null || (isSavedMessage(value.pending.before, topic) &&
      (value.pending.before as Record<string, unknown>).id === value.messageId)) &&
    isSavedMessage(value.pending.after, topic) &&
    (value.pending.after as Record<string, unknown>).id === value.messageId));

const isMessageDraft = (value: unknown, topic: string): boolean =>
  value === null ||
  (isObject(value) &&
    typeof value.generatedText === "string" &&
    (value.customText === null || typeof value.customText === "string") &&
    Array.isArray(value.recipients) &&
    value.recipients.every(isRecipient) &&
    (!Object.prototype.hasOwnProperty.call(value, "publication") || isPublication(value.publication, topic)));

const isValues = (value: unknown): boolean => {
  if (!isObject(value)) return false;
  const { owner, medical, contacts, legal } = value;
  if (
    !isObject(owner) ||
    !hasStrings(owner, ["firstName", "middleName", "lastName", "aNumber", "documents"]) ||
    !isAnswer(owner.hasANumber) ||
    !isObject(medical) ||
    !isAnswer(medical.takesMedications) ||
    !isAnswer(medical.hasDoctor) ||
    !hasStrings(medical, ["medications", "otherNeeds"]) ||
    !hasStrings(medical.doctor, ["firstName", "lastName", "phoneNumber"]) ||
    !Array.isArray(contacts) ||
    !contacts.every(
      (contact) =>
        isObject(contact) &&
        isIdentity(contact.id) &&
        hasStrings(contact, ["displayName", "firstName", "lastName", "phoneNumber", "relationship"])
    ) ||
    new Set(contacts.map((contact) => contact.id)).size !== contacts.length ||
    !isObject(legal) ||
    !(isAnswer(legal.hasLawyer) || legal.hasLawyer === "unknown") ||
    !hasStrings(legal.lawyer, ["firstName", "lastName", "phoneNumber", "practice"]) ||
    !(legal.sharedContact === null || isRecipient(legal.sharedContact)) ||
    !["unanswered", "accepted", "declined"].includes(legal.supportDecision as string) ||
    !isObject(legal.intake) ||
    !hasStrings(legal.intake, ["countryOfBirth", "dateOfBirth", "email"]) ||
    !(legal.intake.emergencyContact === null || isRecipient(legal.intake.emergencyContact)) ||
    !isAnswer(legal.intake.locationPermission) ||
    (Object.prototype.hasOwnProperty.call(legal.intake, "locationAuthorization") &&
      !["not-requested", "granted", "denied", "unavailable", "error"].includes(legal.intake.locationAuthorization as string))
  ) return false;
  return true;
};

/**
 * Validate known schema fields without stripping additive metadata. This checks
 * persisted shape, not business readiness: empty and skipped draft fields are
 * valid, and retained inactive values are intentionally allowed.
 */
export const isBasicPlanDraft = (value: unknown): value is BasicPlanDraft => {
  if (!isObject(value)) return false;
  const { stepStatus } = value;
  return (
    isIdentity(value.sessionId) &&
    isRevision(value.sourceRevision) &&
    isBasicPlanStep(value.currentStep) &&
    isValues(value.values) &&
    isObject(stepStatus) &&
    BASIC_PLAN_STEPS.every((step) => isStepStatus(stepStatus[step])) &&
    isObject(value.messageDrafts) &&
    isMessageDraft(value.messageDrafts.personal, "Personal Emergency") &&
    isMessageDraft(value.messageDrafts.legal, "Legal Support")
  );
};

/** Unknown versions fail closed, so a later schema cannot be overwritten. */
export const isBasicPlanRecord = (value: unknown): value is BasicPlanRecord =>
  isObject(value) &&
  value.schemaVersion === BASIC_PLAN_SCHEMA_VERSION &&
  isRevision(value.revision) &&
  (!Object.prototype.hasOwnProperty.call(value, "ownerAccountId") || isIdentity(value.ownerAccountId)) &&
  (!Object.prototype.hasOwnProperty.call(value, "legalSupportEligibility") || isLegalSupportEligibility(value.legalSupportEligibility)) &&
  (!Object.prototype.hasOwnProperty.call(value, "completion") || isBasicPlanCompletion(value.completion)) &&
  (value.draft === null ||
    (isBasicPlanDraft(value.draft) && value.draft.sourceRevision <= value.revision));

/** Shape only: canonical message verification is a separate owned repository read. */
const isBasicPlanCompletion = (value: unknown): boolean => {
  if (!isObject(value) || value.version !== 1 || !isIdentity(value.sessionId) ||
      typeof value.partitionPhone !== "string" || !/^\+1[2-9]\d{9}$/.test(value.partitionPhone) ||
      !["pending-projection", "complete", "invalidated"].includes(value.state as string) ||
      typeof value.acknowledged !== "boolean" || !Array.isArray(value.messages) ||
      (Object.prototype.hasOwnProperty.call(value, "legacyAlreadyCompleted") && typeof value.legacyAlreadyCompleted !== "boolean") ||
      !value.messages.every(message => isObject(message) &&
        ["Personal Emergency", "Legal Support"].includes(message.topic as string) && isSavedMessage(message, message.topic as string)) ||
      !isObject(value.permissionReview) || value.permissionReview.sessionId !== value.sessionId ||
      !Array.isArray(value.permissionReview.messages)) return false;
  return value.permissionReview.messages.every(message => isObject(message) && isIdentity(message.messageId) &&
    ["Personal Emergency", "Legal Support"].includes(message.topic as string) && Array.isArray(message.recipients) &&
    message.recipients.every(recipient => isObject(recipient) && isIdentity(recipient.id) && hasStrings(recipient, ["name", "phoneNumber"])));
};

/** Structural codec only; the eligibility reader separately verifies business rules. */
const isLegalSupportEligibility = (value: unknown): boolean => {
  if (!isObject(value) || value.version !== 1 || !isIdentity(value.sessionId)) return false;
  if (value.state === "disabled") return ["has-lawyer", "declined", "incomplete"].includes(value.reason as string);
  if (value.state !== "enabled" || !isObject(value.intake)) return false;
  const intake = value.intake;
  return hasStrings(intake, [
    "firstName", "middleName", "lastName", "aNumber", "countryOfBirth", "dateOfBirth",
    "immigrationAttorneyNotes", "emergencyContactName", "emergencyContactRelationship",
    "emergencyContactEmail", "emergencyContactPhone",
  ]) && ["No", "Unknown"].includes(intake.hasImmigrationAttorney as string) &&
    ["canContactEmergencyContact", "enableLocationSharing", "canHRFContact"].every(key => typeof intake[key] === "boolean") &&
    !Object.prototype.hasOwnProperty.call(intake, "location");
};

/** No old message is copied, rewritten, or made dependent on a new answer. */
export const createEmptyBasicPlanRecord = (): BasicPlanRecord => ({
  schemaVersion: BASIC_PLAN_SCHEMA_VERSION,
  revision: 0,
  draft: null,
});

export const createEmptyBasicPlanDraft = (
  sessionId: string,
  sourceRevision = 0
): BasicPlanDraft => {
  if (!isIdentity(sessionId) || !isRevision(sourceRevision)) {
    throw new Error("A Basic Plan draft requires a session ID and a valid source revision.");
  }
  return {
    sessionId,
    sourceRevision,
    currentStep: "owner",
    values: {
      owner: {
        firstName: "", middleName: "", lastName: "",
        hasANumber: "unanswered", aNumber: "", documents: "",
      },
      medical: {
        takesMedications: "unanswered", medications: "", hasDoctor: "unanswered",
        doctor: { firstName: "", lastName: "", phoneNumber: "" }, otherNeeds: "",
      },
      contacts: [],
      legal: {
        hasLawyer: "unanswered",
        lawyer: { firstName: "", lastName: "", phoneNumber: "", practice: "" },
        sharedContact: null,
        supportDecision: "unanswered",
        intake: {
          countryOfBirth: "", dateOfBirth: "", email: "",
          emergencyContact: null, locationPermission: "unanswered",
          locationAuthorization: "not-requested",
        },
      },
    },
    stepStatus: Object.fromEntries(
      BASIC_PLAN_STEPS.map((step) => [step, "unanswered"])
    ) as Record<BasicPlanStep, BasicPlanStepStatus>,
    messageDrafts: { personal: null, legal: null },
  };
};

/** Moving/answering a step changes no values and never establishes readiness. */
export const updateBasicPlanStep = (
  draft: BasicPlanDraft,
  step: BasicPlanStep,
  status: BasicPlanStepStatus
): BasicPlanDraft => {
  if (!isBasicPlanStep(step) || !isStepStatus(status)) {
    throw new Error("Unknown Basic Plan step or status.");
  }
  return {
    ...draft,
    currentStep: step,
    stepStatus: { ...draft.stepStatus, [step]: status },
  };
};

/** Preserve custom prose verbatim, including an intentionally empty edit. */
export const getBasicPlanMessageText = (draft: BasicPlanMessageDraft): string =>
  draft.customText ?? draft.generatedText;
