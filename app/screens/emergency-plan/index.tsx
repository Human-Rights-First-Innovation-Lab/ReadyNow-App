import React from "react";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { AccountHowItWorks } from "../../../components/account/AccountHowItWorks";
import { useAppSettings } from "../../utils/app-settings";

/** Preserve account/plan entry destinations while updating the introduction. */
export default function EmergencyPlanIntro() {
  const router = useRouter();
  const { fromWipe } = useLocalSearchParams<{ fromWipe?: string }>();
  const { settings } = useAppSettings();
  return <>
    <Stack.Screen options={{ gestureEnabled: fromWipe !== "true" }} />
    <AccountHowItWorks language={settings.language} onStart={() => router.push("/screens/welcome/beforeyoustart1")}
      onMainMenu={() => router.replace("/main")} />
  </>;
}
