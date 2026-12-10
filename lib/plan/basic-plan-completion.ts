import type {
  BasicPlanCompletion, BasicPlanDraft, BasicPlanLegalSupportEligibility,
  BasicPlanPermissionReview, BasicPlanSavedMessageSnapshot, BasicPlanStep,
} from "../../types/basic-plan";
import { getBasicPlanMessageText } from "./basic-plan-draft";
import { getBasicPlanLegalErrors, validateLegalMessage } from "./basic-plan-legal";
import { BASIC_PLAN_SOURCE_STEPS, getBasicPlanSourceErrors } from "./basic-plan-source";
import { getBasicPlanSupportPayload } from "./basic-plan-support";
import { validatePersonalMessage } from "./personal-message";

export type BasicPlanCompletionIssue = {
  step: BasicPlanStep;
  reason: "source" | "message" | "unpublished" | "pending" | "legal" | "support" | "permission";
};

export class BasicPlanCompletionValidationError extends Error {
  readonly code = "invalid-basic-completion";
  constructor(readonly errors: BasicPlanCompletionIssue[] = []) {
    super("Review the saved Basic Plan and texting permission before finishing.");
    this.name = "BasicPlanCompletionValidationError";
  }
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** Object key order never changes the reviewed JSON values. */
export const equalBasicPlanCompletionValue = (left: unknown, right: unknown): boolean => {
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, nested]) => [key, stable(nested)]))
      : value;
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
};

const keysFor = (draft: BasicPlanDraft): ("personal" | "legal")[] =>
  draft.values.legal.hasLawyer === "yes" ? ["personal", "legal"] : ["personal"];

/** Exact saved prose/recipients are authoritative, including deliberately custom text. */
export function getBasicPlanPublishedMessages(draft: BasicPlanDraft): BasicPlanSavedMessageSnapshot[] | null {
  const snapshots: BasicPlanSavedMessageSnapshot[] = [];
  for (const key of keysFor(draft)) {
    const message = draft.messageDrafts[key];
    const binding = message?.publication;
    const expectedTopic = key === "personal" ? "Personal Emergency" : "Legal Support";
    const expectedId = `basic-${key}:${encodeURIComponent(draft.sessionId)}${binding?.replacement ? `:replacement-${binding.replacement}` : ""}`;
    const saved = binding?.lastSavedSnapshot;
    if (!message || !binding || binding.pending || !saved || binding.messageId !== expectedId ||
        saved.id !== binding.messageId || saved.topic !== expectedTopic || saved.message !== getBasicPlanMessageText(message) ||
        !equalBasicPlanCompletionValue(saved.contacts.map(({ id, name, phoneNumber }) => ({ id, name, phoneNumber })),
          message.recipients.map(({ contactId, name, phoneNumber }) => ({ id: contactId, name, phoneNumber })))) return null;
    snapshots.push(clone(saved));
  }
  return snapshots;
}

