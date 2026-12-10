import type { BasicPlanDraft, BasicPlanStep, BasicPlanValues } from "../../types/basic-plan";
import { getBasicPlanResumeStep } from "./basic-plan-steps";

export const BASIC_PLAN_SOURCE_STEPS = [
  "owner", "a-number", "documents", "medications", "doctor", "medical-needs",
] as const;

export type BasicPlanSourceStep = (typeof BASIC_PLAN_SOURCE_STEPS)[number];
export type BasicPlanSourceValues = Pick<BasicPlanValues, "owner" | "medical">;
export type BasicPlanSourceField =
  | "firstName" | "lastName" | "hasANumber" | "aNumber" | "documents"
  | "takesMedications" | "medications" | "hasDoctor" | "doctorFirstName"
  | "doctorLastName" | "doctorPhoneNumber" | "otherNeeds";
export type BasicPlanSourceErrorKey =
  | "sourceRequired" | "sourceInvalidANumber" | "sourceInvalidPhone";
export type BasicPlanSourceErrors = Partial<Record<BasicPlanSourceField, BasicPlanSourceErrorKey>>;
export type BasicPlanSourceSaveIntent = "continue" | "skip" | "back" | "leave";

/** Errors contain translation keys only, never any of the user's entered values. */
export class BasicPlanSourceValidationError extends Error {
  readonly code = "invalid-source-values";

  constructor(readonly errors: BasicPlanSourceErrors) {
    super("Please check the Basic Plan information.");
    this.name = "BasicPlanSourceValidationError";
  }
}

export function isBasicPlanSourceStep(value: unknown): value is BasicPlanSourceStep {
  return typeof value === "string" && (BASIC_PLAN_SOURCE_STEPS as readonly string[]).includes(value);
}

// Keep the existing NILRA A-number policy without importing its network service.
const isValidANumber = (value: string): boolean =>
  /^\d{9}$/.test(value) && !["000000000", "123456789", "123123123"].includes(value);

/** US national digits and ordinary separators; retained +1 values are also valid. */
const isValidUSPhone = (value: string): boolean => {
  const trimmed = value.trim();
  const national = trimmed.startsWith("+1") ? trimmed.slice(2) : trimmed;
  return /^[\d\s().-]+$/.test(national) && national.replace(/\D/g, "").length === 10;
};

/** Validate only the active source step; No never validates retained Yes details. */
export function getBasicPlanSourceErrors(
  step: BasicPlanSourceStep,
  values: BasicPlanSourceValues,
): BasicPlanSourceErrors {
  const errors: BasicPlanSourceErrors = {};
  const { owner, medical } = values;
  switch (step) {
    case "owner":
      if (!owner.firstName.trim()) errors.firstName = "sourceRequired";
      if (!owner.lastName.trim()) errors.lastName = "sourceRequired";
      break;
    case "a-number":
      if (owner.hasANumber === "unanswered") errors.hasANumber = "sourceRequired";
      if (owner.hasANumber === "yes") {
        if (!owner.aNumber.trim()) errors.aNumber = "sourceRequired";
        else if (!isValidANumber(owner.aNumber)) errors.aNumber = "sourceInvalidANumber";
      }
      break;
    case "documents":
      if (!owner.documents.trim()) errors.documents = "sourceRequired";
      break;
    case "medications":
      if (medical.takesMedications === "unanswered") errors.takesMedications = "sourceRequired";
      if (medical.takesMedications === "yes" && !medical.medications.trim()) errors.medications = "sourceRequired";
      break;
    case "doctor":
      if (medical.hasDoctor === "unanswered") errors.hasDoctor = "sourceRequired";
      if (medical.hasDoctor === "yes") {
        if (!medical.doctor.firstName.trim()) errors.doctorFirstName = "sourceRequired";
        if (!medical.doctor.lastName.trim()) errors.doctorLastName = "sourceRequired";
        if (!medical.doctor.phoneNumber.trim()) errors.doctorPhoneNumber = "sourceRequired";
        else if (!isValidUSPhone(medical.doctor.phoneNumber)) errors.doctorPhoneNumber = "sourceInvalidPhone";
      }
      break;
    case "medical-needs":
      if (!medical.otherNeeds.trim()) errors.otherNeeds = "sourceRequired";
      break;
  }
  return errors;
}

