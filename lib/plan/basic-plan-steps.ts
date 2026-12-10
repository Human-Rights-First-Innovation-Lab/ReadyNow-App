import type { BasicPlanDraft, BasicPlanStep } from "../../types/basic-plan";

const commonSteps: readonly BasicPlanStep[] = [
  "owner", "a-number", "documents", "medications", "doctor", "medical-needs",
  "personal-message", "legal-choice",
];

export const BASIC_PLAN_STEP_LABEL_KEYS = {
  owner: "owner", "a-number": "aNumber", documents: "documents",
  medications: "medications", doctor: "doctor", "medical-needs": "medicalNeeds",
  "personal-message": "personalMessage", "legal-choice": "legalChoice",
  "lawyer-details": "lawyerDetails", "share-contact": "shareContact",
  "legal-message": "legalMessage", "legal-offer": "legalOffer",
  "legal-intake": "legalIntake", "heads-up": "headsUp",
} as const satisfies Record<BasicPlanStep, string>;

/** Only known branch answers open later steps. Retained inactive values do not. */
export function getBasicPlanStepSequence(draft: BasicPlanDraft): BasicPlanStep[] {
  if (draft.values.legal.hasLawyer === "unanswered") return [...commonSteps];
  if (draft.values.legal.hasLawyer === "yes") {
    return [...commonSteps, "lawyer-details", "share-contact", "legal-message", "heads-up"];
  }
  const sequence: BasicPlanStep[] = [...commonSteps, "legal-offer"];
  if (draft.values.legal.supportDecision === "accepted") sequence.push("legal-intake", "heads-up");
  if (draft.values.legal.supportDecision === "declined") sequence.push("heads-up");
  return sequence;
}

/**
 * A route is a request, not evidence of completed work. An unresolved earlier
 * step wins; explicitly skipped steps remain skipped and can be revisited.
 * Invalid/stale branch links resolve from the persisted current step.
 */
export function getBasicPlanResumeStep(draft: BasicPlanDraft, requestedStep?: unknown): BasicPlanStep {
  const sequence = getBasicPlanStepSequence(draft);
  const persistedIndex = sequence.indexOf(draft.currentStep);
  const requestedIndex = typeof requestedStep === "string"
    ? sequence.indexOf(requestedStep as BasicPlanStep) : -1;
  const targetIndex = requestedIndex >= 0 ? requestedIndex
    : persistedIndex >= 0 ? persistedIndex : sequence.length - 1;
  const firstUnansweredIndex = sequence.findIndex((step, index) => index < targetIndex && draft.stepStatus[step] === "unanswered");
  return sequence[firstUnansweredIndex >= 0 ? firstUnansweredIndex : targetIndex];
}

export function getPreviousBasicPlanStep(draft: BasicPlanDraft, step: BasicPlanStep): BasicPlanStep | null {
  const sequence = getBasicPlanStepSequence(draft);
  const index = sequence.indexOf(step);
  return index > 0 ? sequence[index - 1] : null;
}

export function getBasicPlanStepSection(step: BasicPlanStep): number {
  if (["owner", "a-number", "documents"].includes(step)) return 0;
  if (["medications", "doctor", "medical-needs"].includes(step)) return 1;
  return step === "personal-message" ? 2 : 3;
}

/** Display-only progress; it never writes status or establishes saved readiness. */
export function getBasicPlanProgress(draft: BasicPlanDraft, step: BasicPlanStep) {
  const sequence = getBasicPlanStepSequence(draft);
  const safeStep = sequence.includes(step) ? step : getBasicPlanResumeStep(draft);
  const sectionIndex = getBasicPlanStepSection(safeStep);
  const sectionSteps = sequence.filter((candidate) => getBasicPlanStepSection(candidate) === sectionIndex);
  return { sectionIndex, sectionProgress: sectionSteps.indexOf(safeStep) / sectionSteps.length };
}
