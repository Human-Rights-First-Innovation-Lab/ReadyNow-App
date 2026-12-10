import type {
  BasicPlanDraft,
  BasicPlanMessageDraft,
  BasicPlanRecipientSnapshot,
  BasicPlanStep,
  BasicPlanValues,
} from "../../types/basic-plan";
import templates from "../../app/translations/legal-message-template.json";
import { getBasicPlanMessageText } from "./basic-plan-draft";
import { getBasicPlanSourceErrors, getBasicPlanSourceResumeStep } from "./basic-plan-source";
import { normalizeUSContactPhone, type GeneratedPersonalMessage, type PersonalMessageSegment } from "./personal-message";

export const BASIC_PLAN_LEGAL_FORM_STEPS = ["legal-choice", "lawyer-details", "share-contact"] as const;
export type BasicPlanLegalFormStep = (typeof BASIC_PLAN_LEGAL_FORM_STEPS)[number];
export type BasicPlanLegalValues = Pick<BasicPlanValues, "legal">;
export type BasicPlanLegalField = "hasLawyer" | "lawyerFirstName" | "lawyerLastName" | "lawyerPhoneNumber" | "sharedContact";
export type BasicPlanLegalErrorKey = "legalRequired" | "legalInvalidPhone" | "legalSharedContactInvalid";
export type BasicPlanLegalErrors = Partial<Record<BasicPlanLegalField, BasicPlanLegalErrorKey>>;
export type BasicPlanLegalSaveIntent = "continue" | "back" | "leave";
export interface LegalMessageErrors {
  lawyer?: "legalLawyerRequired" | "legalLawyerInvalid";
  text?: "legalMessageRequired";
  recipients?: "legalLawyerRecipientRequired" | "legalLawyerRecipientChanged" | "legalLawyerRecipientInvalid";
}

/** Only safe translation keys are attached to validation failures. */
export class LegalMessageValidationError extends Error {
  readonly code = "invalid-legal-message";

  constructor(readonly errors: BasicPlanLegalErrors | LegalMessageErrors = {}) {
    super("Please check the Legal Message information.");
    this.name = "LegalMessageValidationError";
  }
}

export function isBasicPlanLegalFormStep(value: unknown): value is BasicPlanLegalFormStep {
  return typeof value === "string" && (BASIC_PLAN_LEGAL_FORM_STEPS as readonly string[]).includes(value);
}

const validSnapshot = (recipient: BasicPlanRecipientSnapshot): boolean =>
  Boolean(recipient.contactId.trim() && recipient.name.trim() && normalizeUSContactPhone(recipient.phoneNumber));

/** No/Unknown never validates retained lawyer details or optional sharing. */
export function getBasicPlanLegalErrors(step: BasicPlanLegalFormStep, values: BasicPlanLegalValues): BasicPlanLegalErrors {
  const errors: BasicPlanLegalErrors = {};
  const { legal } = values;
  if (step === "share-contact") {
    if (legal.sharedContact !== null && !validSnapshot(legal.sharedContact)) errors.sharedContact = "legalSharedContactInvalid";
    return errors;
  }
  if (legal.hasLawyer === "unanswered") errors.hasLawyer = "legalRequired";
  if (legal.hasLawyer === "yes") {
    if (!legal.lawyer.firstName.trim()) errors.lawyerFirstName = "legalRequired";
    if (!legal.lawyer.lastName.trim()) errors.lawyerLastName = "legalRequired";
    if (!legal.lawyer.phoneNumber.trim()) errors.lawyerPhoneNumber = "legalRequired";
    else if (!normalizeUSContactPhone(legal.lawyer.phoneNumber)) errors.lawyerPhoneNumber = "legalInvalidPhone";
  }
  return errors;
}

/** Copy JSON-shaped additive metadata, without sharing mutable source snapshots. */
function cloneSnapshot<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => cloneSnapshot(item)) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, cloneSnapshot(nested)])) as T;
  }
  return value;
}

/**
 * Choice and lawyer-details are aliases for the same conditional Figma form.
 * Source saves never refresh a reviewed message, its recipient, or consent.
 */
