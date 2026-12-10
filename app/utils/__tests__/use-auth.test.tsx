import React from "react";
import { Text } from "react-native";
import { act, render } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { AuthProvider, useAuth } from "../use-auth";
import { getCurrentUser, isAuthenticated, requestSmsCode, signOut, verifyOtpCode } from "../auth-service";
import { beginBasicPlanAccessTransition, invalidateBasicPlanAccess } from "../../../lib/plan/basic-plan-access-fence";
import type { UserInfo } from "../auth-service";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock("../auth-service", () => ({
  getCurrentUser: jest.fn(), isAuthenticated: jest.fn(), requestSmsCode: jest.fn(),
  signOut: jest.fn(), verifyOtpCode: jest.fn(), STORAGE_KEYS: { ONBOARDING_COMPLETED: "hasCompletedOnboarding" },
}));

const USER_A: UserInfo = { phone: "+12025550101", userId: "auth0|account-a", isAuthenticated: true };
const USER_B: UserInfo = { phone: "+12025550102", userId: "auth0|account-b", isAuthenticated: true };
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed; });
  return { promise, resolve, reject };
};

describe("AuthProvider stale asynchronous work", () => {
  let current: ReturnType<typeof useAuth>;
  const Harness = () => {
    current = useAuth();
    return <Text testID="auth-state">{JSON.stringify({ user: current.user?.userId, loggedIn: current.isLoggedIn, loading: current.isLoading })}</Text>;
  };
  const mount = async () => {
    const rendered = render(<AuthProvider><Harness /></AuthProvider>);
    await act(async () => { await Promise.resolve(); });
    expect(current.isLoading).toBe(false);
    return rendered;
  };
  const begin = <T,>(operation: () => Promise<T>) => {
    let request!: Promise<T>;
    act(() => { request = operation(); });
    return request;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    invalidateBasicPlanAccess();
    jest.mocked(isAuthenticated).mockResolvedValue(false);
    jest.mocked(getCurrentUser).mockResolvedValue(USER_A);
    jest.mocked(requestSmsCode).mockResolvedValue(true);
    jest.mocked(verifyOtpCode).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return USER_A;
    });
    jest.mocked(signOut).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
    });
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  });

  it("does not publish a verified user until onboarding IO finishes", async () => {
    await mount();
    const onboarding = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
    expect(current.isLoading).toBe(true);
    await act(async () => { onboarding.resolve("true"); await expect(verifying).resolves.toBe(true); });
    expect(current.user).toEqual(USER_A);
    expect(current.isLoggedIn).toBe(true);
    expect(current.isLoading).toBe(false);
  });

  it("returns false and leaves logout intact when sign-out occurs during verification onboarding reads", async () => {
    await mount();
    const onboarding = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await current.signOut(); });
    await act(async () => { onboarding.resolve("true"); await expect(verifying).resolves.toBe(false); });
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("fences a completed external auth transition during verification onboarding writes", async () => {
    await mount();
    const write = deferred<void>();
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    jest.mocked(SecureStore.setItemAsync).mockReturnValue(write.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("hasCompletedOnboarding", "false");
    const end = beginBasicPlanAccessTransition();
    end();
    await act(async () => { write.resolve(); await expect(verifying).resolves.toBe(false); });
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
  });

  it("keeps a newer sign-in when older verification onboarding finishes later", async () => {
    await mount();
    const olderRead = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValueOnce(olderRead.promise).mockResolvedValue("true");
    const older = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    jest.mocked(verifyOtpCode).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition(); end(); return USER_B;
    });
    await act(async () => { await expect(current.verifyCode(USER_B.phone, "000000")).resolves.toBe(true); });
    await act(async () => { olderRead.resolve("true"); await expect(older).resolves.toBe(false); });
    expect(current.user).toEqual(USER_B);
    expect(current.isLoggedIn).toBe(true);
  });

  it("rejects an older provider verification even when its service finishes after a newer sign-in", async () => {
    await mount();
    const olderService = deferred<UserInfo>();
    jest.mocked(verifyOtpCode).mockReturnValueOnce(olderService.promise).mockResolvedValue(USER_B);
    const older = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await expect(current.verifyCode(USER_B.phone, "000000")).resolves.toBe(true); });
    await act(async () => { olderService.resolve(USER_A); await expect(older).resolves.toBe(false); });
    expect(current.user).toEqual(USER_B);
    expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(1);
  });

  it("does not publish a stale token-presence result after logout", async () => {
    await mount();
    const presence = deferred<boolean>();
    jest.mocked(isAuthenticated).mockReturnValue(presence.promise);
    const checking = begin(() => current.checkAuthStatus());
    await act(async () => { await current.signOut(); });
    await act(async () => { presence.resolve(true); await expect(checking).resolves.toBe(false); });
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
  });

  it("does not publish a stale user lookup over a newer account", async () => {
    await mount();
    const lookup = deferred<UserInfo | null>();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockReturnValue(lookup.promise);
    const checking = begin(() => current.checkAuthStatus());
    await act(async () => { await Promise.resolve(); });
    jest.mocked(verifyOtpCode).mockResolvedValue(USER_B);
    await act(async () => { await expect(current.verifyCode(USER_B.phone, "000000")).resolves.toBe(true); });
    await act(async () => { lookup.resolve(USER_A); await expect(checking).resolves.toBe(false); });
    expect(current.user).toEqual(USER_B);
    expect(current.isLoggedIn).toBe(true);
  });

  it("fences external account transitions while a status user lookup is pending", async () => {
    await mount();
    const lookup = deferred<UserInfo | null>();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockReturnValue(lookup.promise);
    const checking = begin(() => current.checkAuthStatus());
    await act(async () => { await Promise.resolve(); });
    const end = beginBasicPlanAccessTransition(); end();
    await act(async () => { lookup.resolve(USER_A); await expect(checking).resolves.toBe(false); });
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
  });

  it("does not let an old refresh restore user state after logout", async () => {
    await mount();
    const lookup = deferred<UserInfo | null>();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockReturnValue(lookup.promise);
    const refreshing = begin(() => current.refreshAuthStatus());
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await current.signOut(); });
    await act(async () => { lookup.resolve(USER_A); await refreshing; });
    expect(current.user).toBeNull();
    expect(current.isLoggedIn).toBe(false);
  });

  it("refuses reads during a pending auth transition and allows a later refresh", async () => {
    await mount();
    jest.mocked(isAuthenticated).mockClear().mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockResolvedValue(USER_B);
    const end = beginBasicPlanAccessTransition();
    try {
      await act(async () => { await expect(current.checkAuthStatus()).resolves.toBe(false); });
      await act(async () => { await current.refreshAuthStatus(); });
      expect(isAuthenticated).not.toHaveBeenCalled();
      expect(getCurrentUser).not.toHaveBeenCalled();
      expect(current.user).toBeNull();
    } finally {
      end();
    }
    await act(async () => { await current.refreshAuthStatus(); });
    expect(current.user).toEqual(USER_B);
    expect(current.isLoggedIn).toBe(true);
  });

  it("does not confuse private-view admission invalidation with an authentication change", async () => {
    await mount();
    const onboarding = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    invalidateBasicPlanAccess();
    await act(async () => { onboarding.resolve("true"); await expect(verifying).resolves.toBe(true); });
    expect(current.user).toEqual(USER_A);
  });

  it("keeps the latest refresh result over an older check", async () => {
    await mount();
    const lookup = deferred<UserInfo | null>();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockReturnValueOnce(lookup.promise).mockResolvedValue(USER_B);
    const checking = begin(() => current.checkAuthStatus());
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await current.refreshAuthStatus(); });
    await act(async () => { lookup.resolve(USER_A); await expect(checking).resolves.toBe(false); });
    expect(current.user).toEqual(USER_B);
    expect(current.isLoading).toBe(false);
  });

  it("does not route an old sign-out after a newer sign-in finishes", async () => {
    await mount();
    const cleanup = deferred<void>();
    jest.mocked(signOut).mockReturnValue(cleanup.promise);
    const signingOut = begin(() => current.signOut());
    jest.mocked(verifyOtpCode).mockResolvedValue(USER_B);
    await act(async () => { await expect(current.verifyCode(USER_B.phone, "000000")).resolves.toBe(true); });
    await act(async () => { cleanup.resolve(); await signingOut; });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(current.user).toEqual(USER_B);
  });

  it("does not cancel an active verification when an unrelated code request finishes", async () => {
    await mount();
    const onboarding = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await expect(current.login(USER_B.phone)).resolves.toBe(true); });
    expect(current.isLoading).toBe(true);
    await act(async () => { onboarding.resolve("true"); await expect(verifying).resolves.toBe(true); });
    expect(current.user).toEqual(USER_A);
  });

  it("does not finish newer loading state when an older operation settles", async () => {
    await mount();
    const lookup = deferred<UserInfo | null>();
    const onboarding = deferred<string | null>();
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(getCurrentUser).mockReturnValue(lookup.promise);
    const checking = begin(() => current.checkAuthStatus());
    await act(async () => { await Promise.resolve(); });
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { lookup.resolve(USER_A); await expect(checking).resolves.toBe(false); });
    expect(current.isLoading).toBe(true);
    await act(async () => { onboarding.resolve("true"); await verifying; });
    expect(current.isLoading).toBe(false);
  });

  it("keeps auth callbacks stable through state updates", async () => {
    await mount();
    const before = current;
    await act(async () => { await current.verifyCode(USER_A.phone, "000000"); });
    expect(current.checkAuthStatus).toBe(before.checkAuthStatus);
    expect(current.refreshAuthStatus).toBe(before.refreshAuthStatus);
    expect(current.verifyCode).toBe(before.verifyCode);
    expect(current.login).toBe(before.login);
    expect(current.signOut).toBe(before.signOut);
  });

  it("returns false after unmount instead of completing an old verification", async () => {
    const rendered = await mount();
    const onboarding = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(onboarding.promise);
    const verifying = begin(() => current.verifyCode(USER_A.phone, "000000"));
    await act(async () => { await Promise.resolve(); });
    rendered.unmount();
    await act(async () => { onboarding.resolve(null); await expect(verifying).resolves.toBe(false); });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
