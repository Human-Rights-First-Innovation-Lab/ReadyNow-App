import { Ionicons } from "@expo/vector-icons";
import React, { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, Sheet, readyTheme } from "../ui";
import { AccountScreen, accountCopyStyle } from "./AccountScreen";

/** Safety overview and a synthetic message sample; neither sends or loads a plan. */
export function AccountSafety({ language, onContinue, onBack }: { language: AppLanguage; onContinue: () => void; onBack?: () => void }) {
  const { t } = usePageTranslation("account-flow", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const copyStyle = accountCopyStyle(isRTL);
  const [exampleVisible, setExampleVisible] = useState(false);
  const exampleOpener = useRef<View>(null);
  return <AccountScreen isRTL={isRTL} onBack={onBack} backLabel={t("back")}
    footer={<ActionButton label={t("continue")} corner="square" onPress={onContinue} />}>
    <Text accessibilityRole="header" style={copyStyle} className={`mb-3 font-ready-bold text-[28px] leading-9 text-ready-ink ${alignment}`}>{t("safetyTitle")}</Text>
    <Text style={copyStyle} className={`mb-6 font-ready text-base leading-6 text-ready-ink ${alignment}`}>{t("safetyIntro")}</Text>
    <Text style={copyStyle} className={`font-ready text-base leading-6 text-ready-ink ${alignment}`}>{t("safetyLead")}</Text>
    {(["safetyLovedOnes", "safetyCare", "safetyLegal", "safetyDocuments", "safetyMore"] as const).map(key => (
      <View key={key} className="flex-row">
        <Text accessible={false} className="mx-2 font-ready text-base leading-6 text-ready-ink">•</Text>
        <Text style={copyStyle} className={`flex-1 font-ready text-base leading-6 text-ready-ink ${alignment}`}>{t(key)}</Text>
      </View>
    ))}
    <Text style={copyStyle} className={`mt-6 font-ready text-base leading-6 text-ready-ink ${alignment}`}>{t("safetyBody")}</Text>
    <Pressable ref={exampleOpener} accessibilityRole="button" accessibilityLabel={t("exampleAction")} onPress={() => setExampleVisible(true)} className="min-h-ready-touch flex-row items-center">
      <Ionicons name="information-circle-outline" size={20} color={readyTheme.colors.primary} accessible={false} />
      <Text style={copyStyle} className={`mx-1 flex-1 font-ready-bold text-sm leading-5 text-ready-link underline ${alignment}`}>{t("exampleAction")}</Text>
    </Pressable>
    <Sheet visible={exampleVisible} onClose={() => setExampleVisible(false)} title={t("exampleTitle")} closeLabel={t("close")}
      openerRef={exampleOpener} isRTL={isRTL} corner="square" largeTitle expanded>
      <Text style={copyStyle} className={`mb-4 font-ready text-sm leading-5 text-ready-muted ${alignment}`}>{t("exampleBody")}</Text>
      <View className="rounded-3xl bg-ready-success p-5"><Text style={copyStyle} className={`font-ready text-sm leading-5 text-white ${alignment}`}>{t("exampleMessage")}</Text></View>
    </Sheet>
  </AccountScreen>;
}