/**
 * Persisted shape validation does not prove answered source fields are usable.
 * Repair the resume target before trusting historical completion statuses while
 * leaving explicit optional skips and all stored values/statuses untouched.
 */
export function getBasicPlanSourceResumeStep(draft: BasicPlanDraft, requestedStep?: unknown): BasicPlanStep {
  const candidate = getBasicPlanResumeStep(draft, requestedStep);
  const candidateSourceIndex = BASIC_PLAN_SOURCE_STEPS.findIndex((step) => step === candidate);
  const lastSourceIndex = candidateSourceIndex < 0 ? BASIC_PLAN_SOURCE_STEPS.length - 1 : candidateSourceIndex;
  for (let index = 0; index <= lastSourceIndex; index += 1) {
    const step = BASIC_PLAN_SOURCE_STEPS[index];
    if (step === "owner" && draft.stepStatus.owner === "skipped") return "owner";
    if (draft.stepStatus[step] === "answered" && Object.keys(getBasicPlanSourceErrors(step, draft.values)).length > 0) return step;
  }
  return candidate;
}

/** Detached JSON-shaped snapshots also preserve additive draft metadata. */
function cloneSnapshot<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => cloneSnapshot(item)) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, cloneSnapshot(nested)])) as T;
  }
  return value;
}

/** Copy only the current form's fields so stale form snapshots cannot edit peers. */
function copyStepValues(draft: BasicPlanDraft, step: BasicPlanSourceStep, values: BasicPlanSourceValues): void {
  switch (step) {
    case "owner":
      draft.values.owner.firstName = values.owner.firstName;
      draft.values.owner.middleName = values.owner.middleName;
      draft.values.owner.lastName = values.owner.lastName;
      break;
    case "a-number":
      draft.values.owner.hasANumber = values.owner.hasANumber;
      draft.values.owner.aNumber = values.owner.aNumber;
      break;
    case "documents":
      draft.values.owner.documents = values.owner.documents;
      break;
    case "medications":
      draft.values.medical.takesMedications = values.medical.takesMedications;
      draft.values.medical.medications = values.medical.medications;
      break;
    case "doctor":
      draft.values.medical.hasDoctor = values.medical.hasDoctor;
      draft.values.medical.doctor.firstName = values.medical.doctor.firstName;
      draft.values.medical.doctor.lastName = values.medical.doctor.lastName;
      draft.values.medical.doctor.phoneNumber = values.medical.doctor.phoneNumber;
      break;
    case "medical-needs":
      draft.values.medical.otherNeeds = values.medical.otherNeeds;
      break;
  }
}

/**
 * Prepare an explicit draft save without storage or message/recipient side effects.
 * Continue alone establishes an answered source step. Back and leave retain raw
 * work; Skip is explicit, optional, and retains even inactive or invalid details.
 */
export function prepareBasicPlanSourceSave(
  draft: BasicPlanDraft,
  step: BasicPlanSourceStep,
  values: BasicPlanSourceValues,
  intent: BasicPlanSourceSaveIntent,
): BasicPlanDraft {
  if (!isBasicPlanSourceStep(step)) throw new Error("Unknown Basic Plan source step.");
  if (!["continue", "skip", "back", "leave"].includes(intent)) throw new Error("Unknown Basic Plan save action.");
  if (step === "owner" && intent === "skip") throw new Error("Owner information cannot be skipped.");

  const next = cloneSnapshot(draft);
  copyStepValues(next, step, values);
  const errors = getBasicPlanSourceErrors(step, next.values);
  const valid = Object.keys(errors).length === 0;
  if (intent === "continue" && !valid) throw new BasicPlanSourceValidationError(errors);

  if (intent === "continue") next.stepStatus[step] = "answered";
  else if (intent === "skip") next.stepStatus[step] = "skipped";
  else if (next.stepStatus[step] === "answered" && !valid) next.stepStatus[step] = "unanswered";

  const index = BASIC_PLAN_SOURCE_STEPS.indexOf(step);
  next.currentStep = intent === "continue" || intent === "skip"
    ? BASIC_PLAN_SOURCE_STEPS[index + 1] ?? "personal-message"
    : intent === "back" ? BASIC_PLAN_SOURCE_STEPS[Math.max(0, index - 1)] : step;
  return next;
}
