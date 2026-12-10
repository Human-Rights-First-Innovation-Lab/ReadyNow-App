import React, { useEffect, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import type { BasicPlanRecipientSnapshot } from "../../types/basic-plan";
import { ActionButton, readyTheme } from "../ui";

export interface BasicPlanHeadsUpProps {
  language: AppLanguage;
  /** The exact recipient set the parent asks the user to review and authorize. */
  recipients: readonly BasicPlanRecipientSnapshot[];
  permission: boolean;
  permissionError?: boolean;
  disabled?: boolean;
  /** Return true only when the platform clipboard operation has succeeded. */
  copyInvitation: (text: string) => Promise<boolean>;
  onPermissionChange: (value: boolean) => void;
}

/** Copying is optional; permission is independently scoped to the displayed recipients. */
export function BasicPlanHeadsUp({ language, recipients, permission, permissionError = false, disabled = false, copyInvitation, onPermissionChange }: BasicPlanHeadsUpProps) {
  const { t } = usePageTranslation("basic-plan-completion", language);
  const { t: approved } = usePageTranslation("confirmation", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const invitation = approved("predefinedMessage");
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const pending = useRef(false);
  const alive = useRef(true);
  const currentInvitation = useRef(invitation); currentInvitation.current = invitation;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setCopyState("idle"); }, [invitation]);
  const copy = async () => {
    if (disabled || pending.current) return;
    pending.current = true; setCopyState("copying");
    try {
      const copied = await copyInvitation(invitation);
      if (alive.current && currentInvitation.current === invitation) setCopyState(copied === true ? "copied" : "failed");
    } catch {
      if (alive.current && currentInvitation.current === invitation) setCopyState("failed");
    } finally { pending.current = false; }
  };
  return <View testID="basic-plan-heads-up" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("title")}</Text>
    <Text className={`mt-2 font-ready text-ready-caption text-ready-ink ${alignment}`}>{approved("letContactsKnow")}</Text>
    <Text className={`mt-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{approved("alertsSource")}</Text>
    <Text className={`mt-3 mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("copyBody")}</Text>
    <View className="rounded-ready-field border border-ready-outline bg-ready-background p-4" testID="heads-up-invitation-card">
      <Text className={`mb-2 font-ready-medium text-ready-caption text-ready-muted ${alignment}`}>{approved("suggestedMessage")}</Text>
      <Text selectable testID="heads-up-invitation" className={`font-ready text-ready-caption text-ready-ink ${alignment}`} style={{ writingDirection: isRTL ? "rtl" : "ltr", lineHeight: 21 }}>{invitation}</Text>
    </View>
    <View className="mt-3">
      <ActionButton label={approved(copyState === "copied" ? "copied" : "copyMessage")} variant="secondary" testID="heads-up-copy" disabled={disabled} loading={copyState === "copying"} onPress={() => { void copy(); }} />
    </View>
    {copyState === "copied" && <Text accessibilityLiveRegion="polite" className={`mt-2 font-ready text-ready-caption text-ready-muted ${alignment}`} testID="heads-up-copied">{t("copySuccess")}</Text>}
    {copyState === "failed" && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`} testID="heads-up-copy-error">{t("copyFailed")}</Text>}
    <Text className={`mt-4 font-ready-medium text-ready-caption text-ready-ink ${alignment}`}>{approved("readyNowWillSend")}</Text>
    <Text className={`mt-2 font-ready-medium text-ready-caption text-ready-ink ${alignment}`}>{approved("msgDataRates")}</Text>
    <Text accessibilityRole="header" className={`mt-5 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("recipientsTitle")}</Text>
    <Text className={`mt-1 mb-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("recipientsBody")}</Text>
    {recipients.length > 0 ? <View style={{ gap: 8 }} testID="heads-up-recipients">{recipients.map((recipient, index) => <View key={`${recipient.contactId}:${index}`} className="rounded-ready-field border border-ready-outline p-3">
      <Text className={`font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{recipient.name}</Text>
      <Text className="mt-1 font-ready text-ready-caption text-ready-ink" style={{ writingDirection: "ltr", textAlign: "left" }}>{recipient.phoneNumber}</Text>
    </View>)}</View> : <Text className={`font-ready text-ready-caption text-ready-error ${alignment}`} testID="heads-up-no-recipients">{t("noRecipients")}</Text>}
    <Pressable accessibilityRole="checkbox" accessibilityLabel={t("permissionLabel")} accessibilityState={{ checked: permission, disabled: disabled || recipients.length === 0 }} aria-checked={permission} aria-disabled={disabled || recipients.length === 0}
      disabled={disabled || recipients.length === 0} onPress={() => { if (!disabled && recipients.length > 0) onPermissionChange(!permission); }} testID="heads-up-permission"
      className={`mt-3 min-h-ready-touch flex-row items-start rounded-ready-field py-3 ${disabled || recipients.length === 0 ? "opacity-60" : ""}`}>
      <View className="mt-0.5 mx-1" accessible={false}><Ionicons name={permission ? "checkbox" : "square-outline"} size={24} color={readyTheme.colors.primary} accessible={false} /></View>
      <Text className={`mx-2 flex-1 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("permissionLabel")}</Text>
    </Pressable>
    {permissionError && <Text accessibilityRole="alert" className={`mt-1 font-ready text-ready-caption text-ready-error ${alignment}`} testID="heads-up-permission-error">{t("permissionRequired")}</Text>}
  </View>;
}
