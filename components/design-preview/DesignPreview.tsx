import { Ionicons } from "@expo/vector-icons";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { useRef, useState } from "react";
import type { RefObject } from "react";
import { ActivityIndicator, Image, Pressable, Text, useWindowDimensions, View } from "react-native";

import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import {
  ActionButton,
  ChoiceGroup,
  Field,
  MenuCard,
  ProgressHeader,
  RecipientRow,
  Screen,
  Sheet,
  StatusBadge,
  readyTheme,
} from "../ui";

export type PreviewPage = "welcome" | "about" | "form" | "components";
type PreviewSheet = "language" | "privacy" | "notice" | null;
type Answer = "yes" | "no" | "unknown";

const languageKeys = [
  ["en", "englishLabel"],
  ["es", "spanishLabel"],
  ["kr", "koreanLabel"],
  ["fr", "frenchLabel"],
  ["ht", "creoleLabel"],
  ["zh", "chineseLabel"],
  ["ar", "arabicLabel"],
  ["dr", "dariLabel"],
  ["ps", "pashtoLabel"],
] as const;

/**
 * Synthetic M1 compositions only. No saved-plan, authentication, account,
 * notification, or delivery service is imported by this preview.
 */
export default function DesignPreview({ initialPage = "welcome", initialLanguage = "en", presentation: initialPresentation = false }: {
  initialPage?: PreviewPage;
  initialLanguage?: AppLanguage;
  /** Development-only screenshot mode; no saved state or functional route changes. */
  presentation?: boolean;
}) {
  const [fontsLoaded, fontError] = useFonts({
    ReadyRobotoRegular: require("../../assets/fonts/ready/Roboto-Regular.ttf"),
    ReadyRobotoMedium: require("../../assets/fonts/ready/Roboto-Medium.ttf"),
    ReadyRobotoBold: require("../../assets/fonts/ready/Roboto-Bold.ttf"),
    ReadyInterBold: require("../../assets/fonts/ready/Inter-Bold.ttf"),
  });
  const { height } = useWindowDimensions();
  // Static native images retain their intrinsic height when only width and
  // aspect ratio are styled. Bound illustrations to the viewport explicitly.
  const illustrationHeight = Math.min(220, height * 0.24);
  const [language, setLanguage] = useState<AppLanguage>(initialLanguage);
  const [presentation, setPresentation] = useState(initialPresentation);
  const [page, setPage] = useState<PreviewPage>(initialPage);
  const [sheet, setSheet] = useState<PreviewSheet>(null);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [formFinished, setFormFinished] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [selected, setSelected] = useState(false);
  const languageOpener = useRef<View>(null);
  const loginOpener = useRef<View>(null);
  const primaryOpener = useRef<View>(null);
  const secondaryOpener = useRef<View>(null);
  const privacyOpener = useRef<View>(null);
  const activeOpener = useRef<View>(null);
  const { t } = usePageTranslation("design-kit", language);
  const { t: languageText } = usePageTranslation("welcome", language);
  const { t: navigationText } = usePageTranslation("main", language);
  const { t: topicText } = usePageTranslation("additional-topics", language);
  const isRTL = language === "ar" || language === "dr" || language === "ps";
  const alignment = isRTL ? "self-stretch text-right" : "self-stretch text-left";
  const nameIsValid = firstName.trim().length > 0 && lastName.trim().length > 0;
  const selectedLanguageKey = languageKeys.find(([code]) => code === language)?.[1] ?? "englishLabel";
  const gutter = page === "welcome" ? 40 : 32;

  const openSheet = (nextSheet: Exclude<PreviewSheet, null>, opener: RefObject<View | null>) => {
    activeOpener.current = opener.current;
    setSheet(nextSheet);
  };

  const resetPreview = () => {
    setFirstName("");
    setMiddleName("");
    setLastName("");
    setFormFinished(false);
    setAnswer(null);
    setSelected(false);
    setPage("welcome");
  };

  const tabs = [
    { value: "welcome", label: t("welcomeTab") },
    { value: "about", label: t("aboutTab") },
    { value: "form", label: t("formTab") },
    { value: "components", label: t("componentsTab") },
  ] as const;

  const footer = (
    <View>
      {page === "welcome" && (
        <View>
          <ActionButton label={presentation ? t("continue") : t("getStarted")} corner="square" onPress={() => setPage("about")} />
          {!presentation && <ActionButton ref={loginOpener} label={t("login")} variant="text" onPress={() => openSheet("notice", loginOpener)} />}
        </View>
      )}
      {page === "about" && (
        <View>
          <ActionButton label={t("startBasicPlan")} corner="square" onPress={() => setPage("form")} />
          <ActionButton label={t("mainMenuAction")} variant="text" onPress={() => setPage("components")} />
        </View>
      )}
      {page === "form" && (
        <View>
          {!presentation && <Text className={`font-ready text-sm text-ready-muted ${alignment}`}>
            {formFinished ? t("previewComplete") : t("requiredName")}
          </Text>}
          <ActionButton
            label={formFinished ? t("resetPreview") : t("continue")}
            disabled={!nameIsValid}
            onPress={formFinished ? resetPreview : () => setFormFinished(true)}
          />
        </View>
      )}
      {page === "components" && (
        <ActionButton label={t("resetPreview")} variant="secondary" onPress={resetPreview} />
      )}
    </View>
  );

  if (!fontsLoaded && !fontError) {
    return <View className="flex-1 items-center justify-center bg-ready-background"><ActivityIndicator color={readyTheme.colors.primary} /></View>;
  }

  return (
    <Screen isRTL={isRTL} contentStyle={{ paddingLeft: gutter, paddingRight: gutter, paddingTop: page === "welcome" ? 0 : page === "about" ? 12 : 24, paddingBottom: page === "form" ? 0 : 24 }} footer={
      <View>
        {footer}
        {(page === "form" || page === "components") && (
          <View className="mt-4 flex-row border-t border-ready-border bg-white" style={{ marginHorizontal: -gutter }}>
            {([
              ["radio-button-on-outline", "navAlert"],
              ["create-outline", "navPlan"],
              ["help-circle-outline", "navFaq"],
              ["settings-outline", "navSettings"],
            ] as const).map(([icon, label], index) => (
              <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: index === 1 }} accessibilityLabel={navigationText(label)}
                onPress={() => index === 1 ? setPage("components") : setSheet("notice")}
                className="min-h-[72px] flex-1 items-center justify-center gap-1">
                {index === 1 && <View className="absolute top-0 h-1 w-14 rounded-b-full bg-ready-primary" />}
                <Ionicons name={icon} size={24} color={index === 1 ? readyTheme.colors.primary : readyTheme.colors.outline} accessible={false} />
                <Text className={`font-ready-bold text-xs ${index === 1 ? "text-ready-primary" : "text-ready-muted"}`}>{navigationText(label)}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    }>
      <Stack.Screen options={{ headerShown: false }} />
      {!presentation && <View className="mb-8 gap-3 border-b border-ready-border pb-5">
        <View className="flex-row items-center justify-between gap-3">
          <Text accessibilityRole="header" className={`flex-1 text-lg font-ready-bold text-ready-ink ${isRTL ? "text-right" : "text-left"}`}>
            {t("previewTitle")}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("previewTitle")} onPress={() => setPresentation(true)}
            className="min-h-ready-touch min-w-ready-touch items-center justify-center">
            <Ionicons name="expand-outline" size={22} color={readyTheme.colors.primary} accessible={false} />
          </Pressable>
            <Pressable
              ref={languageOpener}
              accessibilityRole="button"
              accessibilityLabel={`${t("languageLabel")}: ${languageText(selectedLanguageKey)}`}
              accessibilityState={{ expanded: sheet === "language" }}
              onPress={() => openSheet("language", languageOpener)}
              className="min-h-[48px] justify-center rounded-xl border border-ready-border px-3 py-2"
            >
              <Text className="text-sm font-ready-medium text-ready-link">{language.toUpperCase()}</Text>
            </Pressable>
        </View>
        <Text className={`font-ready text-sm leading-5 text-ready-muted ${alignment}`}>{t("previewNotice")}</Text>
        <View className="flex-row flex-wrap gap-2">
          {tabs.map((tab) => (
            <Pressable
              key={tab.value}
              accessibilityRole="tab"
              accessibilityState={{ selected: page === tab.value }}
              onPress={() => setPage(tab.value)}
              className={`min-h-[44px] justify-center rounded-full border px-4 py-2 ${
                page === tab.value ? "border-ready-primary bg-ready-surface" : "border-ready-border bg-white"
              }`}
            >
              <Text className={`text-sm font-ready-medium ${page === tab.value ? "text-ready-primary" : "text-ready-muted"}`}>
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>}

      {page === "welcome" && (
        <View>
          <View className="w-full">
            <Image
              source={require("../../assets/images/design-preview/welcome-branding.png")}
              accessibilityLabel={languageText("readyNow")}
              style={{ width: 197.43, height: 126.19 }}
              resizeMode="contain"
            />
          </View>
          <Image source={require("../../assets/images/design-preview/welcome-butterflies.png")} accessible={false}
            style={{ width: 351, height: Math.min(321, height * 0.38), marginTop: -28 }} resizeMode="contain" />
          <Text className={`mt-6 font-ready text-[28px] leading-[40px] text-black ${alignment}`}>
            {language === "en" ? <>{t("welcomeBody").split("one-click")[0]}<Text className="font-ready-bold">one-click</Text>{t("welcomeBody").split("one-click")[1]}</> : t("welcomeBody")}
          </Text>
          <View className="mt-4">
            <Text className={`mb-1 font-ready text-xs text-ready-muted ${alignment}`}>{t("selectLanguageLabel")}</Text>
            <Pressable ref={languageOpener} accessibilityRole="button" accessibilityLabel={`${t("languageLabel")}: ${languageText(selectedLanguageKey)}`}
              accessibilityState={{ expanded: sheet === "language" }} onPress={() => openSheet("language", languageOpener)}
              className="min-h-[52px] flex-row items-center justify-between rounded-ready-field border border-ready-primary px-4">
              <Text className="font-ready text-base text-ready-ink">{languageText(selectedLanguageKey)}</Text>
              <Ionicons name="chevron-down" size={20} color={readyTheme.colors.muted} accessible={false} />
            </Pressable>
          </View>
        </View>
      )}

      {page === "about" && (
        <View className="gap-4">
          <View>
            <Text className={`mb-3 font-ready-bold text-xs uppercase tracking-wider text-ready-primary ${alignment}`}>{t("letUsGetStarted")}</Text>
            <Text accessibilityRole="header" className={`mb-3 font-ready-bold text-[28px] leading-9 text-ready-ink ${alignment}`}>
              {t("howItWorksTitle")}
            </Text>
            <Text className={`font-ready text-base leading-6 text-ready-muted ${alignment}`}>{t("aboutBody")}</Text>
          </View>
          <View className="flex-row justify-between border-b border-ready-ink pb-2">
            <Text className="font-ready-bold text-xs uppercase text-ready-ink">{t("basicPlanTitle")}</Text>
            <Text className="font-ready-bold text-xs text-ready-ink">{t("basicPlanDuration")}</Text>
          </View>
          <View className="gap-3">
            {[
              { title: t("personalMessageTitle"), body: t("personalMessageDescription"), icon: "chatbox-outline" as const },
              { title: t("legalMessageTitle"), body: t("legalMessageDescription"), icon: "document-text-outline" as const },
            ].map((step) => (
              <View key={step.title} className="flex-row items-center gap-4 rounded-lg border border-ready-border bg-ready-tonal p-4">
                <View className="h-14 w-14 items-center justify-center rounded bg-white"><Ionicons name={step.icon} size={32} color={readyTheme.colors.primary} accessible={false} /></View>
                <View className="flex-1">
                  <Text className={`font-ready-medium text-base leading-6 text-ready-ink ${alignment}`}>{step.title}</Text>
                  <Text className={`font-ready text-sm leading-5 text-ready-muted ${alignment}`}>{step.body}</Text>
                </View>
              </View>
            ))}
          </View>
          <View>
            <Text className={`mb-3 font-ready-bold text-xs uppercase text-ready-ink ${alignment}`}>{t("addLaterTitle")}</Text>
            <View className="flex-row flex-wrap gap-2">
              {(["childCare", "petCare", "elderlyCare", "workAbsences"] as const).map(topic => (
                <View key={topic} className="min-h-[34px] justify-center rounded-ready-field border border-ready-ink px-3 py-1">
                  <Text className="font-ready text-xs text-ready-ink">{topicText(topic)}</Text>
                </View>
              ))}
            </View>
          </View>
          <View className="flex-row items-center gap-3 rounded-lg bg-ready-tonal p-4">
            <Ionicons name="checkbox-outline" size={24} color={readyTheme.colors.success} accessible={false} />
            <Text className={`flex-1 font-ready text-sm leading-5 text-ready-muted ${alignment}`}>{t("progressSaved")}</Text>
          </View>
        </View>
      )}

      {page === "form" && (
        <View>
          <ProgressHeader
            title={t("basicPlanTitle")}
            steps={[t("myInfoStep"), t("medicalStep"), t("personalStep"), t("legalStep")]}
            currentStep={0}
            currentStepProgress={1 / 3}
            isRTL={isRTL}
            onBack={presentation ? undefined : () => setPage("about")}
            backLabel={t("back")}
          />
          <Text accessibilityRole="header" className={`font-ready text-[28px] leading-9 text-ready-ink ${alignment}`}>
            {t("myInformation")}
          </Text>
          <Text className={`mt-2 mb-4 font-ready text-sm leading-5 text-ready-muted ${alignment}`}>{t("formIntro")}</Text>
          <Field
            label={t("firstName")}
            required
            value={firstName}
            onChangeText={(value) => { setFirstName(value); setFormFinished(false); }}
            placeholder="Victoria"
            autoComplete="off"
            textContentType="none"
            isRTL={isRTL}
            testID="preview-first-name"
          />
          <Field
            label={t("middleName")}
            value={middleName}
            onChangeText={(value) => { setMiddleName(value); setFormFinished(false); }}
            autoComplete="off"
            textContentType="none"
            isRTL={isRTL}
          />
          <Field
            label={t("lastName")}
            required
            placeholder="Reyes"
            value={lastName}
            onChangeText={(value) => { setLastName(value); setFormFinished(false); }}
            autoComplete="off"
            textContentType="none"
            isRTL={isRTL}
            testID="preview-last-name"
          />
          {formFinished && (
            <Text accessibilityLiveRegion="polite" className={`font-ready text-base leading-6 text-ready-success ${alignment}`}>
              {t("previewComplete")}
            </Text>
          )}
        </View>
      )}

      {page === "components" && (
        <View className="gap-6">
          <Text accessibilityRole="header" className={`font-ready text-[28px] leading-9 text-ready-ink ${alignment}`}>
            {t("componentsTitle")}
          </Text>
          <Text className={`font-ready text-base leading-6 text-ready-muted ${alignment}`}>{t("controlsHint")}</Text>
          <ChoiceGroup<Answer>
            label={t("choicesLabel")}
            value={answer}
            options={[
              { value: "yes", label: t("yes") },
              { value: "no", label: t("no") },
              { value: "unknown", label: t("unknown") },
            ]}
            onChange={setAnswer}
            isRTL={isRTL}
          />
          <View className="flex-row flex-wrap gap-3">
            <StatusBadge label={t("savedStatus")} tone="success" />
            <StatusBadge label={t("needsAttentionStatus")} tone="attention" />
          </View>
          <MenuCard
            title={t("menuTitle")}
            description={t("menuDescription")}
            icon={<Ionicons name="person-outline" size={24} color={readyTheme.colors.primary} />}
            isRTL={isRTL}
            onPress={() => setPage("form")}
          />
          <RecipientRow
            name={t("sampleContactName")}
            detail={t("sampleContactDetail")}
            selected={selected}
            selectionLabel={t("selectRecipient")}
            isRTL={isRTL}
            onPress={() => setSelected(!selected)}
          />
          <View className="gap-2 rounded-2xl bg-ready-surface p-5">
            <Text className={`text-sm font-ready-medium text-ready-primary ${alignment}`}>{t("personalStep")}</Text>
            <Text className={`font-ready text-base leading-6 text-ready-ink ${alignment}`}>{t("welcomeBody")}</Text>
          </View>
          <ActionButton ref={primaryOpener} label={t("primaryLabel")} onPress={() => openSheet("notice", primaryOpener)} />
          <ActionButton ref={secondaryOpener} label={t("secondaryLabel")} variant="secondary" onPress={() => openSheet("notice", secondaryOpener)} />
          <ActionButton label={t("loadingLabel")} loading onPress={() => setSheet("notice")} />
          <ActionButton label={t("disabledLabel")} disabled onPress={() => setSheet("notice")} />
          <ActionButton ref={privacyOpener} label={t("sheetAction")} variant="text" onPress={() => openSheet("privacy", privacyOpener)} />
          <Image
            source={require("../../assets/images/design-preview/about-family.png")}
            accessible={false}
            className="w-full rounded-2xl"
            style={{ height: illustrationHeight }}
            resizeMode="contain"
          />
        </View>
      )}

      <Sheet
        visible={sheet !== null}
        title={sheet === "language" ? t("languageLabel") : sheet === "privacy" ? t("sheetTitle") : t("previewTitle")}
        closeLabel={t("close")}
        onClose={() => setSheet(null)}
        openerRef={activeOpener}
        isRTL={isRTL}
      >
        {sheet === "language" ? (
          <ChoiceGroup<AppLanguage>
            label={t("languageLabel")}
            value={language}
            options={languageKeys.map(([value, key]) => ({ value, label: languageText(key) }))}
            onChange={(value) => { setLanguage(value); setSheet(null); }}
            isRTL={isRTL}
          />
        ) : (
          <Text className={`font-ready text-base leading-6 text-ready-ink ${alignment}`}>
            {sheet === "privacy" ? t("sheetBody") : t("previewComplete")}
          </Text>
        )}
      </Sheet>
    </Screen>
  );
}
