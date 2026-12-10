import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";

import {
  getCurrentUser,
  isAuthenticated,
  requestSmsCode,
  signOut as authSignOut,
  STORAGE_KEYS,
  UserInfo,
  verifyOtpCode,
} from "./auth-service";
import {
  getBasicPlanSessionGeneration,
  isBasicPlanAccessTransitionPending,
} from "../../lib/plan/basic-plan-access-fence";

// Context type
interface AuthContextType {
  user: UserInfo | null;
  isLoading: boolean;
  isLoggedIn: boolean;
  login: (phoneNumber: string) => Promise<boolean>;
  verifyCode: (phoneNumber: string, code: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  checkAuthStatus: () => Promise<boolean>;
  refreshAuthStatus: () => Promise<void>;
}

// Default context
const defaultAuthContext: AuthContextType = {
  user: null,
  isLoading: true,
  isLoggedIn: false,
  login: async () => false,
  verifyCode: async () => false,
  signOut: async () => {},
  checkAuthStatus: async () => false,
  refreshAuthStatus: async () => {},
};

// Create the context
const AuthContext = createContext<AuthContextType>(defaultAuthContext);

// Provider component
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const router = useRouter();
  const mounted = useRef(true);
  const authRequest = useRef(0);
  const activeAuthRequest = useRef<number | null>(null);

  const ownsRequest = useCallback((request: number) => mounted.current && authRequest.current === request, []);
  const invalidateRequests = useCallback(() => { authRequest.current++; }, []);
  const startRequest = useCallback(() => {
    const request = ++authRequest.current;
    activeAuthRequest.current = request;
    return request;
  }, []);
  const finishRequest = useCallback((request: number) => {
    if (!ownsRequest(request)) return;
    activeAuthRequest.current = null;
    setIsLoading(false);
  }, [ownsRequest]);

  // Function to check auth status
  const checkAuthStatus = useCallback(async (): Promise<boolean> => {
    const request = startRequest();
    const generation = getBasicPlanSessionGeneration();
    const current = () => ownsRequest(request) && !isBasicPlanAccessTransitionPending() &&
      generation === getBasicPlanSessionGeneration();
    setIsLoading(true);
    try {
      if (!current()) return false;
      const authenticated = await isAuthenticated();
      if (!current()) return false;

      if (authenticated) {
        const currentUser = await getCurrentUser();
        if (!current()) return false;
        setUser(currentUser);
        setIsLoggedIn(true);
        return true;
      } else {
        setUser(null);
        setIsLoggedIn(false);
        return false;
      }
    } catch (error) {
      if (!current()) return false;
      console.error("Error checking auth status:", error);
      setIsLoggedIn(false);
      setUser(null);
      return false;
    } finally {
      finishRequest(request);
    }
  }, [finishRequest, ownsRequest, startRequest]);

  // Check authentication status on mount and fence responses after unmount.
  useEffect(() => {
    mounted.current = true;
    void checkAuthStatus();
    return () => { mounted.current = false; invalidateRequests(); };
  }, [checkAuthStatus, invalidateRequests]);

  // Login function - requests SMS verification
  const login = useCallback(async (phoneNumber: string): Promise<boolean> => {
    setIsLoading(true);
    try {
      await requestSmsCode(phoneNumber);
      return mounted.current;
    } catch (error) {
      console.error("Error in login:", error);
      return false;
    } finally {
      // Requesting a code does not cancel or finish an active auth-state read.
      if (mounted.current && activeAuthRequest.current === null) setIsLoading(false);
    }
  }, []);

  // Verify code function - completes authentication
  const verifyCode = useCallback(async (
    phoneNumber: string,
    code: string
  ): Promise<boolean> => {
    const request = startRequest();
    setIsLoading(true);
    try {
      const userInfo = await verifyOtpCode(phoneNumber, code);
      // The service completes its own authentication transition. Capture that
      // completed session, then fence all remaining onboarding IO against it.
      const generation = getBasicPlanSessionGeneration();
      const current = () => ownsRequest(request) && !isBasicPlanAccessTransitionPending() &&
        generation === getBasicPlanSessionGeneration();
      if (!current()) return false;

      // Check and set onboarding status for new users
      const onboardingStatus = await SecureStore.getItemAsync(
        STORAGE_KEYS.ONBOARDING_COMPLETED
      );
      if (!current()) return false;

      if (onboardingStatus === null || onboardingStatus === undefined) {
        // If onboarding status doesn't exist, this is a new user
        await SecureStore.setItemAsync(
          STORAGE_KEYS.ONBOARDING_COMPLETED,
          "false"
        );
        if (!current()) return false;
      }

      if (!current()) return false;
      setUser(userInfo);
      setIsLoggedIn(true);
      return true;
    } catch {
      return false;
    } finally {
      finishRequest(request);
    }
  }, [finishRequest, ownsRequest, startRequest]);

  // Sign out function
  const signOut = useCallback(async (): Promise<void> => {
    const request = startRequest();
    setIsLoading(true);
    // Hide account state synchronously, before native cleanup or revocation.
    setUser(null);
    setIsLoggedIn(false);
    try {
      await authSignOut();
      if (!ownsRequest(request) || isBasicPlanAccessTransitionPending()) return;
      router.replace("/");
    } catch {
    } finally {
      finishRequest(request);
    }
  }, [finishRequest, ownsRequest, router, startRequest]);

  // Refresh auth status function - useful for manual SecureStore updates
  const refreshAuthStatus = useCallback(async (): Promise<void> => {
    const request = startRequest();
    const generation = getBasicPlanSessionGeneration();
    const current = () => ownsRequest(request) && !isBasicPlanAccessTransitionPending() &&
      generation === getBasicPlanSessionGeneration();
    try {
      if (!current()) return;
      const authenticated = await isAuthenticated();
      if (!current()) return;

      if (authenticated) {
        const currentUser = await getCurrentUser();
        if (!current()) return;
        setUser(currentUser);
        setIsLoggedIn(true);
      } else {
        setUser(null);
        setIsLoggedIn(false);
      }
    } catch (error) {
      if (!current()) return;
      console.error("Error refreshing auth status:", error);
      setIsLoggedIn(false);
      setUser(null);
    } finally {
      finishRequest(request);
    }
  }, [finishRequest, ownsRequest, startRequest]);

  // Create the context value
  const contextValue: AuthContextType = {
    user,
    isLoading,
    isLoggedIn,
    login,
    verifyCode,
    signOut,
    checkAuthStatus,
    refreshAuthStatus,
  };

  return (
    <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>
  );
}

// Hook to use the auth context
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export default AuthProvider;
