import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as WebBrowser from "expo-web-browser";
import type { AppLanguage } from "../../app/utils/app-settings";
import { usePageTranslation } from "../../app/translations";
import { ActionButton, Field, readyTheme } from "../ui";
import { AccountScreen, accountCopyStyle } from "./AccountScreen";
import { AccountPrivacy } from "./AccountPrivacy";

export interface PhoneEntryProps {
  language: AppLanguage;
  mode?: "create" | "login";
  /** The national ten-digit phone number; this component formats display only. */
  phoneNumber: string;
  isLoading?: boolean;
  onPhoneChange: (text: string) => void;
  onContinue: () => void;
  onBack: () => void;
  onLogin?: () => void;
}

const formatPhoneForDisplay = (digits: string) => {
  if (!digits) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
};

/** Shared account entry visuals; callers keep authentication and routing authority. */
export function PhoneEntry({
  language,
  mode = "create",
  phoneNumber,
  isLoading = false,
  onPhoneChange,
  onContinue,
  onBack,
  onLogin,
}: PhoneEntryProps) {
  const { t } = usePageTranslation("createaccount", language);
  const { t: account } = usePageTranslation("account-flow", language);
  const isRTL = language === "ar" || language === "dr" || language === "ps";
  const alignment = isRTL ? "text-right" : "text-left";
  const copyStyle = accountCopyStyle(isRTL);
  const [privacyVisible, setPrivacyVisible] = useState(false);
  const privacyOpener = useRef<View>(null);
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const nativeSelection = useRef({ start: 0, end: 0 });

  // A controlled mask must move Android's native caret when it inserts '(' or
  // separators. Release that correction after the commit so taps and selections
  // remain native rather than continually forcing the caret to the end.
  useEffect(() => {
    if (!selection) return;
    const frame = requestAnimationFrame(() => setSelection(undefined));
    return () => cancelAnimationFrame(frame);
  }, [selection]);

  const changePhone = (text: string) => {
    if (isLoading) return;
    const previous = formatPhoneForDisplay(phoneNumber);
    const range = nativeSelection.current;
    const insertedLength = text.length - (previous.length - (range.end - range.start));
    let caret: number;
    if (insertedLength >= 0 && text.startsWith(previous.slice(0, range.start)) && text.endsWith(previous.slice(range.end))) {
      caret = range.start + insertedLength;
    } else {
      // Some keyboards deliver selection events after their text event. The
      // changed span still identifies the edit when the saved selection is stale.
      let prefix = 0;
      while (prefix < previous.length && prefix < text.length && previous[prefix] === text[prefix]) prefix += 1;
      let suffix = 0;
      while (suffix < previous.length - prefix && suffix < text.length - prefix && previous[previous.length - 1 - suffix] === text[text.length - 1 - suffix]) suffix += 1;
      caret = text.length - suffix;
    }
    const digitsBeforeCaret = Math.min(10, text.slice(0, caret).replace(/\D/g, "").length);
    const formatted = formatPhoneForDisplay(text.replace(/\D/g, "").slice(0, 10));
    let nextCaret = formatted ? 1 : 0;
    let digitCount = 0;
    for (let index = 0; index < formatted.length; index += 1) {
      if (/\d/.test(formatted[index]) && ++digitCount <= digitsBeforeCaret) nextCaret = index + 1;
    }
    const nextSelection = { start: nextCaret, end: nextCaret };
    nativeSelection.current = nextSelection;
    setSelection(nextSelection);
    onPhoneChange(text);
  };
  const valid = phoneNumber.length === 10;
  const actionLabel = mode === "create" ? account("createAction") : account("loginAction");

  const footer = (
    <View style={{ paddingTop: 16, paddingBottom: mode === "create" ? 0 : 24 }}>
      {mode === "create" && valid && (
        <Text className={`mb-4 font-ready text-ready-muted ${alignment}`} style={[{ fontSize: 12, lineHeight: 16 }, copyStyle]}>
          {account("agreement")}{" "}
          <Text
            accessibilityRole="link"
            className="text-ready-link underline"
            onPress={() => void WebBrowser.openBrowserAsync("https://hrfinnovationlab.org/work/readynow/privacypolicy")}
          >
            {t("privacyPolicy")}
          </Text>{" "}{t("and")}{" "}
          <Text
            accessibilityRole="link"
            className="text-ready-link underline"
            onPress={() => void WebBrowser.openBrowserAsync("https://www.hrfinnovationlab.org/work/readynow/termsofservice")}
          >
            {t("termsOfService")}
          </Text>
          .
        </Text>
      )}
      <ActionButton
        label={isLoading ? t("sending") : actionLabel}
        onPress={onContinue}
        disabled={!valid}
        loading={isLoading}
        corner={valid ? "square" : "rounded"}
        testID="phone-submit"
      />
      {mode === "create" && onLogin && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={account("loginAction")}
          accessibilityState={{ disabled: isLoading }}
          disabled={isLoading}
          onPress={onLogin}
          className="min-h-[48px] items-center justify-center"
          style={{ marginTop: 8 }}
        >
          <Text className="font-ready-medium text-ready-link" style={{ fontSize: 16, lineHeight: 24 }}>
            {account("loginAction")}
          </Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <>
      <AccountScreen isRTL={isRTL} onBack={onBack} backLabel={account("back")} footer={footer}>
        <Text accessibilityRole="header" className={`font-ready text-ready-ink ${alignment}`} style={[{ fontSize: 28, lineHeight: 36 }, copyStyle]}>
          {mode === "create" ? account("createTitle") : account("loginTitle")}
        </Text>
        <Text className={`font-ready text-ready-ink ${alignment}`} style={[{ marginTop: 8, fontSize: 14, lineHeight: 20 }, copyStyle]}>
          {t("securityInfo")}
        </Text>
        <Text className={`font-ready text-ready-ink ${alignment}`} style={[{ marginTop: 8, fontSize: 14, lineHeight: 20 }, copyStyle]}>
          {t("noEmailPassword")}
        </Text>
        <Pressable
          ref={privacyOpener}
          accessibilityRole="button"
          accessibilityLabel={account("privacyLink")}
          onPress={() => setPrivacyVisible(true)}
          className="min-h-[48px] flex-row items-center"
          style={{ marginTop: 8 }}
        >
          <Ionicons name="lock-closed-outline" size={18} color={readyTheme.colors.primary} importantForAccessibility="no" />
          <Text className={`flex-1 font-ready-bold text-ready-link underline ${alignment}`} style={[{ marginLeft: isRTL ? 0 : 8, marginRight: isRTL ? 8 : 0, fontSize: 14, lineHeight: 20 }, copyStyle]}>
            {account("privacyLink")}
          </Text>
        </Pressable>
        <Field
          label={account("phoneLabel")}
          required
          value={formatPhoneForDisplay(phoneNumber)}
          onChangeText={changePhone}
          selection={selection}
          onSelectionChange={event => { nativeSelection.current = event.nativeEvent.selection; }}
          onSubmitEditing={onContinue}
          placeholder={t("phonePlaceholder")}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel-national"
          returnKeyType="done"
          doneButtonText={t("continue")}
          editable={!isLoading}
          isRTL={false}
          inputStyle={{ writingDirection: "ltr" }}
          hint={t("messageRates")}
          error={phoneNumber.length > 0 && !valid ? t("phoneValidationError") : undefined}
          style={{ marginTop: 32 }}
        />
      </AccountScreen>
      <AccountPrivacy visible={privacyVisible} onClose={() => setPrivacyVisible(false)} openerRef={privacyOpener} language={language} />
    </>
  );
}
