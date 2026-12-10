import React from "react";
import { useRouter } from "expo-router";
import { AccountSafety } from "../../../components/account/AccountSafety";
import { useAppSettings } from "../../utils/app-settings";

export default function AboutAlertButton() {
  const router = useRouter();
  const { settings } = useAppSettings();
  return <AccountSafety language={settings.language} onBack={() => router.back()} onContinue={() => router.push("/screens/welcome/createaccount")} />;
}
