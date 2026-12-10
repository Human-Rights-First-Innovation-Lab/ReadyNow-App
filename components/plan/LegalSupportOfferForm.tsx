import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import type { BasicPlanSupportErrors } from "../../lib/plan/basic-plan-support";
import type { BasicPlanLegal } from "../../types/basic-plan";
import { ActionButton, ChoiceGroup } from "../ui";

export interface LegalSupportOfferFormProps {
  language: AppLanguage;
  decision: BasicPlanLegal["supportDecision"];
  onChange: (decision: BasicPlanLegal["supportDecision"]) => void;
  errors: BasicPlanSupportErrors;
  validationAttempt?: number;
  disabled?: boolean;
  onOpenAbout: () => Promise<void>;
}

/** Presentation only: choosing support never sends a referral or an alert. */
export function LegalSupportOfferForm({ language, decision, onChange, errors, validationAttempt = 0, disabled = false, onOpenAbout }: LegalSupportOfferFormProps) {
  const { t } = usePageTranslation("basic-plan-support", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [opening, setOpening] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const latest = useRef({ errors, t }); latest.current = { errors, t };
  useEffect(() => {
    const error = latest.current.errors.supportDecision;
    if (validationAttempt > 0 && error) AccessibilityInfo.announceForAccessibility(latest.current.t(error));
  }, [validationAttempt]);
  const openAbout = async () => {
    if (disabled || pending.current) return;
    pending.current = true; setOpening(true); setLinkError(false);
    try { await onOpenAbout(); } catch { if (alive.current) setLinkError(true); }
    finally { pending.current = false; if (alive.current) setOpening(false); }
  };
  const error = validationAttempt > 0 ? errors.supportDecision : undefined;
  return <View testID="legal-support-offer-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("offerTitle")}</Text>
    <Text className={`mt-2 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("offerBody")}</Text>
    <ActionButton label={t("aboutNILRA")} variant="text" disabled={disabled || opening} loading={opening} onPress={() => { void openAbout(); }} testID="support-about" />
    {linkError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className={`mb-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("supportLinkError")}</Text>}
    <ChoiceGroup label={t("offerQuestion")} value={decision === "unanswered" ? null : decision} options={[{ value: "accepted", label: t("yes") }, { value: "declined", label: t("noThanks") }]} disabled={disabled} isRTL={isRTL} onChange={value => { if (!disabled) onChange(value); }} testID="support-decision" />
    {error && <Text accessibilityRole="alert" className={`font-ready text-ready-caption text-ready-error ${alignment}`}>{t(error)}</Text>}
    <Text className={`mt-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("offerPermission")}</Text>
  </View>;
}