export function prepareBasicPlanLegalSave(
  draft: BasicPlanDraft,
  step: BasicPlanLegalFormStep,
  values: BasicPlanLegalValues,
  intent: BasicPlanLegalSaveIntent,
): BasicPlanDraft {
  if (!isBasicPlanLegalFormStep(step)) throw new Error("Unknown Basic Plan legal step.");
  if (!["continue", "back", "leave"].includes(intent)) throw new Error("Unknown Basic Plan save action.");
  const next = cloneSnapshot(draft);
  if (step === "share-contact") next.values.legal.sharedContact = cloneSnapshot(values.legal.sharedContact);
  else {
    next.values.legal.hasLawyer = values.legal.hasLawyer;
    for (const field of ["firstName", "lastName", "phoneNumber", "practice"] as const) {
      next.values.legal.lawyer[field] = values.legal.lawyer[field];
    }
  }
  const errors = getBasicPlanLegalErrors(step, next.values);
  if (step === "share-contact" && next.values.legal.hasLawyer !== "yes") errors.hasLawyer = "legalRequired";
  const valid = Object.keys(errors).length === 0;
  if (intent === "continue" && !valid) throw new LegalMessageValidationError(errors);

  if (step === "share-contact") {
    if (intent === "continue") next.stepStatus[step] = "answered";
    else if (next.stepStatus[step] === "answered" && !valid) next.stepStatus[step] = "unanswered";
  } else if (intent === "continue") {
    next.stepStatus["legal-choice"] = "answered";
    if (next.values.legal.hasLawyer === "yes") next.stepStatus["lawyer-details"] = "answered";
  } else {
    if (next.values.legal.hasLawyer === "unanswered") next.stepStatus["legal-choice"] = "unanswered";
    if (next.values.legal.hasLawyer === "yes" && !valid) next.stepStatus["lawyer-details"] = "unanswered";
  }
  next.currentStep = intent === "continue"
    ? step === "share-contact" ? "legal-message" : next.values.legal.hasLawyer === "yes" ? "share-contact" : "legal-offer"
    : intent === "back" ? step === "share-contact" ? "lawyer-details" : "personal-message" : step;
  return next;
}

/** Resume respects source prerequisites and validates only the active legal branch. */
export function getBasicPlanLegalResumeStep(draft: BasicPlanDraft, requestedStep?: unknown): BasicPlanStep {
  // An uncertain compatible commit must remain reachable even if a newer source
  // edit is malformed. Reads expose recovery only; they never retry publication.
  if (draft.currentStep === "legal-message" && draft.messageDrafts.legal?.publication?.pending) return "legal-message";
  if (draft.messageDrafts.personal?.publication?.pending) return "personal-message";
  if (draft.messageDrafts.legal?.publication?.pending) return "legal-message";
  const candidate = getBasicPlanSourceResumeStep(draft, requestedStep);
  if (["owner", "a-number", "documents", "medications", "doctor", "medical-needs", "personal-message"].includes(candidate)) return candidate;
  if (candidate === "legal-choice") return candidate;
  if (draft.stepStatus["legal-choice"] !== "answered" || draft.values.legal.hasLawyer === "unanswered") return "legal-choice";
  if (draft.values.legal.hasLawyer !== "yes") return candidate;
  if (candidate === "lawyer-details") return candidate;
  if (draft.stepStatus["lawyer-details"] !== "answered" || Object.keys(getBasicPlanLegalErrors("lawyer-details", draft.values)).length > 0) return "lawyer-details";
  if (candidate !== "share-contact" && draft.stepStatus["share-contact"] === "answered" &&
      Object.keys(getBasicPlanLegalErrors("share-contact", draft.values)).length > 0) return "share-contact";
  return candidate;
}

/** Current fixed lawyer destination. Shared contacts are content, never recipients. */
export function getLegalLawyerRecipient(draft: BasicPlanDraft): BasicPlanRecipientSnapshot {
  if (draft.values.legal.hasLawyer !== "yes" || Object.keys(getBasicPlanLegalErrors("lawyer-details", draft.values)).length > 0) {
    throw new LegalMessageValidationError({ lawyer: "legalLawyerInvalid" });
  }
  const { lawyer } = draft.values.legal;
  return {
    contactId: `basic-lawyer:${encodeURIComponent(draft.sessionId)}`,
    name: [lawyer.firstName.trim(), lawyer.lastName.trim()].join(" "),
    phoneNumber: normalizeUSContactPhone(lawyer.phoneNumber)!,
    relationship: "",
  };
}

