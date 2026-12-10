import React from "react";
import type { RefObject } from "react";
import { Text, View } from "react-native";
import * as WebBrowser from "expo-web-browser";

import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { ActionButton, Sheet } from "../ui";
import { accountCopyStyle } from "./AccountScreen";

export interface AccountPrivacyProps {
  visible: boolean;
  onClose: () => void;
  language: AppLanguage;
  openerRef?: RefObject<View | null>;
}

/** Privacy explanation shared by the real account flow and synthetic visual checks. */
export function AccountPrivacy({ visible, onClose, language, openerRef }: AccountPrivacyProps) {
  const { t } = usePageTranslation("account-flow", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  return <Sheet visible={visible} onClose={onClose} title={t("privacyTitle")} closeLabel={t("close")}
    openerRef={openerRef} isRTL={isRTL} corner="square" largeTitle expanded>
    <View>
      {(["privacyBody1", "privacyBody2", "privacyBody3"] as const).map(key => (
        <Text key={key} style={accountCopyStyle(isRTL)} className={`mb-5 font-ready text-base leading-6 text-ready-ink ${isRTL ? "text-right" : "text-left"}`}>{t(key)}</Text>
      ))}
      <ActionButton variant="text" label={t("policyAction")} onPress={() => { void WebBrowser.openBrowserAsync("https://hrfinnovationlab.org/work/readynow/privacypolicy"); }} />
      <ActionButton variant="text" label={t("termsAction")} onPress={() => { void WebBrowser.openBrowserAsync("https://www.hrfinnovationlab.org/work/readynow/termsofservice"); }} />
    </View>
  </Sheet>;
}
