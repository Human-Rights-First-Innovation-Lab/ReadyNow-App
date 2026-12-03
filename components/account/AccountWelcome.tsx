import { Ionicons } from "@expo/vector-icons";
import React, { useRef, useState } from "react";
import { Image, Pressable, Text, useWindowDimensions, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, ChoiceGroup, Sheet, readyTheme } from "../ui";
import { AccountScreen, accountCopyStyle } from "./AccountScreen";

interface AccountWelcomeProps {
  language: AppLanguage;
  onLanguageChange: (language: AppLanguage) => void;
  onContinue: () => void;
  changingLanguage?: boolean;
  error?: string;
}
const languages = [["en", "englishLabel"], ["es", "spanishLabel"], ["kr", "koreanLabel"], ["fr", "frenchLabel"], ["ht", "creoleLabel"], ["zh", "chineseLabel"], ["ar", "arabicLabel"], ["dr", "dariLabel"], ["ps", "pashtoLabel"]] as const;

/** Account entry visuals; the caller owns language persistence. */
export function AccountWelcome({ language, onLanguageChange, onContinue, changingLanguage = false, error }: AccountWelcomeProps) {
  const { t } = usePageTranslation("design-kit", language);
  const { t: welcome } = usePageTranslation("welcome", language);
  const { height, width } = useWindowDimensions();
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const [showLanguages, setShowLanguages] = useState(false);
  const languageOpener = useRef<View>(null);
  const languageKey = languages.find(([code]) => code === language)?.[1] ?? "englishLabel";
  return <AccountScreen isRTL={isRTL} gutter={40} contentTop={0} footer={
    <ActionButton label={welcome("continue")} corner="square" onPress={onContinue} disabled={changingLanguage} />
  }>
    <Image source={require("../../assets/images/design-preview/welcome-branding.png")} accessibilityLabel={welcome("readyNow")}
      style={{ width: 197.43, height: 126.19 }} resizeMode="contain" />
    <Image source={require("../../assets/images/design-preview/welcome-butterflies.png")} accessible={false}
      style={{ width: Math.min(351, width - 39), height: Math.min(321, height * 0.38), marginTop: -28 }} resizeMode="contain" />
    <Text style={accountCopyStyle(isRTL)} className={`mt-6 font-ready text-[28px] leading-[40px] text-black ${isRTL ? "text-right" : "text-left"}`}>
      {language === "en" ? <>{t("welcomeBody").split("one-click")[0]}<Text className="font-ready-bold">one-click</Text>{t("welcomeBody").split("one-click")[1]}</> : t("welcomeBody")}
    </Text>
    <View className="mt-4">
      <Text style={accountCopyStyle(isRTL)} className={`mb-1 font-ready text-xs text-ready-muted ${isRTL ? "text-right" : "text-left"}`}>{t("selectLanguageLabel")}</Text>
      <Pressable ref={languageOpener} accessibilityRole="button" accessibilityLabel={`${t("languageLabel")}: ${welcome(languageKey)}`}
        disabled={changingLanguage} accessibilityState={{ expanded: showLanguages, disabled: changingLanguage }} onPress={() => setShowLanguages(true)}
        className="min-h-[52px] flex-row items-center justify-between rounded-ready-field border border-ready-primary px-4">
        <Text className="font-ready text-base text-ready-ink">{welcome(languageKey)}</Text>
        <Ionicons name="chevron-down" size={20} color={readyTheme.colors.muted} accessible={false} />
      </Pressable>
      {error && <Text style={accountCopyStyle(isRTL)} accessibilityLiveRegion="polite" className={`mt-2 font-ready text-sm text-ready-error ${isRTL ? "text-right" : "text-left"}`}>{error}</Text>}
    </View>
    <Sheet visible={showLanguages} onClose={() => setShowLanguages(false)} title={t("languageLabel")} closeLabel={t("close")} openerRef={languageOpener} isRTL={isRTL}>
      <ChoiceGroup label={t("languageLabel")} options={languages.map(([value, key]) => ({ value, label: welcome(key) }))}
        value={language} disabled={changingLanguage} onChange={value => { setShowLanguages(false); onLanguageChange(value); }} isRTL={isRTL} />
    </Sheet>
  </AccountScreen>;
}
