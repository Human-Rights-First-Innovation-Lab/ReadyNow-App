import type {
  BasicPlanContact,
  BasicPlanDraft,
  BasicPlanMessageDraft,
  BasicPlanRecipientSnapshot,
} from "../../types/basic-plan";
import templates from "../../app/translations/personal-message-template.json";
import { getBasicPlanMessageText } from "./basic-plan-draft";
import { getBasicPlanSourceErrors } from "./basic-plan-source";

export interface PersonalMessageSegment {
  text: string;
  /** A value explicitly entered in an active, answered source step. */
  source?: boolean;
}

export interface GeneratedPersonalMessage {
  text: string;
  segments: PersonalMessageSegment[];
}

export interface PersonalContactFields {
  firstName: string;
  lastName: string;
  phoneNumber: string;
  relationship: string;
}

export type PersonalContactErrorKey = "personalContactRequired" | "personalContactInvalidPhone";
export type PersonalContactErrors = Partial<Record<keyof PersonalContactFields, PersonalContactErrorKey>>;
export interface PersonalMessageErrors {
  text?: "personalMessageRequired";
  recipients?: "personalRecipientsRequired" | "personalRecipientsInvalid" | "personalRecipientsDuplicate";
}

/** Error messages never contain message text, profile details or phone numbers. */
export class PersonalMessageValidationError extends Error {
  readonly code = "invalid-personal-message";

  constructor(readonly errors: PersonalContactErrors | PersonalMessageErrors = {}) {
    super("Please check the Personal Message information.");
    this.name = "PersonalMessageValidationError";
  }
}

/**
 * The new contact form has the same US-only scope as the existing application.
 * Validate the whole input before normalization: extensions, letters, foreign
 * prefixes and extra digits must never become a different recipient silently.
 */
export function normalizeUSContactPhone(raw: string): string | null {
  const trimmed = raw.trim();
  const national = trimmed.startsWith("+1") ? trimmed.slice(2) : trimmed;
  if (!/^[\d\s().-]+$/.test(national)) return null;
  const digits = national.replace(/\D/g, "");
  return digits.length === 10 ? `+1${digits}` : null;
}

export function validatePersonalContact(fields: PersonalContactFields): PersonalContactErrors {
  const errors: PersonalContactErrors = {};
  if (!fields.firstName.trim()) errors.firstName = "personalContactRequired";
  if (!fields.phoneNumber.trim()) errors.phoneNumber = "personalContactRequired";
  else if (!normalizeUSContactPhone(fields.phoneNumber)) errors.phoneNumber = "personalContactInvalidPhone";
  return errors;
}

/** Caller supplies the stable identity; adding a contact does not assign it. */
export function createPersonalContact(id: string, fields: PersonalContactFields): BasicPlanContact {
  const errors = validatePersonalContact(fields);
  if (!id.trim() || Object.keys(errors).length > 0) throw new PersonalMessageValidationError(errors);
  const firstName = fields.firstName.trim();
  const lastName = fields.lastName.trim();
  return {
    id,
    displayName: [firstName, lastName].filter(Boolean).join(" "),
    firstName,
    lastName,
    phoneNumber: normalizeUSContactPhone(fields.phoneNumber)!,
    relationship: fields.relationship.trim(),
  };
}

/**
 * A same-number contact needs an explicit reuse/edit choice in the controller.
 * This lookup never merges distinct identities, names, or relationship values.
 */
export function findDuplicatePersonalContact(
  contacts: readonly BasicPlanContact[],
  phoneNumber: string,
  excludingId?: string,
): BasicPlanContact | undefined {
  const normalized = normalizeUSContactPhone(phoneNumber);
  if (!normalized) return undefined;
  return contacts.find((contact) => contact.id !== excludingId && normalizeUSContactPhone(contact.phoneNumber) === normalized);
}

/** A detached reviewed snapshot; later contact edits cannot change recipients. */
export function contactToRecipient(contact: BasicPlanContact): BasicPlanRecipientSnapshot {
  const name = contact.displayName.trim() || [contact.firstName.trim(), contact.lastName.trim()].filter(Boolean).join(" ");
  const phoneNumber = normalizeUSContactPhone(contact.phoneNumber);
  if (!contact.id.trim() || !name || !phoneNumber) {
    throw new PersonalMessageValidationError({ recipients: "personalRecipientsInvalid" });
  }
  return { contactId: contact.id, name, phoneNumber, relationship: contact.relationship };
}

