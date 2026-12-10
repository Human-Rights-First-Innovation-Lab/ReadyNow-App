import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";

import "../global.css";
import { useAuth } from "./utils/use-auth";
import { useAppSettings } from "./utils/app-settings";
import { BasicPlanSessionError, getBasicPlanSessionGeneration, isBasicPlanAccessTransitionPending } from "../lib/plan/basic-plan-access-fence";
import { resolveStoredPlanEntry } from "../lib/plan/plan-entry-store";
import copy from "./translations/plan-entry.json";

export default function Index() {
  const router = useRouter();
  const { isLoading, checkAuthStatus } = useAuth();
  const { settings } = useAppSettings();
  const text = copy[settings.language as keyof typeof copy] ?? copy.en;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const initialized = useRef(false);
  // AuthProvider recreates this function as its loading state changes. Keep
  // that state change from starting another initialization or cancelling one.
  const checkAuth = useRef(checkAuthStatus);
  const navigation = useRef(router);
  checkAuth.current = checkAuthStatus;
  navigation.current = router;
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (isLoading || pending.current || initialized.current || failed) return;
    pending.current = true;
    void (async () => {
      try {
        const sessionGeneration = getBasicPlanSessionGeneration();
        const assertSession = () => {
          if (isBasicPlanAccessTransitionPending() || sessionGeneration !== getBasicPlanSessionGeneration()) throw new BasicPlanSessionError();
        };
        assertSession();
        // The awaited result is authoritative; the context captured at render
        // can still contain the previous account's logged-in state.
        const authenticated = await checkAuth.current();
        assertSession();
        const destination = await resolveStoredPlanEntry({ authenticated });
        assertSession();
        if (!mounted.current) return;
        navigation.current.replace(destination as Href);
        initialized.current = true;
      } catch {
        // A failed read is not evidence of a new user. Keep the record intact
        // and offer recovery instead of sending the user into account setup.
        if (mounted.current) setFailed(true);
      } finally {
        pending.current = false;
      }
    })();
  }, [isLoading, attempt, failed]);

  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      {failed ? <>
        <Text accessibilityRole="alert" className="mb-4 text-center text-lg">{text.error}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={text.retry}
          onPress={() => { setFailed(false); setAttempt(value => value + 1); }}>
          <Text className="text-lg text-primary">{text.retry}</Text>
        </Pressable>
      </> : <ActivityIndicator testID="startup-loading" size="large" color="#5B65E9" />}
    </View>
  );
}
