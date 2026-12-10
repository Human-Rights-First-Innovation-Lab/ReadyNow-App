import type {
  BasicPlanDraft,
  BasicPlanLocationAuthorization,
  BasicPlanStep,
  BasicPlanSupportPayload,
  BasicPlanValues,
} from "../../types/basic-plan";
import { getBasicPlanLegalResumeStep } from "./basic-plan-legal";
import { normalizeUSContactPhone } from "./personal-message";

export const BASIC_PLAN_SUPPORT_STEPS = ["legal-offer", "legal-intake"] as const;
export type BasicPlanSupportStep = (typeof BASIC_PLAN_SUPPORT_STEPS)[number];
export type BasicPlanSupportValues = Pick<BasicPlanValues, "owner" | "legal">;
export type BasicPlanSupportField =
  | "supportDecision" | "firstName" | "lastName" | "aNumber" | "countryOfBirth"
  | "dateOfBirth" | "email" | "emergencyContactName" | "emergencyContactPhone"
  | "locationPermission" | "locationAuthorization";
export type BasicPlanSupportErrorKey =
  | "supportRequired" | "supportInvalidDate" | "supportTooYoung" | "supportInvalidEmail"
  | "supportInvalidPhone" | "supportContactFullName" | "supportLocationConsent"
  | "supportLocationPermission" | "supportInactive";
export type BasicPlanSupportErrors = Partial<Record<BasicPlanSupportField, BasicPlanSupportErrorKey>>;
export type BasicPlanSupportSaveIntent = "continue" | "back" | "leave";

export class BasicPlanSupportValidationError extends Error {
  readonly code = "invalid-support-values";

  constructor(readonly errors: BasicPlanSupportErrors) {
    super("Please check the legal support information.");
    this.name = "BasicPlanSupportValidationError";
  }
}

export function isBasicPlanSupportStep(value: unknown): value is BasicPlanSupportStep {
  return typeof value === "string" && (BASIC_PLAN_SUPPORT_STEPS as readonly string[]).includes(value);
}

/** Calendar-only parsing avoids permissive Date rollover and timezone conversion. */
function dateParts(value: string): [number, number, number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lastDay = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= lastDay ? [year, month, day] : null;
}

/** Only exact real MM/DD/YYYY input is converted; partial/invalid work is retained. */
export function supportDateOfBirthFromInput(value: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return value;
  const iso = `${match[3]}-${match[1]}-${match[2]}`;
  return dateParts(iso) ? iso : value;
}

/** Formatting is display-only; it never invents a birthday or repairs bad input. */
export function supportDateOfBirthToInput(value: string): string {
  return dateParts(value) ? `${value.slice(5, 7)}/${value.slice(8, 10)}/${value.slice(0, 4)}` : value;
}

function dateError(value: string, today: Date): BasicPlanSupportErrorKey | null {
  if (!value.trim()) return "supportRequired";
  const parts = dateParts(value);
  if (!parts || !Number.isFinite(today.getTime())) return "supportInvalidDate";
  const [year, month, day] = parts;
  const todayNumber = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  const birthdayNumber = year * 10000 + month * 100 + day;
  if (birthdayNumber > todayNumber) return "supportInvalidDate";
  // Match the deployed >=5 policy, including its March-1 threshold on leap days.
  const threshold = new Date(today);
  threshold.setFullYear(today.getFullYear() - 5);
  const thresholdNumber = threshold.getFullYear() * 10000 + (threshold.getMonth() + 1) * 100 + threshold.getDate();
  return birthdayNumber > thresholdNumber ? "supportTooYoung" : null;
}

const isANumber = (value: string): boolean => /^\d{9}$/.test(value) && !["000000000", "123456789", "123123123"].includes(value);
const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const noLawyer = (values: BasicPlanSupportValues): boolean => ["no", "unknown"].includes(values.legal.hasLawyer);

