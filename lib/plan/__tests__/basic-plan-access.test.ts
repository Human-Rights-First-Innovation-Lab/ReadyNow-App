import { getCurrentUser, getNativeSessionIdentity, isAuthenticated } from "../../../app/utils/auth-service";
import {
  assertBasicPlanSession, getCurrentBasicPlanAccess,
} from "../basic-plan-access";
import {
  BasicPlanSessionError, createBasicPlanAccess, invalidateBasicPlanAccess,
  beginBasicPlanAccessTransition, isBasicPlanAccessTransitionPending,
  grantBasicPlanReauthentication, hasBasicPlanReauthentication,
} from "../basic-plan-access-fence";

// Keep the process-local admission fence real. Only the native authentication
// service boundary is mocked, so tests exercise generation changes directly.
jest.mock("../../../app/utils/auth-service", () => ({
  isAuthenticated: jest.fn(), getNativeSessionIdentity: jest.fn(), getCurrentUser: jest.fn(),
}));

const ACCOUNT_A = "auth0|account-a";
const ACCOUNT_B = "auth0|account-b";
const user = (userId: string | undefined = ACCOUNT_A) => ({
  phone: "+12025550101", isAuthenticated: true, userId,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

describe("Basic Plan authenticated admission", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    invalidateBasicPlanAccess();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-current-token", subject: ACCOUNT_A });
    jest.mocked(getCurrentUser).mockResolvedValue(user());
  });

  it("admits the stable authenticated subject, never the user's phone", async () => {
    const access = await getCurrentBasicPlanAccess();
    expect(access?.accountId).toBe(ACCOUNT_A);
    expect(access?.accountId).not.toBe(user().phone);
    expect(() => access?.assertCurrent()).not.toThrow();
    expect(getNativeSessionIdentity).toHaveBeenCalledTimes(1);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("returns null without a stored token and invalidates old capabilities", async () => {
    const old = createBasicPlanAccess(ACCOUNT_A);
    jest.mocked(isAuthenticated).mockResolvedValue(false);
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    expect(getNativeSessionIdentity).not.toHaveBeenCalled();
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("rejects a failed credential refresh without trusting token presence", async () => {
    const old = createBasicPlanAccess(ACCOUNT_A);
    jest.mocked(getNativeSessionIdentity).mockResolvedValue(null);
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("rejects a native credential subject that disagrees with locally stored user information", async () => {
    const old = createBasicPlanAccess(ACCOUNT_A);
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-token-b", subject: ACCOUNT_B });
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it.each([undefined, "", "  "])("requires a stable user ID instead of falling back to a phone (%s)", async userId => {
    jest.mocked(getCurrentUser).mockResolvedValue({ ...user(), userId });
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
  });

  it.each([null, { ...user(), isAuthenticated: false }])("blocks invalid stored user information", async value => {
    jest.mocked(getCurrentUser).mockResolvedValue(value);
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
  });

  it("preserves valid capabilities for the same current account", async () => {
    const first = await getCurrentBasicPlanAccess();
    const second = await getCurrentBasicPlanAccess();
    expect(first?.accountId).toBe(second?.accountId);
    expect(() => first?.assertCurrent()).not.toThrow();
    expect(() => second?.assertCurrent()).not.toThrow();
  });

  it("coalesces simultaneous entry checks without a generation race", async () => {
    const results = await Promise.all([getCurrentBasicPlanAccess(), getCurrentBasicPlanAccess(), getCurrentBasicPlanAccess()]);
    expect(results.every(result => result?.accountId === ACCOUNT_A)).toBe(true);
    expect(getNativeSessionIdentity).toHaveBeenCalledTimes(1);
    for (const result of results) expect(() => result!.assertCurrent()).not.toThrow();
  });

  it("invalidates an old account when the authenticated subject changes", async () => {
    const first = await getCurrentBasicPlanAccess();
    jest.mocked(getCurrentUser).mockResolvedValue(user(ACCOUNT_B));
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-token-b", subject: ACCOUNT_B });
    const second = await getCurrentBasicPlanAccess();
    expect(second?.accountId).toBe(ACCOUNT_B);
    expect(() => first?.assertCurrent()).toThrow(BasicPlanSessionError);
    expect(() => second?.assertCurrent()).not.toThrow();
  });

  it("clears all capabilities, even when the next login uses the same subject", async () => {
    const first = await getCurrentBasicPlanAccess();
    invalidateBasicPlanAccess();
    const second = await getCurrentBasicPlanAccess();
    expect(second?.accountId).toBe(ACCOUNT_A);
    expect(() => first?.assertCurrent()).toThrow(BasicPlanSessionError);
    expect(() => second?.assertCurrent()).not.toThrow();
  });

  it("rejects an in-flight admission spanning an authentication transition", async () => {
    const refresh = deferred<Awaited<ReturnType<typeof getNativeSessionIdentity>>>();
    jest.mocked(getNativeSessionIdentity).mockReturnValue(refresh.promise);
    const request = getCurrentBasicPlanAccess();
    // Let the stored-token check complete and capture an in-flight refresh.
    await Promise.resolve();
    invalidateBasicPlanAccess();
    refresh.resolve({ accessToken: "synthetic-current-token", subject: ACCOUNT_A });
    await expect(request).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it("rejects an in-flight initial auth check after its generation ends, even when it returns false", async () => {
    const authentication = deferred<boolean>();
    jest.mocked(isAuthenticated).mockReturnValue(authentication.promise);
    const request = getCurrentBasicPlanAccess();
    invalidateBasicPlanAccess();
    authentication.resolve(false);
    await expect(request).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it("rejects an in-flight user lookup spanning an authentication transition", async () => {
    const lookup = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
    jest.mocked(getCurrentUser).mockReturnValue(lookup.promise);
    const request = getCurrentBasicPlanAccess();
    await Promise.resolve();
    await Promise.resolve();
    invalidateBasicPlanAccess();
    lookup.resolve(user());
    await expect(request).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it("revokes old handles when token presence disappears during verification", async () => {
    const old = createBasicPlanAccess(ACCOUNT_A);
    jest.mocked(isAuthenticated).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(getCurrentBasicPlanAccess()).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("blocks admission throughout overlapping auth transitions and revokes old handles afterward", async () => {
    const old = createBasicPlanAccess(ACCOUNT_A);
    const endFirst = beginBasicPlanAccessTransition();
    const endSecond = beginBasicPlanAccessTransition();
    try {
      expect(isBasicPlanAccessTransitionPending()).toBe(true);
      expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
      expect(() => createBasicPlanAccess(ACCOUNT_A)).toThrow(BasicPlanSessionError);
      await expect(getCurrentBasicPlanAccess()).rejects.toBeInstanceOf(BasicPlanSessionError);
      expect(isAuthenticated).not.toHaveBeenCalled();
      endFirst();
      endFirst(); // Ending one transition twice must not unlock its peer.
      expect(isBasicPlanAccessTransitionPending()).toBe(true);
      await expect(getCurrentBasicPlanAccess()).rejects.toBeInstanceOf(BasicPlanSessionError);
    } finally {
      endFirst();
      endSecond();
    }
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
    const current = await getCurrentBasicPlanAccess();
    expect(() => current!.assertCurrent()).not.toThrow();
    expect(() => old.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("revalidates asynchronously before a mutation without replacing the capability", async () => {
    const access = await getCurrentBasicPlanAccess();
    await expect(assertBasicPlanSession(access!)).resolves.toBeUndefined();
    expect(() => access!.assertCurrent()).not.toThrow();
  });

  it("fails revalidation when the account has changed", async () => {
    const access = await getCurrentBasicPlanAccess();
    jest.mocked(getCurrentUser).mockResolvedValue(user(ACCOUNT_B));
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-token-b", subject: ACCOUNT_B });
    await expect(assertBasicPlanSession(access!)).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(() => access!.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("fails revalidation when the saved session is no longer authenticated", async () => {
    const access = await getCurrentBasicPlanAccess();
    jest.mocked(isAuthenticated).mockResolvedValue(false);
    await expect(assertBasicPlanSession(access!)).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it("rejects already invalidated capabilities before consulting native auth again", async () => {
    const access = await getCurrentBasicPlanAccess();
    invalidateBasicPlanAccess();
    jest.mocked(isAuthenticated).mockClear();
    await expect(assertBasicPlanSession(access!)).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(isAuthenticated).not.toHaveBeenCalled();
  });

  it.each(["", " ", null, 123])("rejects invalid subject values at the admission fence (%s)", value => {
    expect(() => createBasicPlanAccess(value as string)).toThrow(BasicPlanSessionError);
  });
});

describe("Basic Plan explicit reauthentication grant", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    invalidateBasicPlanAccess();
  });
  afterEach(() => { jest.useRealTimers(); });

  it("requires an explicit grant even after obtaining a valid native session", () => {
    const access = createBasicPlanAccess(ACCOUNT_A);
    expect(hasBasicPlanReauthentication(access)).toBe(false);
    grantBasicPlanReauthentication(access);
    expect(hasBasicPlanReauthentication(access)).toBe(true);
  });

  it("expires at exactly five minutes", () => {
    const access = createBasicPlanAccess(ACCOUNT_A);
    grantBasicPlanReauthentication(access);
    jest.advanceTimersByTime(5 * 60 * 1000 - 1);
    expect(hasBasicPlanReauthentication(access)).toBe(true);
    jest.advanceTimersByTime(1);
    expect(hasBasicPlanReauthentication(access)).toBe(false);
  });

  it("allows a new handle for the same account within the current generation", () => {
    const original = createBasicPlanAccess(ACCOUNT_A);
    grantBasicPlanReauthentication(original);
    const current = createBasicPlanAccess(ACCOUNT_A);
    expect(hasBasicPlanReauthentication(current)).toBe(true);
  });

  it("does not transfer a grant across account changes", () => {
    const original = createBasicPlanAccess(ACCOUNT_A);
    grantBasicPlanReauthentication(original);
    const other = createBasicPlanAccess(ACCOUNT_B);
    expect(hasBasicPlanReauthentication(other)).toBe(false);
    expect(() => hasBasicPlanReauthentication(original)).toThrow(BasicPlanSessionError);
    expect(() => grantBasicPlanReauthentication(original)).toThrow(BasicPlanSessionError);
  });

  it("does not resurrect a grant after logout and login by the same account", () => {
    const original = createBasicPlanAccess(ACCOUNT_A);
    grantBasicPlanReauthentication(original);
    invalidateBasicPlanAccess();
    const current = createBasicPlanAccess(ACCOUNT_A);
    expect(hasBasicPlanReauthentication(current)).toBe(false);
  });

  it("requires another explicit grant after an auth transition, including failed attempts", () => {
    const original = createBasicPlanAccess(ACCOUNT_A);
    grantBasicPlanReauthentication(original);
    const endTransition = beginBasicPlanAccessTransition();
    try {
      expect(() => hasBasicPlanReauthentication(original)).toThrow(BasicPlanSessionError);
      expect(() => grantBasicPlanReauthentication(original)).toThrow(BasicPlanSessionError);
    } finally {
      endTransition();
    }
    const current = createBasicPlanAccess(ACCOUNT_A);
    expect(hasBasicPlanReauthentication(current)).toBe(false);
    grantBasicPlanReauthentication(current);
    expect(hasBasicPlanReauthentication(current)).toBe(true);
  });
});
