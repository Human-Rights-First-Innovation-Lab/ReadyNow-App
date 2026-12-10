import { getCurrentUser, getNativeSessionIdentity, isAuthenticated } from "../../app/utils/auth-service";
import type { BasicPlanAccess } from "./owned-basic-plan-store";
import {
  BasicPlanSessionError, createBasicPlanAccess,
  getBasicPlanAccessGeneration, invalidateBasicPlanAccess, isBasicPlanAccessTransitionPending,
} from "./basic-plan-access-fence";

export { BasicPlanSessionError, createBasicPlanAccess, invalidateBasicPlanAccess,
  grantBasicPlanReauthentication, hasBasicPlanReauthentication } from "./basic-plan-access-fence";

/**
 * New questionnaire data needs a stable authenticated subject and a valid native
 * session. Old saved-message sending never calls this check or needs a profile.
 * An opaque phone number, editor session ID or route parameter is not an owner.
 */
const readCurrentAccess = async (): Promise<BasicPlanAccess | null> => {
  if (isBasicPlanAccessTransitionPending()) throw new BasicPlanSessionError();
  const before = getBasicPlanAccessGeneration();
  const authenticated = await isAuthenticated();
  if (before !== getBasicPlanAccessGeneration() || isBasicPlanAccessTransitionPending()) throw new BasicPlanSessionError();
  if (!authenticated) {
    invalidateBasicPlanAccess();
    return null;
  }
  const identity = await getNativeSessionIdentity();
  const user = await getCurrentUser();
  if (before !== getBasicPlanAccessGeneration()) throw new BasicPlanSessionError();
  if (!identity || user?.isAuthenticated !== true || typeof user.userId !== "string" || !user.userId.trim() || identity.subject !== user.userId) {
    invalidateBasicPlanAccess();
    return null;
  }
  // A sign-out/account change during the awaits revokes this admission too.
  const stillAuthenticated = await isAuthenticated();
  if (before !== getBasicPlanAccessGeneration()) throw new BasicPlanSessionError();
  if (!stillAuthenticated) {
    invalidateBasicPlanAccess();
    throw new BasicPlanSessionError();
  }
  return createBasicPlanAccess(user.userId);
};

// Concurrent entry/focus checks share only their in-flight verification. Nothing
// is cached after it settles, and an auth transition invalidates the result.
let pendingAccess: Promise<BasicPlanAccess | null> | null = null;
export const getCurrentBasicPlanAccess = (): Promise<BasicPlanAccess | null> => {
  if (pendingAccess) return pendingAccess;
  const request = readCurrentAccess();
  pendingAccess = request;
  const release = () => { if (pendingAccess === request) pendingAccess = null; };
  void request.then(release, release);
  return request;
};

/** Revalidate before an explicit route mutation or reveal after backgrounding. */
export const assertBasicPlanSession = async (access: BasicPlanAccess): Promise<void> => {
  access.assertCurrent();
  const current = await getCurrentBasicPlanAccess();
  access.assertCurrent();
  if (!current || current.accountId !== access.accountId) throw new BasicPlanSessionError();
};
