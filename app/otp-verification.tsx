import React, { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Href } from "expo-router";
import * as SecureStore from "expo-secure-store";

import { AccessCode } from "../components/account/AccessCode";
import { requestSmsCode, STORAGE_KEYS } from "./utils/auth-service";
import { useAuth } from "./utils/use-auth";
import { useModal } from "./context/ModalContext";
import { useAppSettings } from "./utils/app-settings";
import { usePageTranslation } from "./translations";
import { hasAnsweredCrashReportingPrompt } from "./utils/crash-reporting";
import { ensureDeviceCredential } from "./utils/device-credential";

const emptyCode = () => ["", "", "", "", "", ""];
const singleParam = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export default function OTPVerificationScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ phoneNumber?: string | string[]; returnTo?: string | string[]; reviewerMode?: string | string[] }>();
  const phoneNumber = singleParam(params.phoneNumber);
  const returnTo = singleParam(params.returnTo);
  const reviewerMode = singleParam(params.reviewerMode);
  const { verifyCode, refreshAuthStatus } = useAuth();
  const { showError, showAlert, showSuccess } = useModal();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("otp-verification", settings.language);
  const [otp, setOtp] = useState(emptyCode);
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(60);
  const pendingRef = useRef(false);
  const mountedRef = useRef(false);
  const countdownRef = useRef(60);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopCountdown = useCallback(() => {
    if (intervalRef.current !== null) clearInterval(intervalRef.current);
    intervalRef.current = null;
  }, []);

  const startCountdown = useCallback(() => {
    stopCountdown();
    countdownRef.current = 60;
    setCountdownSeconds(60);
    intervalRef.current = setInterval(() => {
      countdownRef.current = Math.max(0, countdownRef.current - 1);
      if (mountedRef.current) setCountdownSeconds(countdownRef.current);
      if (countdownRef.current === 0) stopCountdown();
    }, 1000);
  }, [stopCountdown]);

  useEffect(() => {
    mountedRef.current = true;
    startCountdown();
    return () => {
      mountedRef.current = false;
      stopCountdown();
    };
  }, [startCountdown, stopCountdown]);

  const handleCodeChange = (text: string) => {
    if (pendingRef.current) return;
    const digits = text.replace(/\D/g, "").slice(0, 6);
    setOtp(Array.from({ length: 6 }, (_, index) => digits[index] ?? ""));
  };

  const handleVerify = async () => {
    if (pendingRef.current) return;
    const otpCode = otp.join("");
    if (!/^\d{6}$/.test(otpCode)) {
      showAlert(t("invalidCode"), t("pleaseEnter"));
      return;
    }
    pendingRef.current = true;
    Keyboard.dismiss();
    setIsLoading(true);
    try {
      let success: boolean;
      // Preserve the existing app-review account contract. The visual preview
      // uses local state and never enters this authentication path.
      if (reviewerMode === "true" && phoneNumber === "+15555551234") {
        success = true;
        await SecureStore.setItemAsync(STORAGE_KEYS.AUTH_TOKEN, "reviewer_token");
        await SecureStore.setItemAsync(STORAGE_KEYS.USER_INFO, JSON.stringify({
          phone: "+15555551234",
          isAuthenticated: true,
          userId: "reviewer_user",
          email: "reviewer@apple.com",
          name: "Apple Reviewer",
        }));
        await SecureStore.setItemAsync(STORAGE_KEYS.ONBOARDING_COMPLETED, "false");
        await refreshAuthStatus();
      } else {
        success = await verifyCode(phoneNumber, otpCode);
      }
      if (!success) throw new Error("Failed to verify code");

      // Register the alert credential while connected, without blocking login
      // if registration fails. The existing alert path can heal this later.
      try {
        await ensureDeviceCredential();
      } catch (error) {
        console.error("Could not register alert credential:", error instanceof Error ? error.message : String(error));
      }

      let destination: "main" | "/screens/emergency-plan" | "screens/welcome/beforeyoustart1";
      if (returnTo === "plan") {
        await SecureStore.setItemAsync(STORAGE_KEYS.INTENDED_TAB, "plan");
        destination = "main";
      } else {
        const onboardingStatus = await SecureStore.getItemAsync(STORAGE_KEYS.ONBOARDING_COMPLETED);
        if (onboardingStatus === "false") {
          destination = "/screens/emergency-plan";
        } else if (onboardingStatus === "true") {
          destination = "main";
        } else {
          await SecureStore.setItemAsync(STORAGE_KEYS.ONBOARDING_COMPLETED, "false");
          destination = "screens/welcome/beforeyoustart1";
        }
      }
      if (!mountedRef.current) return;
      if (!hasAnsweredCrashReportingPrompt()) {
        router.replace({
          pathname: "/screens/welcome/crash-reporting",
          params: { next: destination },
        } as Href);
      } else {
        router.replace(destination as Href);
      }
    } catch {
      if (mountedRef.current) {
        showError(t("verifyError"));
        setOtp(emptyCode());
      }
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setIsLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (pendingRef.current || countdownRef.current > 0) return;
    pendingRef.current = true;
    setIsResending(true);
    setOtp(emptyCode());
    startCountdown();
    try {
      await requestSmsCode(phoneNumber);
      if (mountedRef.current) showSuccess(t("newCodeSent"));
    } catch {
      stopCountdown();
      countdownRef.current = 0;
      if (mountedRef.current) {
        setCountdownSeconds(0);
        showError(t("resendError"));
      }
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setIsResending(false);
    }
  };

  return (
    <AccessCode
      language={settings.language}
      phone={phoneNumber}
      otp={otp}
      onCodeChange={handleCodeChange}
      countdownSeconds={countdownSeconds}
      loading={isLoading}
      resending={isResending}
      autoFocus
      onVerify={() => { void handleVerify(); }}
      onResend={() => { void handleResendCode(); }}
      onBack={() => { if (!pendingRef.current) router.back(); }}
    />
  );
}
