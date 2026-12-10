import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, AppState, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import * as LocalAuthentication from "expo-local-authentication";
import { useAuth } from "../../app/utils/use-auth";
import { useAppSettings } from "../../app/utils/app-settings";
import { usePageTranslation } from "../../app/translations";
import { authenticateWithDeviceLock } from "../../app/utils/encryption-utils";
import {
  BasicPlanSessionError, getCurrentBasicPlanAccess, hasBasicPlanReauthentication,
  invalidateBasicPlanAccess,
} from "../../lib/plan/basic-plan-access";
import { loadOwnedBasicPlanDraft } from "../../lib/plan/owned-basic-plan-store";
import type { BasicPlanAccess, OwnedBasicPlanDraftLoadResult } from "../../lib/plan/owned-basic-plan-store";
import { ActionButton, readyTheme } from "../ui";
import { BasicPlanShell } from "./BasicPlanShell";
import { SensitiveContentPrivacyContext } from "../ui/SensitiveContentPrivacy";

type VisibleDraftResult = Exclude<OwnedBasicPlanDraftLoadResult, { status: "empty" }> | { status: "empty" };
interface BasicPlanAccessContextValue {
  access: BasicPlanAccess;
  result: VisibleDraftResult;
  reload: () => void;
  withNativeInteraction: <T>(operation: (assertInteractionCurrent: () => void) => Promise<T>) => Promise<T>;
}
const BasicPlanAccessContext = createContext<BasicPlanAccessContextValue | null>(null);
export const useBasicPlanAccess = (): BasicPlanAccessContextValue => {
  const value = useContext(BasicPlanAccessContext);
  if (!value) throw new Error("Basic Plan access is unavailable.");
  return value;
};

