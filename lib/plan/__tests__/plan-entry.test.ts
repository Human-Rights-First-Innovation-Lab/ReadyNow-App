import { resolvePlanEntry, sanitizePlanEntryDestination } from "../plan-entry";
import type { PlanEntryState } from "../plan-entry";

const state: PlanEntryState = { authenticated: true, onboardingCompleted: true, legacyPlanCompleted: false, draft: "none" };

describe("shared Plan entry policy", () => {
  it.each([
    [{ authenticated: false }, "/screens/welcome/welcome"],
    [{ authenticated: false, returnToPlan: true, legacyPlanCompleted: true }, "/screens/welcome/welcome"],
    [{ returnToPlan: true, onboardingCompleted: false }, "main"],
    [{ returnToBasicPlan: true, legacyPlanCompleted: true }, "/screens/emergency-plan/basic"],
    [{ authenticated: false, returnToBasicPlan: true }, "/screens/welcome/welcome"],
    [{ legacyPlanCompleted: true, onboardingCompleted: false }, "main"],
    [{ legacyPlanCompleted: true, draft: "blocked" }, "main"],
    [{ onboardingCompleted: false, draft: "resume" }, "/screens/emergency-plan"],
    [{ draft: "none" }, "/screens/welcome/plan-import-option"],
    [{ draft: "resume" }, "/screens/emergency-plan/basic"],
    [{ draft: "blocked" }, "/screens/emergency-plan/basic"],
  ] as [Partial<PlanEntryState>, string][])("resolves %j to %s", (changes, expected) => {
    expect(resolvePlanEntry({ ...state, ...changes })).toBe(expected);
  });

  it.each([
    ["main", "main"], ["/main", "main"],
    ["/screens/emergency-plan/basic", "/screens/emergency-plan/basic"],
    ["screens/emergency-plan", "/screens/emergency-plan"],
    ["/screens/welcome/plan-import-option", "/screens/welcome/plan-import-option"],
    ["screens/welcome/beforeyoustart1", "/screens/emergency-plan"],
    [["/screens/emergency-plan/basic", "https://example.com"], "/screens/emergency-plan/basic"],
    ["https://example.com", "main"], ["//example.com", "main"],
    ["/screens/emergency-plan/basic?accountId=other", "main"],
    ["/screens/emergency-plan/../settings", "main"],
    ["", "main"], [null, "main"], [[], "main"],
  ])("allowlists consent destination %j", (value, expected) => {
    expect(sanitizePlanEntryDestination(value)).toBe(expected);
  });
});
