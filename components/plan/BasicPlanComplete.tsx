import React from "react";
import type { RefObject } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, readyTheme, Sheet } from "../ui";

export interface BasicPlanCompleteProps {
  /** The parent opens this only after durable completion succeeds. */
  visible: boolean;
  language: AppLanguage;
  disabled?: boolean;
  error?: string;
  onClose: () => void;
  onPractice: () => void;
  onMoreMessages: () => void;
  /** Conflict recovery remains reachable above the native modal backdrop. */
  onReload?: () => void;
  openerRef?: RefObject<View | null>;
}

/** Presentation only: closing, practice and navigation never send an alert here. */
export function BasicPlanComplete({ visible, language, disabled = false, error, onClose, onPractice, onMoreMessages, onReload, openerRef }: BasicPlanCompleteProps) {
  const { t } = usePageTranslation("basic-plan-completion", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  return <Sheet visible={visible} title={t("completeTitle")} closeLabel={t("close")} onClose={() => { if (!disabled) onClose(); }} openerRef={openerRef} isRTL={isRTL} placement="center" testID="basic-plan-complete">
    <View className="mb-4 items-center" accessible={false}><Ionicons name="checkbox-outline" size={40} color={readyTheme.colors.success} accessible={false} /></View>
    <Text className="mb-5 text-center font-ready text-ready-body text-ready-ink">{t("completeBody")}</Text>
    {error && <Text accessibilityRole="alert" className="mb-3 text-center font-ready text-ready-caption text-ready-error" testID="basic-plan-complete-error">{error}</Text>}
    <View style={{ gap: 8 }}>
      {error && onReload && <ActionButton label={t("reload")} testID="basic-plan-complete-reload" variant="secondary" disabled={disabled} onPress={() => { if (!disabled) onReload(); }} />}
      <ActionButton label={t("practice")} testID="basic-plan-practice" disabled={disabled} onPress={() => { if (!disabled) onPractice(); }} />
      <ActionButton label={t("moreMessages")} testID="basic-plan-more-messages" variant="text" disabled={disabled} onPress={() => { if (!disabled) onMoreMessages(); }} />
    </View>
  </Sheet>;
}