/** The checkbox authorizes only the displayed published Basic recipient set. */
export function getBasicPlanPermissionReview(draft: BasicPlanDraft): BasicPlanPermissionReview | null {
  const messages = getBasicPlanPublishedMessages(draft);
  if (!messages) return null;
  return { sessionId: draft.sessionId, messages: messages.map(message => ({
    messageId: message.id,
    topic: message.topic as "Personal Emergency" | "Legal Support",
    recipients: message.contacts.map(({ id, name, phoneNumber }) => ({ id, name, phoneNumber }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  })) };
}

export function getBasicPlanPermissionRecipients(review: BasicPlanPermissionReview | null) {
  const seen = new Set<string>();
  return (review?.messages.flatMap(message => message.recipients) ?? []).filter(recipient => {
    const identity = JSON.stringify([recipient.name, recipient.phoneNumber]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  }).map(recipient => ({ ...recipient }));
}

/** Business readiness is independent of old users' established sending access. */
export function getBasicPlanCompletionErrors(
  draft: BasicPlanDraft, eligibility: BasicPlanLegalSupportEligibility | undefined,
  permissionReview: BasicPlanPermissionReview | null,
): BasicPlanCompletionIssue[] {
  const errors: BasicPlanCompletionIssue[] = [];
  for (const step of BASIC_PLAN_SOURCE_STEPS) {
    const status = draft.stepStatus[step];
    if (step === "owner" ? status !== "answered" : status !== "answered" && status !== "skipped") errors.push({ step, reason: "source" });
    else if (status === "answered" && Object.keys(getBasicPlanSourceErrors(step, draft.values)).length) errors.push({ step, reason: "source" });
  }
  if (Object.values(draft.messageDrafts).some(message => message?.publication?.pending)) errors.push({ step: "heads-up", reason: "pending" });
  if (draft.stepStatus["personal-message"] !== "answered" || Object.keys(validatePersonalMessage(draft.messageDrafts.personal)).length) {
    errors.push({ step: "personal-message", reason: "message" });
  }
  const legal = draft.values.legal;
  if (draft.stepStatus["legal-choice"] !== "answered" || legal.hasLawyer === "unanswered" ||
      Object.keys(getBasicPlanLegalErrors("legal-choice", draft.values)).length) errors.push({ step: "legal-choice", reason: "legal" });
  if (legal.hasLawyer === "yes") {
    if (draft.stepStatus["lawyer-details"] !== "answered") errors.push({ step: "lawyer-details", reason: "legal" });
    if (!["answered", "skipped"].includes(draft.stepStatus["share-contact"]) ||
        (draft.stepStatus["share-contact"] === "answered" && Object.keys(getBasicPlanLegalErrors("share-contact", draft.values)).length)) {
      errors.push({ step: "share-contact", reason: "legal" });
    }
    if (draft.stepStatus["legal-message"] !== "answered" || Object.keys(validateLegalMessage(draft)).length) errors.push({ step: "legal-message", reason: "message" });
  } else if (legal.hasLawyer === "no" || legal.hasLawyer === "unknown") {
    if (draft.stepStatus["legal-offer"] !== "answered" || !["accepted", "declined"].includes(legal.supportDecision)) errors.push({ step: "legal-offer", reason: "support" });
    if (legal.supportDecision === "accepted") {
      try {
        const intake = getBasicPlanSupportPayload(draft);
        if (eligibility?.state !== "enabled" || eligibility.sessionId !== draft.sessionId ||
            !equalBasicPlanCompletionValue(eligibility.intake, intake) || draft.currentStep !== "heads-up") throw new Error();
      } catch { errors.push({ step: "legal-intake", reason: "support" }); }
    }
  }
  if (!getBasicPlanPublishedMessages(draft)) errors.push({ step: "personal-message", reason: "unpublished" });
  const actualReview = getBasicPlanPermissionReview(draft);
  if (!permissionReview || !actualReview || !equalBasicPlanCompletionValue(actualReview, permissionReview)) errors.push({ step: "heads-up", reason: "permission" });
  return errors;
}

export function validateBasicPlanCompletion(
  draft: BasicPlanDraft, eligibility: BasicPlanLegalSupportEligibility | undefined,
  permissionReview: BasicPlanPermissionReview | null,
): void {
  const errors = getBasicPlanCompletionErrors(draft, eligibility, permissionReview);
  if (errors.length) throw new BasicPlanCompletionValidationError(errors);
}

/** Cursor moves preserve the milestone; active data changes require a fresh review. */
export const getBasicPlanCompletionReadiness = (draft: BasicPlanDraft, eligibility?: BasicPlanLegalSupportEligibility): unknown => ({
  sessionId: draft.sessionId, owner: draft.values.owner, medical: draft.values.medical, legal: draft.values.legal,
  steps: Object.fromEntries(Object.entries(draft.stepStatus).filter(([step]) => step !== "heads-up")),
  messages: draft.messageDrafts, eligibility,
});

export function invalidateBasicPlanCompletion(
  completion: BasicPlanCompletion | undefined, before: BasicPlanDraft, after: BasicPlanDraft,
  beforeEligibility?: BasicPlanLegalSupportEligibility, afterEligibility?: BasicPlanLegalSupportEligibility,
): BasicPlanCompletion | undefined {
  return completion && !equalBasicPlanCompletionValue(getBasicPlanCompletionReadiness(before, beforeEligibility), getBasicPlanCompletionReadiness(after, afterEligibility))
    ? { ...completion, state: "invalidated" } : completion;
}
