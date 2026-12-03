import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, readyTheme } from "../ui";
import { AccountScreen, accountCopyStyle } from "./AccountScreen";

/** Post-account introduction; callers choose existing plan/menu destinations. */
export function AccountHowItWorks({ language, onStart, onMainMenu }: { language: AppLanguage; onStart: () => void; onMainMenu: () => void }) {
  const { t } = usePageTranslation("design-kit", language);
  const { t: topic } = usePageTranslation("additional-topics", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  return <AccountScreen isRTL={isRTL} contentTop={12} footer={<View>
    <ActionButton label={t("startBasicPlan")} corner="square" onPress={onStart} />
    <ActionButton label={t("mainMenuAction")} variant="text" onPress={onMainMenu} />
  </View>}>
    <Text style={accountCopyStyle(isRTL)} className="mb-3 font-ready-bold text-xs uppercase tracking-wider text-ready-primary">{t("letUsGetStarted")}</Text>
    <Text accessibilityRole="header" style={accountCopyStyle(isRTL)} className="mb-3 font-ready-bold text-[28px] leading-9 text-ready-ink">{t("howItWorksTitle")}</Text>
    <Text style={accountCopyStyle(isRTL)} className="mb-4 font-ready text-base leading-6 text-ready-muted">{t("aboutBody")}</Text>
    <View className="mb-5 flex-row justify-between border-b border-ready-ink pb-2">
      <Text style={accountCopyStyle(isRTL)} className="font-ready-bold text-xs uppercase text-ready-ink">{t("basicPlanTitle")}</Text>
      <Text style={accountCopyStyle(isRTL)} className="font-ready-bold text-xs text-ready-ink">{t("basicPlanDuration")}</Text>
    </View>
    {([
      ["personalMessageTitle", "personalMessageDescription", "chatbox-outline"],
      ["legalMessageTitle", "legalMessageDescription", "document-text-outline"],
    ] as const).map(([title, body, icon]) => <View key={title} className="mb-3 flex-row items-center rounded-ready-field border border-ready-border bg-ready-tonal p-4">
      <View className="h-14 w-14 items-center justify-center rounded bg-white"><Ionicons name={icon} size={32} color={readyTheme.colors.primary} accessible={false} /></View>
      <View className="mx-3 flex-1">
        <Text style={accountCopyStyle(isRTL)} className="font-ready-medium text-base leading-6 text-ready-ink">{t(title)}</Text>
        <Text style={accountCopyStyle(isRTL)} className="font-ready text-sm leading-5 text-ready-muted">{t(body)}</Text>
      </View>
    </View>)}
    <Text style={accountCopyStyle(isRTL)} className="mt-2 mb-3 font-ready-bold text-xs uppercase text-ready-ink">{t("addLaterTitle")}</Text>
    <View className="mb-5 flex-row flex-wrap" style={{ gap: 8 }}>
      {(["childCare", "petCare", "elderlyCare", "workAbsences"] as const).map(key => <View key={key} className="min-h-[34px] justify-center rounded-ready-field border border-ready-ink px-3 py-1">
        <Text style={accountCopyStyle(isRTL)} className="font-ready text-xs text-ready-ink">{topic(key)}</Text>
      </View>)}
    </View>
    <View className="flex-row items-center rounded-ready-field bg-ready-tonal p-4">
      <Ionicons name="checkbox-outline" size={24} color={readyTheme.colors.success} accessible={false} />
      <Text style={accountCopyStyle(isRTL)} className="mx-3 flex-1 font-ready text-sm leading-5 text-ready-muted">{t("progressSaved")}</Text>
    </View>
  </AccountScreen>;
}
