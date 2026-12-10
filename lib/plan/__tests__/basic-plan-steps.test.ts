import { createEmptyBasicPlanDraft } from "../basic-plan-draft";
import { getBasicPlanProgress, getBasicPlanResumeStep, getBasicPlanStepSequence, getPreviousBasicPlanStep } from "../basic-plan-steps";
import { BASIC_PLAN_STEPS, type BasicPlanDraft } from "../../../types/basic-plan";

function answeredDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("test-session");
  for (const step of BASIC_PLAN_STEPS) draft.stepStatus[step] = "answered";
  draft.currentStep = "legal-choice";
  return draft;
}

describe("Basic Plan branch and resume descriptors", () => {
  it("keeps a fresh draft at owner even with a forged later query", () => {
    const draft = createEmptyBasicPlanDraft("test-session");
    expect(getBasicPlanResumeStep(draft, "personal-message")).toBe("owner");
    expect(getBasicPlanResumeStep(draft, "heads-up")).toBe("owner");
    expect(getBasicPlanStepSequence(draft).at(-1)).toBe("legal-choice");
  });

  it.each(["no", "unknown"] as const)("offers the same explicit support decision after %s", (hasLawyer) => {
    const draft = answeredDraft();
    draft.values.legal.hasLawyer = hasLawyer;
    expect(getBasicPlanStepSequence(draft).slice(8)).toEqual(["legal-offer"]);
    draft.values.legal.supportDecision = "accepted";
    expect(getBasicPlanStepSequence(draft).slice(8)).toEqual(["legal-offer", "legal-intake", "heads-up"]);
    expect(getPreviousBasicPlanStep(draft, "heads-up")).toBe("legal-intake");
    draft.values.legal.supportDecision = "declined";
    expect(getBasicPlanStepSequence(draft).slice(8)).toEqual(["legal-offer", "heads-up"]);
    expect(getPreviousBasicPlanStep(draft, "heads-up")).toBe("legal-offer");
  });

  it("ignores retained inactive support values for the has-lawyer branch", () => {
    const draft = answeredDraft();
    draft.values.legal.hasLawyer = "yes";
    draft.values.legal.supportDecision = "accepted";
    draft.values.legal.intake.email = "retained";
    expect(getBasicPlanStepSequence(draft).slice(8)).toEqual(["lawyer-details", "share-contact", "legal-message", "heads-up"]);
    expect(getPreviousBasicPlanStep(draft, "heads-up")).toBe("legal-message");
    expect(getPreviousBasicPlanStep(draft, "legal-intake")).toBeNull();
    expect(getPreviousBasicPlanStep(draft, "owner")).toBeNull();
  });

  it("blocks unresolved decision branches despite stale answered statuses", () => {
    const draft = answeredDraft();
    draft.currentStep = "heads-up";
    expect(getBasicPlanResumeStep(draft, "heads-up")).toBe("legal-choice");
    draft.values.legal.hasLawyer = "no";
    expect(getBasicPlanResumeStep(draft, "legal-intake")).toBe("legal-offer");
  });

  it("keeps explicit Skip intact but returns to an unanswered prerequisite", () => {
    const draft = answeredDraft();
    draft.stepStatus["a-number"] = "skipped";
    draft.stepStatus.medications = "unanswered";
    draft.currentStep = "personal-message";
    const before = JSON.stringify(draft);
    expect(getBasicPlanResumeStep(draft)).toBe("medications");
    expect(getBasicPlanResumeStep(draft, "a-number")).toBe("a-number");
    expect(JSON.stringify(draft)).toBe(before);
  });

  it.each([undefined, "foreign-step", ["heads-up"], null])("rejects malformed route values: %j", (request) => {
    const draft = answeredDraft();
    draft.currentStep = "doctor";
    expect(getBasicPlanResumeStep(draft, request)).toBe("doctor");
  });

  it("reports progress within active sections without inventing completion", () => {
    const draft = answeredDraft();
    expect(getBasicPlanProgress(draft, "documents")).toEqual({ sectionIndex: 0, sectionProgress: 2 / 3 });
    expect(getBasicPlanProgress(draft, "doctor")).toEqual({ sectionIndex: 1, sectionProgress: 1 / 3 });
    expect(getBasicPlanProgress(draft, "personal-message")).toEqual({ sectionIndex: 2, sectionProgress: 0 });
    draft.values.legal.hasLawyer = "yes";
    expect(getBasicPlanProgress(draft, "heads-up")).toEqual({ sectionIndex: 3, sectionProgress: 4 / 5 });
    draft.values.legal.hasLawyer = "no";
    draft.values.legal.supportDecision = "declined";
    expect(getBasicPlanProgress(draft, "heads-up")).toEqual({ sectionIndex: 3, sectionProgress: 2 / 3 });
    expect(getBasicPlanProgress(draft, "lawyer-details")).toEqual({ sectionIndex: 3, sectionProgress: 0 });
  });
});
