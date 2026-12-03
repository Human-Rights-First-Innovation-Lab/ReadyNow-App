import React, { useRef, useState } from "react";
import { Keyboard } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { PhoneEntry } from "../components/account/PhoneEntry";
import { requestSmsCode } from "./utils/auth-service";
import { formatPhoneNumberForAuth0 } from "./utils/auth-config";
import { useModal } from "./context/ModalContext";
import { useAppSettings } from "./utils/app-settings";
import { usePageTranslation } from "./translations";

export default function PhoneAuthScreen() {
  const router = useRouter();
  const { showError } = useModal();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string | string[] }>();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("createaccount", settings.language);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const submitting = useRef(false);

  const handleContinue = async () => {
    if (submitting.current) return;
    if (phoneNumber.length !== 10) {
      showError(t("errorMessage"));
      return;
    }

    submitting.current = true;
    setIsLoading(true);
    Keyboard.dismiss();
    try {
      const nextReturnTo = Array.isArray(returnTo) ? returnTo[0] ?? "" : returnTo ?? "";
      // Preserve the existing reviewer path and its OTP parameters.
      if (phoneNumber === "5555551234") {
        router.push({
          pathname: "/otp-verification",
          params: { phoneNumber: "+15555551234", returnTo: nextReturnTo, reviewerMode: "true" },
        });
        return;
      }

      await requestSmsCode(phoneNumber);
      router.push({
        pathname: "/otp-verification",
        params: { phoneNumber: formatPhoneNumberForAuth0(phoneNumber), returnTo: nextReturnTo },
      });
    } catch (error) {
      console.error("Error sending OTP:", error);
      showError(t("errorMessage2"));
    } finally {
      submitting.current = false;
      setIsLoading(false);
    }
  };

  return (
    <PhoneEntry
      mode="login"
      language={settings.language}
      phoneNumber={phoneNumber}
      isLoading={isLoading}
      onPhoneChange={(text) => {
        if (!submitting.current) setPhoneNumber(text.replace(/\D/g, "").slice(0, 10));
      }}
      onContinue={handleContinue}
      onBack={() => router.back()}
    />
  );
}
