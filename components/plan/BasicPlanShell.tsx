import React from "react";
import type { ReactNode } from "react";
import { Ionicons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { getTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { getBasicPlanStepSection } from "../../lib/plan/basic-plan-steps";
import type { BasicPlanStep } from "../../types/basic-plan";
import { ProgressHeader, readyTheme } from "../ui";

export type BasicPlanNavigationTab = "alert" | "plan" | "faq" | "settings";

export interface BasicPlanShellProps {
  language: AppLanguage;
  step: BasicPlanStep;
  children: ReactNode;
  footer?: ReactNode;
  onBack?: () => void;
  onNavigate: (tab: BasicPlanNavigationTab) => void;
  progress?: { sectionIndex: number; sectionProgress: number };
}

const navigation: { tab: BasicPlanNavigationTab; key: "navAlert" | "navPlan" | "navFaq" | "navSettings"; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
  { tab: "alert", key: "navAlert", icon: "alert-circle-outline" },
  { tab: "plan", key: "navPlan", icon: "document-text-outline" },
  { tab: "faq", key: "navFaq", icon: "help-circle-outline" },
  { tab: "settings", key: "navSettings", icon: "settings-outline" },
];

/** Basic-specific composition leaves existing account screen layouts intact. */
export function BasicPlanShell({ language, step, children, footer, onBack, onNavigate, progress }: BasicPlanShellProps) {
  const { fontScale } = useWindowDimensions();
  // Fixed chrome can consume the entire native viewport at Dynamic Type sizes.
  // One natural-height scroll keeps every control reachable without capping the
  // user's font size. Height alone is deliberately excluded: Android keyboard
  // resize must not switch layouts and remount a focused form mid-entry.
  const largeTextLayout = fontScale >= 1.5;
  const [fontsLoaded, fontError] = useFonts({
    ReadyRobotoRegular: require("../../assets/fonts/ready/Roboto-Regular.ttf"),
    ReadyRobotoMedium: require("../../assets/fonts/ready/Roboto-Medium.ttf"),
    ReadyRobotoBold: require("../../assets/fonts/ready/Roboto-Bold.ttf"),
    ReadyInterBold: require("../../assets/fonts/ready/Inter-Bold.ttf"),
  });
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const t = (key: Parameters<typeof getTranslation<"basic-plan">>[2]) => getTranslation("basic-plan", language, key);
  const sectionSteps = ["myInfoSection", "medicalSection", "messageSection", "legalSection"] as const;
  if (!fontsLoaded && !fontError) return (
    <SafeAreaView className="flex-1 items-center justify-center bg-ready-background" style={{ direction: isRTL ? "rtl" : "ltr" }}
      accessibilityLabel={t("loading")} accessibilityState={{ busy: true }} testID="basic-plan-loading">
      <ActivityIndicator color={readyTheme.colors.primary} accessible={false} />
      <Text accessibilityLiveRegion="polite" className="mt-3 text-center text-ready-body text-ready-ink">{t("loading")}</Text>
    </SafeAreaView>
  );
  const header = <View style={{ paddingHorizontal: 32, paddingTop: 16, flexShrink: 0 }}>
    <ProgressHeader title={t("title")} steps={sectionSteps.map(t)} currentStep={progress?.sectionIndex ?? getBasicPlanStepSection(step)}
      currentStepProgress={progress?.sectionProgress ?? 0} onBack={onBack} backLabel={t("back")} isRTL={isRTL}
      labelLayout={largeTextLayout ? "stacked" : "row"} />
  </View>;
  const bottomNavigation = <View accessibilityRole="tablist"
    className={`border-t border-ready-border px-2 pt-2 pb-1 ${largeTextLayout ? "flex-col" : "flex-row"}`}
    style={{ flexShrink: 0 }} testID="basic-plan-navigation">
    {navigation.map(({ tab, key, icon }) => (
      <Pressable key={tab} accessibilityRole="tab" accessibilityLabel={getTranslation("main", language, key)}
        accessibilityState={{ selected: tab === "plan" }} aria-selected={tab === "plan"} onPress={() => onNavigate(tab)} testID={`basic-plan-nav-${tab}`}
        className={`min-h-ready-touch items-center justify-center rounded-xl px-1 py-2 ${largeTextLayout ? "flex-row" : "flex-1"} ${tab === "plan" ? "bg-ready-tonal" : ""}`}>
        <Ionicons name={icon} size={24} color={readyTheme.colors.primary} accessible={false} />
        <Text style={largeTextLayout ? { flex: 1, flexShrink: 1, paddingHorizontal: 12, textAlign: isRTL ? "right" : "left" } : { width: "100%", flexShrink: 1 }}
          className="text-center font-ready-medium text-ready-caption text-ready-primary">{getTranslation("main", language, key)}</Text>
      </Pressable>
    ))}
  </View>;
  return (
    <SafeAreaView className="flex-1 bg-ready-background" style={{ direction: isRTL ? "rtl" : "ltr" }} testID="basic-plan-shell">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
        {largeTextLayout ? <ScrollView key={step} className="flex-1" contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} testID="basic-plan-content">
          {header}
          <View style={{ paddingHorizontal: 32, paddingBottom: 24, flexShrink: 0 }}>{children}</View>
          {footer && <View testID="basic-plan-actions" style={{ paddingHorizontal: 32, paddingVertical: 16, flexShrink: 0 }}>{footer}</View>}
          {bottomNavigation}
        </ScrollView> : <>
        {header}
        <ScrollView key={step} className="flex-1" contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 32, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} testID="basic-plan-content">
          {children}
        </ScrollView>
        {footer && <View testID="basic-plan-actions" style={{ maxHeight: "45%", flexShrink: 1 }}>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 32, paddingVertical: 16 }}
            keyboardShouldPersistTaps="handled" testID="basic-plan-action-scroll">{footer}</ScrollView>
        </View>}
        </>}
      </KeyboardAvoidingView>
      {!largeTextLayout && bottomNavigation}
    </SafeAreaView>
  );
}