/** A stale recipient needs explicit review even if the saved prose is unchanged. */
export function validateLegalMessage(draft: BasicPlanDraft): LegalMessageErrors {
  const errors: LegalMessageErrors = {};
  if (draft.values.legal.hasLawyer !== "yes" || draft.stepStatus["legal-choice"] !== "answered" || draft.stepStatus["lawyer-details"] !== "answered") {
    errors.lawyer = "legalLawyerRequired";
  } else if (Object.keys(getBasicPlanLegalErrors("lawyer-details", draft.values)).length > 0) errors.lawyer = "legalLawyerInvalid";
  const message = draft.messageDrafts.legal;
  if (!message || !getBasicPlanMessageText(message).trim()) errors.text = "legalMessageRequired";
  if (!message || message.recipients.length === 0) errors.recipients = "legalLawyerRecipientRequired";
  else if (message.recipients.length !== 1 || !validSnapshot(message.recipients[0])) errors.recipients = "legalLawyerRecipientInvalid";
  else if (!errors.lawyer) {
    const expected = getLegalLawyerRecipient(draft);
    const actual = message.recipients[0];
    if (actual.contactId !== expected.contactId || actual.name !== expected.name ||
      normalizeUSContactPhone(actual.phoneNumber) !== expected.phoneNumber || actual.relationship !== expected.relationship) {
      errors.recipients = "legalLawyerRecipientChanged";
    }
  }
  return errors;
}

type TemplateLanguage = keyof typeof templates;
type TemplateKey = keyof typeof templates.en;
const languageTemplate = (language: string): (typeof templates)[TemplateLanguage] =>
  Object.prototype.hasOwnProperty.call(templates, language) ? templates[language as TemplateLanguage] : templates.en;

/** Generate reviewed owner/source values only; no medical data or referral consent. */
export function generateLegalMessage(draft: BasicPlanDraft, language: string): GeneratedPersonalMessage {
  if (draft.stepStatus.owner !== "answered" || Object.keys(getBasicPlanSourceErrors("owner", draft.values)).length > 0 ||
      draft.stepStatus["legal-choice"] !== "answered" || draft.stepStatus["lawyer-details"] !== "answered") {
    throw new LegalMessageValidationError({ lawyer: "legalLawyerRequired" });
  }
  getLegalLawyerRecipient(draft);
  const copy = languageTemplate(language);
  const segments: PersonalMessageSegment[] = [];
  const append = (key: TemplateKey, values: Record<string, string> = {}) => {
    if (segments.length) segments.push({ text: "\n\n" });
    for (const part of copy[key].split(/(\{[a-zA-Z]+\})/)) {
      const match = /^\{([a-zA-Z]+)\}$/.exec(part);
      if (match) segments.push({ text: values[match[1]] ?? "", source: true });
      else if (part) segments.push({ text: part });
    }
  };
  const { owner, legal } = draft.values;
  append("introduction", { name: [owner.firstName, owner.middleName, owner.lastName].map((part) => part.trim()).filter(Boolean).join(" ") });
  if (draft.stepStatus["a-number"] === "answered" && owner.hasANumber === "yes" && Object.keys(getBasicPlanSourceErrors("a-number", draft.values)).length === 0) {
    append("aNumber", { number: owner.aNumber });
  }
  if (draft.stepStatus.documents === "answered" && Object.keys(getBasicPlanSourceErrors("documents", draft.values)).length === 0) {
    append("documents", { documents: owner.documents });
  }
  if (draft.stepStatus["share-contact"] === "answered" && legal.sharedContact && validSnapshot(legal.sharedContact)) {
    append("sharedContact", { contact: legal.sharedContact.name, phone: legal.sharedContact.phoneNumber });
  }
  return { text: segments.map((segment) => segment.text).join(""), segments };
}

/** Existing prose and reviewed recipient snapshots remain authoritative on reentry. */
export function initializeLegalMessage(draft: BasicPlanDraft, language: string): BasicPlanMessageDraft {
  return draft.messageDrafts.legal ?? {
    generatedText: generateLegalMessage(draft, language).text,
    customText: null,
    recipients: [getLegalLawyerRecipient(draft)],
  };
}

/** Explicit source refresh does not replace custom prose or the reviewed lawyer. */
export function regenerateLegalMessage(draft: BasicPlanDraft, language: string): BasicPlanMessageDraft {
  return { ...initializeLegalMessage(draft, language), generatedText: generateLegalMessage(draft, language).text };
}

/** Explicit recipient review changes only the destination, preserving exact prose. */
export function updateLegalLawyerRecipient(draft: BasicPlanDraft, language = "en"): BasicPlanMessageDraft {
  return { ...initializeLegalMessage(draft, language), recipients: [getLegalLawyerRecipient(draft)] };
}
