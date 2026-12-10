/** The same destinations are used at cold start and after authentication. */
export const PLAN_ENTRY_DESTINATIONS = {
  welcome: "/screens/welcome/welcome",
  introduction: "/screens/emergency-plan",
  importOrCreate: "/screens/welcome/plan-import-option",
  basic: "/screens/emergency-plan/basic",
  main: "main",
} as const;

export type PlanEntryDestination = (typeof PLAN_ENTRY_DESTINATIONS)[keyof typeof PLAN_ENTRY_DESTINATIONS];
export type PlanEntryDraftState = "none" | "resume" | "blocked";

export interface PlanEntryState {
  authenticated: boolean;
  onboardingCompleted: boolean;
  legacyPlanCompleted: boolean;
  returnToPlan?: boolean;
  returnToBasicPlan?: boolean;
  draft: PlanEntryDraftState;
}

/** Resolving an entry never creates a draft or makes a draft sendable. */
export const resolvePlanEntry = (state: PlanEntryState): PlanEntryDestination => {
  if (!state.authenticated) return PLAN_ENTRY_DESTINATIONS.welcome;
  if (state.returnToPlan) return PLAN_ENTRY_DESTINATIONS.main;
  if (state.returnToBasicPlan) return PLAN_ENTRY_DESTINATIONS.basic;
  // Existing completed plans remain usable even with an old/missing onboarding flag.
  if (state.legacyPlanCompleted) return PLAN_ENTRY_DESTINATIONS.main;
  if (!state.onboardingCompleted) return PLAN_ENTRY_DESTINATIONS.introduction;
  if (state.draft !== "none") return PLAN_ENTRY_DESTINATIONS.basic;
  return PLAN_ENTRY_DESTINATIONS.importOrCreate;
};

/** Only known internal destinations may cross the consent screen's URL param. */
export const sanitizePlanEntryDestination = (value: unknown): PlanEntryDestination => {
  const supplied = Array.isArray(value) ? value[0] : value;
  if (typeof supplied !== "string") return PLAN_ENTRY_DESTINATIONS.main;
  if (supplied === "/main") return PLAN_ENTRY_DESTINATIONS.main;
  const normalized = supplied.startsWith("/") ? supplied : `/${supplied}`;
  for (const destination of Object.values(PLAN_ENTRY_DESTINATIONS)) {
    if (destination === supplied || destination === normalized) return destination;
  }
  // Preserve an already-open consent screen from the previous app version.
  if (normalized === "/screens/welcome/beforeyoustart1") return PLAN_ENTRY_DESTINATIONS.introduction;
  return PLAN_ENTRY_DESTINATIONS.main;
};
