/**
 * Process-local admission fence for authenticated questionnaire operations.
 * Authentication transitions, backgrounding and full wipes revoke old handles.
 * This is separate from persisted account ownership and storage reset epochs.
 */
let generation = 0;
let sessionGeneration = 0;
let activeAccountId: string | null = null;
let otpGrant: { accountId: string; generation: number; expiresAt: number } | null = null;

export class BasicPlanSessionError extends Error {
  readonly code = "session-invalidated";
  constructor() {
    super("Please authenticate again to access your Basic Plan.");
    this.name = "BasicPlanSessionError";
  }
}

export const invalidateBasicPlanAccess = (): void => {
  generation++;
  activeAccountId = null;
  otpGrant = null;
};

export const getBasicPlanAccessGeneration = (): number => generation;
/** Authentication transitions only; ordinary private-view grants do not change it. */
export const getBasicPlanSessionGeneration = (): number => sessionGeneration;

let pendingTransitions = 0;
export const isBasicPlanAccessTransitionPending = (): boolean => pendingTransitions > 0;

/** Revoke before and after asynchronous auth/reset IO; never admit mid-change. */
export const beginBasicPlanAccessTransition = (): (() => void) => {
  pendingTransitions++;
  sessionGeneration++;
  invalidateBasicPlanAccess();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    sessionGeneration++;
    invalidateBasicPlanAccess();
    pendingTransitions--;
  };
};

/** Called only after the native authentication/session boundary was checked. */
export const createBasicPlanAccess = (accountId: string) => {
  if (pendingTransitions > 0 || typeof accountId !== "string" || !accountId.trim()) throw new BasicPlanSessionError();
  if (activeAccountId !== accountId) {
    generation++;
    activeAccountId = accountId;
  }
  const grantedGeneration = generation;
  return Object.freeze({
    accountId,
    assertCurrent: () => {
      if (pendingTransitions > 0 || grantedGeneration !== generation || activeAccountId !== accountId) throw new BasicPlanSessionError();
    },
  });
};

/** Only the successful explicit Basic Plan OTP return invokes this grant. */
export const grantBasicPlanReauthentication = (access: { accountId: string; assertCurrent: () => void }): void => {
  access.assertCurrent();
  otpGrant = { accountId: access.accountId, generation, expiresAt: Date.now() + 5 * 60 * 1000 };
};

export const hasBasicPlanReauthentication = (access: { accountId: string; assertCurrent: () => void }): boolean => {
  access.assertCurrent();
  return otpGrant !== null && otpGrant.generation === generation &&
    otpGrant.accountId === access.accountId && Date.now() < otpGrant.expiresAt;
};
