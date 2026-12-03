import React, { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { EnhancedTextInput } from "../../app/components/EnhancedTextInput";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, readyTheme } from "../ui";
import { AccountScreen, accountCopyStyle } from "./AccountScreen";

export interface AccessCodeProps {
  language: AppLanguage;
  phone: string;
  otp: readonly string[];
  /** The complete normalized value, including deletion; callers replace their code. */
  onCodeChange: (text: string) => void;
  countdownSeconds: number;
  loading: boolean;
  resending?: boolean;
  onVerify: () => void;
  onResend: () => void;
  onBack?: () => void;
  /** Real authentication focuses once the fonts and native input are ready. */
  autoFocus?: boolean;
}

const displayPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.length === 10 ? `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}` : phone;
};

/** One native field avoids losing fast typing while retaining Figma's six code boxes. */
export function AccessCode({ language, phone, otp, onCodeChange, countdownSeconds, loading, resending = false, onVerify, onResend, onBack, autoFocus = false }: AccessCodeProps) {
  const { t } = usePageTranslation("otp-verification", language);
  const inputRef = useRef<TextInput>(null);
  const nativeSelection = useRef({ start: 0, end: 0 });
  const [focused, setFocused] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const wasResending = useRef(resending);
  const isRTL = language === "ar" || language === "dr" || language === "ps";
  const busy = loading || resending;
  const code = otp.join("");
  const complete = /^\d{6}$/.test(code);
  const copyAlignment = isRTL ? "text-right" : "text-left";
  const copyStyle = accountCopyStyle(isRTL);

  useEffect(() => {
    if (wasResending.current && !resending && autoFocus) inputRef.current?.focus();
    wasResending.current = resending;
  }, [resending, autoFocus]);

  const focusDigit = (index: number) => {
    if (busy) return;
    const position = Math.min(index, code.length);
    const selection = { start: position, end: Math.min(position + 1, code.length) };
    nativeSelection.current = selection;
    setFocusedIndex(Math.min(position, 5));
    inputRef.current?.focus();
    // A controlled selection prop would be reapplied while burst keyboard
    // events arrive. This native command selects only on an explicit box tap.
    if (code.length > 0) inputRef.current?.setSelection(selection.start, selection.end);
  };

  return (
    <AccountScreen
      isRTL={isRTL}
      onBack={onBack}
      backLabel={t("back")}
      footer={(
        <View>
          <ActionButton label={loading ? t("verifying") : t("continue")} onPress={onVerify} corner="square" loading={loading} disabled={busy || !complete} testID="verify-button" />
          <ActionButton label={t("resendCode")} onPress={() => { inputRef.current?.blur(); onResend(); }} variant="text" disabled={busy || countdownSeconds > 0} testID="resend-button" style={{ marginTop: 8, minHeight: 48 }} />
        </View>
      )}
    >
      <Text accessibilityRole="header" className={`font-ready text-ready-ink ${copyAlignment}`} style={[{ fontSize: 28, lineHeight: 36 }, copyStyle]}>
        {t("enterCode")}
      </Text>
      <Text className={`mt-4 font-ready text-ready-muted ${copyAlignment}`} style={[styles.body, copyStyle]}>
        {t("sentCode").replace("{phone}", displayPhone(phone))}
      </Text>
      <Text className={`mt-2 font-ready text-ready-muted ${copyAlignment}`} style={[styles.body, copyStyle]}>
        {countdownSeconds > 0 ? t("requestNewIn").replace("{seconds}", String(countdownSeconds)) : t("requestNewNow")}
      </Text>
      <View style={styles.codeContainer}>
        <EnhancedTextInput
          ref={inputRef}
          accessibilityLabel={t("codeLabel")}
          accessibilityHint={t("pleaseEnter")}
          testID="otp-code-input"
          value={code}
          onChangeText={(text) => { if (!busy) onCodeChange(text.replace(/\D/g, "").slice(0, 6)); }}
          onSelectionChange={(event) => {
            nativeSelection.current = event.nativeEvent.selection;
            setFocusedIndex(Math.min(event.nativeEvent.selection.start, 5));
          }}
          onFocus={() => { setFocused(true); setFocusedIndex(Math.min(nativeSelection.current.start, 5)); }}
          onBlur={() => setFocused(false)}
          editable={!busy}
          autoFocus={autoFocus}
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={64}
          textContentType={Platform.OS === "ios" ? "oneTimeCode" : undefined}
          autoComplete="sms-otp"
          importantForAutofill="yes"
          autoCorrect={false}
          caretHidden
          returnKeyType="done"
          doneButtonText={t("continue")}
          onSubmitEditing={() => { if (complete) onVerify(); }}
          style={styles.nativeInput}
        />
        <View collapsable={false} style={styles.codeRow}>
          {Array.from({ length: 6 }, (_, index) => (
            <Pressable
              key={index}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              onPress={() => focusDigit(index)}
              disabled={busy}
              testID={`otp-box-${index}`}
              style={[
                styles.codeBox,
                index < 5 && { marginRight: 10 },
                focused && focusedIndex === index && { borderColor: readyTheme.colors.primary, borderWidth: 2 },
              ]}
            >
              <Text accessible={false} testID={`otp-digit-${index}`} style={styles.digit}>{otp[index] ?? ""}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </AccountScreen>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 14, lineHeight: 20 },
  codeContainer: { marginTop: 40, height: 56, direction: "ltr" },
  nativeInput: {
    ...StyleSheet.absoluteFillObject,
    color: "rgba(0,0,0,0)",
    backgroundColor: "transparent",
    padding: 0,
    writingDirection: "ltr",
    textAlign: "left",
    fontSize: 24,
  },
  codeRow: { flexDirection: "row", direction: "ltr", justifyContent: "center", backgroundColor: readyTheme.colors.background },
  codeBox: {
    flex: 1,
    maxWidth: 44,
    minWidth: 28,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: readyTheme.colors.outline,
    backgroundColor: readyTheme.colors.background,
  },
  digit: {
    color: readyTheme.colors.ink,
    fontFamily: "ReadyRobotoRegular",
    fontSize: 24,
    textAlign: "center",
    writingDirection: "ltr",
  },
});