/** Retain the production required payload until a reduced integration is approved. */
export function getBasicPlanSupportErrors(
  step: BasicPlanSupportStep,
  values: BasicPlanSupportValues,
  today = new Date(),
): BasicPlanSupportErrors {
  const errors: BasicPlanSupportErrors = {};
  if (!noLawyer(values)) errors.supportDecision = "supportInactive";
  const { legal, owner } = values;
  if (step === "legal-offer") {
    if (!["accepted", "declined"].includes(legal.supportDecision)) errors.supportDecision = "supportRequired";
    return errors;
  }
  if (legal.supportDecision !== "accepted") errors.supportDecision = "supportInactive";
  const { intake } = legal;
  if (!owner.firstName.trim()) errors.firstName = "supportRequired";
  if (!owner.lastName.trim()) errors.lastName = "supportRequired";
  if (!intake.countryOfBirth.trim()) errors.countryOfBirth = "supportRequired";
  const birthdayError = dateError(intake.dateOfBirth, today);
  if (birthdayError) errors.dateOfBirth = birthdayError;
  if (!intake.email.trim()) errors.email = "supportRequired";
  else if (!isEmail(intake.email)) errors.email = "supportInvalidEmail";
  const contact = intake.emergencyContact;
  if (!contact?.contactId.trim() || !contact.name.trim()) errors.emergencyContactName = "supportRequired";
  else if (contact.name.trim().split(/\s+/).length < 2) errors.emergencyContactName = "supportContactFullName";
  if (!contact?.phoneNumber.trim()) errors.emergencyContactPhone = "supportRequired";
  else if (!normalizeUSContactPhone(contact.phoneNumber)) errors.emergencyContactPhone = "supportInvalidPhone";
  if (intake.locationPermission !== "yes") errors.locationPermission = "supportLocationConsent";
  if (intake.locationAuthorization !== "granted") errors.locationAuthorization = "supportLocationPermission";
  return errors;
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(item => clone(item)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, clone(nested)])) as T;
  }
  return value;
}

/** Scope draft edits to the invoking form; no saved-message or eligibility writes. */
export function prepareBasicPlanSupportSave(
  draft: BasicPlanDraft,
  step: BasicPlanSupportStep,
  values: BasicPlanSupportValues,
  intent: BasicPlanSupportSaveIntent,
  today = new Date(),
): BasicPlanDraft {
  if (!isBasicPlanSupportStep(step)) throw new Error("Unknown Basic Plan support step.");
  if (!["continue", "back", "leave"].includes(intent)) throw new Error("Unknown Basic Plan save action.");
  const next = clone(draft);
  if (step === "legal-offer") next.values.legal.supportDecision = values.legal.supportDecision;
  else {
    for (const key of ["countryOfBirth", "dateOfBirth", "email"] as const) next.values.legal.intake[key] = values.legal.intake[key];
    next.values.legal.intake.locationPermission = values.legal.intake.locationPermission;
    if (Object.prototype.hasOwnProperty.call(values.legal.intake, "locationAuthorization")) next.values.legal.intake.locationAuthorization = values.legal.intake.locationAuthorization;
    else delete next.values.legal.intake.locationAuthorization;
    next.values.legal.intake.emergencyContact = clone(values.legal.intake.emergencyContact);
  }
  const errors = getBasicPlanSupportErrors(step, next.values, today);
  if (intent === "continue" && Object.keys(errors).length) throw new BasicPlanSupportValidationError(errors);
  const changed = step === "legal-offer"
    ? next.values.legal.supportDecision !== draft.values.legal.supportDecision
    : JSON.stringify(next.values.legal.intake) !== JSON.stringify(draft.values.legal.intake);
  if (intent === "continue") {
    next.stepStatus[step] = "answered";
    // Acceptance opens a fresh explicit review even when old intake is retained.
    if (step === "legal-offer" && next.values.legal.supportDecision === "accepted") next.stepStatus["legal-intake"] = "unanswered";
  } else if (changed || Object.keys(errors).length > 0) next.stepStatus[step] = "unanswered";
  next.currentStep = intent === "back" ? step === "legal-offer" ? "legal-choice" : "legal-offer"
    : intent === "leave" ? step
      : step === "legal-offer" && next.values.legal.supportDecision === "declined" ? "heads-up" : "legal-intake";
  return next;
}

/** Next Steps is acknowledged only after a durable answered intake was returned. */
export function acknowledgeBasicPlanSupport(draft: BasicPlanDraft, today = new Date()): BasicPlanDraft {
  getBasicPlanSupportPayload(draft, today);
  return { ...clone(draft), currentStep: "heads-up" };
}

