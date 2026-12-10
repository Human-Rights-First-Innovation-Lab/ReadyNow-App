import React, { useRef, useState } from "react";
import { Keyboard } from "react-native";
import { useRouter } from "expo-router";
import { PhoneEntry } from "../../../components/account/PhoneEntry";
import { useAuth } from "../../utils/use-auth";
import { formatPhoneNumberForAuth0 } from "../../utils/auth-config";
import { CustomModal } from "../../components/CustomModal";
import { useAppSettings } from "../../utils/app-settings";
import { usePageTranslation } from "../../translations";

export default function CreateAccountScreen() {
  const router = useRouter();
  const { login } = useAuth();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("createaccount", settings.language);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const handleContinue = async () => {
    if (submitting.current) return;
    if (phoneNumber.length !== 10) {
      setError({ title: t("errorTitle"), message: t("errorMessage") });
      return;
    }

    submitting.current = true;
    setIsLoading(true);
    Keyboard.dismiss();
    try {
      // Preserve the existing reviewer path and its OTP parameters.
      if (phoneNumber === "5555551234") {
        router.push({
          pathname: "/otp-verification",
          params: { phoneNumber: "+15555551234", reviewerMode: "true" },
        });
        return;
      }

      const success = await login(phoneNumber);
      if (!success) throw new Error("Failed to send verification code");
      router.push({
        pathname: "/otp-verification",
        params: { phoneNumber: formatPhoneNumberForAuth0(phoneNumber) },
      });
    } catch (error) {
      console.error("Error sending OTP:", error);
      setError({ title: t("errorTitle2"), message: t("errorMessage2") });
    } finally {
      submitting.current = false;
      setIsLoading(false);
    }
  };

  return (
    <>
      <PhoneEntry
        language={settings.language}
        phoneNumber={phoneNumber}
        isLoading={isLoading}
        onPhoneChange={(text) => {
          if (!submitting.current) setPhoneNumber(text.replace(/\D/g, "").slice(0, 10));
        }}
        onContinue={handleContinue}
        onBack={() => router.back()}
        onLogin={() => router.push("/phone-auth")}
      />
      <CustomModal
        visible={error !== null}
        title={error?.title ?? ""}
        message={error?.message ?? ""}
        onClose={() => setError(null)}
        buttons={[{ text: t("ok"), onPress: () => setError(null), type: "primary" }]}
      />
    </>
  );
}
