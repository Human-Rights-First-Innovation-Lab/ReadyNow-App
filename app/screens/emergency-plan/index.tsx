import React, { useEffect, useRef } from "react";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { AccountHowItWorks } from "../../../components/account/AccountHowItWorks";
import { resolveStoredPlanEntry } from "../../../lib/plan/plan-entry-store";
import { PLAN_ENTRY_DESTINATIONS } from "../../../lib/plan/plan-entry";
import { BasicPlanSessionError, getBasicPlanSessionGeneration, isBasicPlanAccessTransitionPending } from "../../../lib/plan/basic-plan-access-fence";
import { useModal } from "../../context/ModalContext";
import { usePageTranslation } from "../../translations";
import { useAppSettings } from "../../utils/app-settings";
import { useAuth } from "../../utils/use-auth";

/** Preserve account/plan entry destinations while updating the introduction. */
export default function EmergencyPlanIntro() {
  const router = useRouter();
  const { fromWipe } = useLocalSearchParams<{ fromWipe?: string }>();
  const { settings } = useAppSettings();
  const { checkAuthStatus } = useAuth();
  const { showError } = useModal();
  const { t } = usePageTranslation("review", settings.language);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const withEntryCheck = async (action: (assertEntryCurrent: () => void) => Promise<void>) => {
    if (pending.current || isBasicPlanAccessTransitionPending()) return;
    pending.current = true;
    const sessionGeneration = getBasicPlanSessionGeneration();
    const entryIsCurrent = () => mounted.current && !isBasicPlanAccessTransitionPending()
      && sessionGeneration === getBasicPlanSessionGeneration();
    const assertEntryCurrent = () => { if (!entryIsCurrent()) throw new BasicPlanSessionError(); };
    try {
      const authenticated = await checkAuthStatus();
      assertEntryCurrent();
      if (!authenticated) {
        router.replace({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
        return;
      }
      await action(assertEntryCurrent);
    } catch {
      if (entryIsCurrent()) showError(t("errorLoading"));
    } finally {
      pending.current = false;
    }
  };

  const handleStart = () => withEntryCheck(async (assertEntryCurrent) => {
    const destination = await resolveStoredPlanEntry({ authenticated: true });
    assertEntryCurrent();
    if (destination === PLAN_ENTRY_DESTINATIONS.introduction) {
      router.push("/screens/welcome/beforeyoustart1");
      return;
    }
    router.replace(destination === "main" ? "/main" : destination);
  });

  const handleMainMenu = () => withEntryCheck(async (assertEntryCurrent) => {
    // Failure to read completion must stay on a public tab, never expose Alert.
    let completed = false;
    try { completed = await SecureStore.getItemAsync("emergency_plan_completed") === "true"; }
    catch { assertEntryCurrent(); showError(t("errorLoading")); }
    assertEntryCurrent();
    if (completed) router.replace("/main");
    else router.replace({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
  });

  return <>
    <Stack.Screen options={{ gestureEnabled: fromWipe !== "true" }} />
    <AccountHowItWorks language={settings.language} onStart={handleStart} onMainMenu={handleMainMenu} />
  </>;
}