/** Old permission snapshots never establish authorization, and pending saves win. */
export function getBasicPlanSupportResumeStep(draft: BasicPlanDraft, requestedStep?: unknown, today = new Date()): BasicPlanStep {
  const candidate = getBasicPlanLegalResumeStep(draft, requestedStep);
  if (draft.messageDrafts.personal?.publication?.pending || draft.messageDrafts.legal?.publication?.pending) return candidate;
  if (!noLawyer(draft.values) || !["legal-offer", "legal-intake", "heads-up"].includes(candidate)) return candidate;
  if (candidate === "legal-offer") return candidate;
  if (draft.stepStatus["legal-offer"] !== "answered" || draft.values.legal.supportDecision === "unanswered") return "legal-offer";
  if (draft.values.legal.supportDecision === "declined") return candidate;
  if (draft.stepStatus["legal-intake"] !== "answered" || Object.keys(getBasicPlanSupportErrors("legal-intake", draft.values, today)).length) return "legal-intake";
  // A forged heads-up query cannot acknowledge a pending Next Steps confirmation.
  if (draft.currentStep === "legal-intake") return "legal-intake";
  return candidate;
}

/** Full legacy intake projection; setup never requests coordinates or submits it. */
export function getBasicPlanSupportPayload(draft: BasicPlanDraft, today = new Date()): BasicPlanSupportPayload {
  const errors = getBasicPlanSupportErrors("legal-intake", draft.values, today);
  if (draft.stepStatus["a-number"] === "answered" && draft.values.owner.hasANumber === "yes" && !isANumber(draft.values.owner.aNumber)) errors.aNumber = "supportRequired";
  if (draft.stepStatus["legal-choice"] !== "answered" || draft.stepStatus["legal-offer"] !== "answered" || draft.stepStatus["legal-intake"] !== "answered" || Object.keys(errors).length) throw new BasicPlanSupportValidationError(errors);
  const { owner, legal } = draft.values;
  const contact = legal.intake.emergencyContact!;
  return {
    firstName: owner.firstName.trim(), middleName: owner.middleName.trim(), lastName: owner.lastName.trim(),
    aNumber: draft.stepStatus["a-number"] === "answered" && owner.hasANumber === "yes" ? owner.aNumber.trim() : "",
    countryOfBirth: legal.intake.countryOfBirth.trim(), dateOfBirth: legal.intake.dateOfBirth,
    hasImmigrationAttorney: legal.hasLawyer === "no" ? "No" : "Unknown", immigrationAttorneyNotes: "",
    emergencyContactName: contact.name.trim(), emergencyContactRelationship: contact.relationship.trim(),
    emergencyContactEmail: legal.intake.email.trim(), emergencyContactPhone: normalizeUSContactPhone(contact.phoneNumber)!.slice(2),
    canContactEmergencyContact: true, enableLocationSharing: true, canHRFContact: false,
  };
}

/** Independently validate a committed encrypted snapshot before referral eligibility. */
export function isBasicPlanSupportPayload(value: unknown, today = new Date()): value is BasicPlanSupportPayload {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  const strings = ["firstName", "middleName", "lastName", "aNumber", "countryOfBirth", "dateOfBirth", "immigrationAttorneyNotes", "emergencyContactName", "emergencyContactRelationship", "emergencyContactEmail", "emergencyContactPhone"];
  if (strings.some(key => typeof payload[key] !== "string") || !["No", "Unknown"].includes(payload.hasImmigrationAttorney as string) ||
      payload.canContactEmergencyContact !== true || payload.enableLocationSharing !== true || payload.canHRFContact !== false ||
      Object.prototype.hasOwnProperty.call(payload, "location")) return false;
  const intake = value as BasicPlanSupportPayload;
  return Boolean(intake.firstName.trim() && intake.lastName.trim() && intake.countryOfBirth.trim() &&
    !dateError(intake.dateOfBirth, today) && intake.emergencyContactName.trim().split(/\s+/).length >= 2 &&
    isEmail(intake.emergencyContactEmail) && normalizeUSContactPhone(intake.emergencyContactPhone) &&
    (!intake.aNumber || isANumber(intake.aNumber)));
}

export function getBasicPlanLocationAuthorization(values: BasicPlanSupportValues): BasicPlanLocationAuthorization {
  return values.legal.intake.locationAuthorization ?? "not-requested";
}
