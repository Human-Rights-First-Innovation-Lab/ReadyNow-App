import * as SecureStore from "expo-secure-store";
import { STORAGE_KEYS } from "../../app/utils/auth-service";
import { loadOwnedBasicPlanDraft, type BasicPlanAccess } from "./owned-basic-plan-store";
import { getCurrentBasicPlanAccess } from "./basic-plan-access";
import { BasicPlanSessionError, getBasicPlanSessionGeneration, isBasicPlanAccessTransitionPending } from "./basic-plan-access-fence";
import { resolvePlanEntry, type PlanEntryDestination, type PlanEntryDraftState, type PlanEntryState } from "./plan-entry";
import { isBasicPlanRecord } from "./basic-plan-draft";
import { peekBasicPlanRecord } from "./recoverable-plan-record";

const COMPLETION_RECOVERY_TIMEOUT_MS = 1000;

/** Optional recovery never refreshes credentials or becomes a new sending gate. */
const hasPendingNewCompletion = (assertSession: () => void): Promise<boolean> => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => resolve(false), COMPLETION_RECOVERY_TIMEOUT_MS);
  const probe = async () => {
    const loaded = await peekBasicPlanRecord(assertSession);
    assertSession();
    if (loaded.status !== "ready" || !isBasicPlanRecord(loaded.value)) return false;
    const record = loaded.value;
    if (!record.ownerAccountId || !record.draft || record.completion?.state !== "pending-projection" ||
        record.completion.legacyAlreadyCompleted !== false || record.completion.sessionId !== record.draft.sessionId) return false;
    // This is only a routing hint. The destination still performs native account
    // admission before revealing or mutating private questionnaire data.
    const raw = await SecureStore.getItemAsync("user_info");
    assertSession();
    const user: unknown = raw === null ? null : JSON.parse(raw);
    return typeof user === "object" && user !== null && "isAuthenticated" in user && user.isAuthenticated === true &&
      "userId" in user && user.userId === record.ownerAccountId;
  };
  void probe().then(value => { clearTimeout(timeout); resolve(value); }, () => {
    clearTimeout(timeout);
    try { assertSession(); } catch (sessionError) { reject(sessionError); return; }
    // Corrupt or unavailable optional completion data retains existing access.
    resolve(false);
  });
});

export interface StoredPlanEntryOptions {
  authenticated: boolean;
  returnToPlan?: boolean;
  returnToBasicPlan?: boolean;
  /** Null is supported for legacy sessions without a stable account ID. */
  access?: BasicPlanAccess | null;
  getAccess?: () => Promise<BasicPlanAccess | null>;
}

/** Resolves a routing snapshot without creating, modifying or claiming a draft. */
export const resolveStoredPlanEntry = async ({
  authenticated,
  returnToPlan = false,
  returnToBasicPlan = false,
  access,
  getAccess = getCurrentBasicPlanAccess,
}: StoredPlanEntryOptions): Promise<PlanEntryDestination> => {
  const sessionGeneration = getBasicPlanSessionGeneration();
  const assertSession = () => {
    if (isBasicPlanAccessTransitionPending() || sessionGeneration !== getBasicPlanSessionGeneration()) throw new BasicPlanSessionError();
  };
  const finish = (state: PlanEntryState): PlanEntryDestination => {
    assertSession();
    return resolvePlanEntry(state);
  };
  assertSession();
  if (!authenticated) return finish({ authenticated, onboardingCompleted: false, legacyPlanCompleted: false, draft: "none" });
  access?.assertCurrent();
  if (returnToPlan) {
    await SecureStore.setItemAsync(STORAGE_KEYS.INTENDED_TAB, "plan");
    assertSession();
    access?.assertCurrent();
    return finish({ authenticated, returnToPlan, onboardingCompleted: false, legacyPlanCompleted: false, draft: "none" });
  }
  if (returnToBasicPlan) return finish({ authenticated, returnToBasicPlan, onboardingCompleted: false, legacyPlanCompleted: false, draft: "none" });
  const completed = await SecureStore.getItemAsync("emergency_plan_completed");
  assertSession();
  access?.assertCurrent();
  if (completed === "true") {
    if (await hasPendingNewCompletion(assertSession)) return finish({ authenticated, returnToBasicPlan: true, onboardingCompleted: false, legacyPlanCompleted: true, draft: "none" });
    return finish({ authenticated, legacyPlanCompleted: true, onboardingCompleted: false, draft: "none" });
  }
  const onboarding = await SecureStore.getItemAsync(STORAGE_KEYS.ONBOARDING_COMPLETED);
  assertSession();
  access?.assertCurrent();
  let draft: PlanEntryDraftState = "none";
  // A completed legacy plan does not depend on any new-schema read. A legacy
  // session without a subject ID cannot inspect or claim an owned draft.
  if (onboarding === "true") {
    const ownedAccess = access === undefined ? await getAccess() : access;
    assertSession();
    if (ownedAccess) {
      const loaded = await loadOwnedBasicPlanDraft(ownedAccess);
      assertSession();
      ownedAccess.assertCurrent();
      if (loaded.status === "ready") draft = loaded.record.draft ? "resume" : "none";
      else if (loaded.status !== "empty") draft = "blocked";
    }
  }
  return finish({
    authenticated,
    returnToPlan,
    onboardingCompleted: onboarding === "true",
    legacyPlanCompleted: completed === "true",
    draft,
  });
};