/** Readiness applies to the explicit snapshots, never the entire address book. */
export function validatePersonalMessage(message: BasicPlanMessageDraft | null): PersonalMessageErrors {
  const errors: PersonalMessageErrors = {};
  if (!message || !getBasicPlanMessageText(message).trim()) errors.text = "personalMessageRequired";
  if (!message || message.recipients.length === 0) {
    errors.recipients = "personalRecipientsRequired";
    return errors;
  }
  const ids = new Set<string>();
  const phones = new Set<string>();
  for (const recipient of message.recipients) {
    const phone = normalizeUSContactPhone(recipient.phoneNumber);
    if (!recipient.contactId.trim() || !recipient.name.trim() || !phone) {
      errors.recipients = "personalRecipientsInvalid";
      return errors;
    }
    if (ids.has(recipient.contactId) || phones.has(phone)) {
      errors.recipients = "personalRecipientsDuplicate";
      return errors;
    }
    ids.add(recipient.contactId);
    phones.add(phone);
  }
  return errors;
}

type TemplateLanguage = keyof typeof templates;
type TemplateKey = keyof typeof templates.en;

const languageTemplate = (language: string): (typeof templates)[TemplateLanguage] =>
  Object.prototype.hasOwnProperty.call(templates, language)
    ? templates[language as TemplateLanguage]
    : templates.en;

/**
 * Generate only reviewed source values. Skipped, unanswered, No and malformed
 * retained details are deliberately absent, even if those strings remain saved.
 * This function never changes any draft, custom prose, recipients or readiness.
 */
export function generatePersonalMessage(draft: BasicPlanDraft, language: string): GeneratedPersonalMessage {
  if (draft.stepStatus.owner !== "answered" || Object.keys(getBasicPlanSourceErrors("owner", draft.values)).length > 0) {
    throw new PersonalMessageValidationError();
  }
  const copy = languageTemplate(language);
  const segments: PersonalMessageSegment[] = [];
  const append = (key: TemplateKey, values: Record<string, string> = {}) => {
    const parts = copy[key].split(/(\{[a-zA-Z]+\})/);
    if (segments.length) segments.push({ text: "\n\n" });
    for (const part of parts) {
      const match = /^\{([a-zA-Z]+)\}$/.exec(part);
      if (match) segments.push({ text: values[match[1]] ?? "", source: true });
      else if (part) segments.push({ text: part });
    }
  };
  const answered = (step: "a-number" | "documents" | "medications" | "doctor" | "medical-needs"): boolean =>
    draft.stepStatus[step] === "answered" && Object.keys(getBasicPlanSourceErrors(step, draft.values)).length === 0;
  const { owner, medical } = draft.values;
  const name = [owner.firstName, owner.middleName, owner.lastName].map((part) => part.trim()).filter(Boolean).join(" ");
  append("introduction", { name });
  if (answered("a-number") && owner.hasANumber === "yes") append("aNumber", { number: owner.aNumber });
  if (answered("documents")) append("documents", { documents: owner.documents });
  if (answered("medications") && medical.takesMedications === "yes") append("medications", { medications: medical.medications });
  if (answered("doctor") && medical.hasDoctor === "yes") {
    append("doctor", {
      doctor: [medical.doctor.firstName.trim(), medical.doctor.lastName.trim()].join(" "),
      phone: medical.doctor.phoneNumber,
    });
  }
  if (answered("medical-needs")) append("medicalNeeds", { needs: medical.otherNeeds });
  return { text: segments.map((segment) => segment.text).join(""), segments };
}

/** Existing text (including deliberate empty custom prose) is authoritative. */
export function initializePersonalMessage(draft: BasicPlanDraft, language: string): BasicPlanMessageDraft {
  return draft.messageDrafts.personal ?? {
    generatedText: generatePersonalMessage(draft, language).text,
    customText: null,
    recipients: [],
  };
}

/** Explicit regeneration refreshes the baseline and preserves all custom edits. */
export function regeneratePersonalMessage(draft: BasicPlanDraft, language: string): BasicPlanMessageDraft {
  return {
    ...initializePersonalMessage(draft, language),
    generatedText: generatePersonalMessage(draft, language).text,
  };
}