/** Gate the entire nested route before it reads or renders questionnaire data. */
export function BasicPlanAccessProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const auth = useAuth();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("basic-plan", settings.language);
  const [state, setState] = useState<
    | { status: "loading" | "error" }
    | { status: "ready"; access: BasicPlanAccess; result: VisibleDraftResult }
  >({ status: "loading" });
  const [privacyCovered, setPrivacyCovered] = useState(false);
  const authRef = useRef(auth);
  authRef.current = auth;
  const focused = useRef(false);
  const request = useRef(0);
  const unlocking = useRef(false);
  const appActive = useRef(AppState.currentState === "active");
  const nativePrompt = useRef<number | null>(null);
  const actuallyActive = useRef(AppState.currentState === "active");
  const foregroundWaiters = useRef(new Set<() => void>());
  const notifyForeground = useCallback(() => { for (const notify of [...foregroundWaiters.current]) notify(); }, []);

  const unlock = useCallback(async () => {
    if (!focused.current || authRef.current.isLoading || !appActive.current) return;
    const generation = ++request.current;
    setState({ status: "loading" });
    unlocking.current = true;
    const isCurrent = () => focused.current && generation === request.current && appActive.current;
    try {
      const currentAuth = authRef.current;
      if (!currentAuth.isLoggedIn || !currentAuth.user?.userId) {
        if (isCurrent()) router.replace({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
        return;
      }
      const access = await getCurrentBasicPlanAccess();
      if (!isCurrent()) return;
      if (!access || access.accountId !== authRef.current.user?.userId) {
        router.replace({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
        return;
      }
      const guardedAccess: BasicPlanAccess = {
        accountId: access.accountId,
        assertCurrent: () => {
          access.assertCurrent();
          if (!isCurrent() || !authRef.current.isLoggedIn || authRef.current.user?.userId !== access.accountId) {
            throw new BasicPlanSessionError();
          }
        },
      };
      const enrolled = await LocalAuthentication.getEnrolledLevelAsync();
      guardedAccess.assertCurrent();
      if (enrolled > LocalAuthentication.SecurityLevel.NONE) {
        nativePrompt.current = generation;
        let unlocked: boolean;
        try {
          unlocked = await authenticateWithDeviceLock();
        } finally {
          if (nativePrompt.current === generation) nativePrompt.current = null;
        }
        guardedAccess.assertCurrent();
        // Some native bridges resolve the prompt before the foreground event.
        // Keep the data hidden and do not even read it until that event arrives.
        if (unlocked && !actuallyActive.current) {
          await new Promise<void>((resolve, reject) => {
            const notify = () => {
              try {
                guardedAccess.assertCurrent();
                if (!actuallyActive.current) return;
                foregroundWaiters.current.delete(notify);
                resolve();
              } catch (error) {
                foregroundWaiters.current.delete(notify);
                reject(error);
              }
            };
            foregroundWaiters.current.add(notify);
            notify();
          });
        }
        guardedAccess.assertCurrent();
        if (!unlocked) { setState({ status: "error" }); return; }
      } else if (!hasBasicPlanReauthentication(access)) {
        router.replace({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
        return;
      }
      const result = await loadOwnedBasicPlanDraft(guardedAccess);
      guardedAccess.assertCurrent();
      setState({ status: "ready", access: guardedAccess, result });
    } catch {
      if (isCurrent()) setState({ status: "error" });
    } finally {
      if (generation === request.current) unlocking.current = false;
    }
  }, [router]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (!auth.isLoading && (!auth.isLoggedIn || !auth.user?.userId)) {
      setState({ status: "loading" });
      router.replace({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
    } else {
      void unlock();
    }
    return () => {
      focused.current = false;
      request.current++;
      invalidateBasicPlanAccess();
      notifyForeground();
      setState({ status: "loading" });
    };
  }, [unlock, notifyForeground, router, auth.isLoading, auth.isLoggedIn, auth.user?.userId]));

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      actuallyActive.current = next === "active";
      // A native unlock prompt may briefly make the app inactive. It is already
      // hidden then; do not invalidate that prompt's own pending operation.
      if (next === "inactive" && nativePrompt.current !== null) { setPrivacyCovered(true); return; }
      if (next === "active" && nativePrompt.current !== null) { setPrivacyCovered(false); notifyForeground(); return; }
      const wasActive = appActive.current;
      appActive.current = next === "active";
      if (next === "active") setPrivacyCovered(false);
      if (next === "active" && wasActive) { notifyForeground(); return; }
      if (next !== "active") {
        nativePrompt.current = null;
        request.current++;
        invalidateBasicPlanAccess();
        notifyForeground();
        setState({ status: "loading" });
      } else if (!unlocking.current) {
        void unlock();
      } else {
        // A backgrounded request was invalidated and cannot reveal its result.
        unlocking.current = false;
        void unlock();
      }
    });
    return () => subscription.remove();
  }, [unlock, notifyForeground]);

  const exposedAccess = useMemo<BasicPlanAccess | null>(() => state.status === "ready" ? {
    accountId: state.access.accountId,
    assertCurrent: () => {
      state.access.assertCurrent();
      if (!actuallyActive.current) throw new BasicPlanSessionError();
    },
  } : null, [state]);
  const withNativeInteraction = useCallback(async <T,>(operation: (guard: () => void) => Promise<T>): Promise<T> => {
    if (state.status !== "ready" || !actuallyActive.current || nativePrompt.current !== null) throw new BasicPlanSessionError();
    state.access.assertCurrent();
    const generation = request.current;
    const guard = () => {
      state.access.assertCurrent();
      if (generation !== request.current || !focused.current) throw new BasicPlanSessionError();
    };
    nativePrompt.current = generation;
    try {
      // Keep the lease until foreground even when a native picker rejects.
      // Otherwise a parent render could discard the covered, unsaved form.
      let outcome: { ok: true; value: T } | { ok: false; error: unknown };
      try { outcome = { ok: true, value: await operation(guard) }; }
      catch (error) { outcome = { ok: false, error }; }
      guard();
      if (!actuallyActive.current) await new Promise<void>((resolve, reject) => {
        const notify = () => {
          try {
            guard();
            if (!actuallyActive.current) return;
            foregroundWaiters.current.delete(notify);
            resolve();
          } catch (error) {
            foregroundWaiters.current.delete(notify);
            reject(error);
          }
        };
        foregroundWaiters.current.add(notify);
        notify();
      });
      guard();
      if (!outcome.ok) throw outcome.error;
      return outcome.value;
    } finally {
      if (nativePrompt.current === generation) nativePrompt.current = null;
      if (actuallyActive.current && generation === request.current) setPrivacyCovered(false);
    }
  }, [state]);

  const reveal = state.status === "ready" && !auth.isLoading && auth.isLoggedIn &&
    state.access.accountId === auth.user?.userId && (actuallyActive.current || nativePrompt.current === request.current);
  if (reveal && state.status === "ready" && exposedAccess) {
    return <BasicPlanAccessContext.Provider value={{ access: exposedAccess, result: state.result, reload: () => { void unlock(); }, withNativeInteraction }}>
      <SensitiveContentPrivacyContext.Provider value={{ covered: privacyCovered, label: t("loading") }}>
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1, opacity: privacyCovered ? 0 : 1 }} pointerEvents={privacyCovered ? "none" : "auto"}
          accessibilityElementsHidden={privacyCovered} importantForAccessibility={privacyCovered ? "no-hide-descendants" : "auto"}>
          {children}
        </View>
        {privacyCovered && <View testID="basic-plan-privacy-cover" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, justifyContent: "center", backgroundColor: readyTheme.colors.background }}>
          <ActivityIndicator color={readyTheme.colors.primary} /><Text className="mt-4 text-center font-ready text-ready-body text-ready-ink">{t("loading")}</Text>
        </View>}
      </View>
      </SensitiveContentPrivacyContext.Provider>
    </BasicPlanAccessContext.Provider>;
  }
  return <BasicPlanShell language={settings.language} step="owner" onNavigate={(tab) => {
    if (tab === "plan" || tab === "alert") { router.replace("/screens/emergency-plan"); return; }
    router.replace({ pathname: "/main", params: { tab, fromBasicPlan: "true" } });
  }} footer={state.status === "error" ? <ActionButton label={t("retry")} onPress={() => { void unlock(); }} /> : undefined}>
    <View className="py-6">
      {state.status === "error"
        ? <><Text accessibilityRole="header" className="mb-3 font-ready-bold text-ready-heading text-ready-ink">{t("draftBlockedTitle")}</Text>
          <Text accessibilityRole="alert" className="font-ready text-ready-body text-ready-ink">{t("draftBlockedBody")}</Text></>
        : <><ActivityIndicator color={readyTheme.colors.primary} /><Text className="mt-4 text-center font-ready text-ready-body text-ready-ink">{t("loading")}</Text></>}
    </View>
  </BasicPlanShell>;
}
