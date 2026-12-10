import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Text, TextInput, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import type { BasicPlanLegalErrors } from "../../lib/plan/basic-plan-legal";
import type { BasicPlanLegal } from "../../types/basic-plan";
import { ChoiceGroup, Field } from "../ui";

export type BasicPlanLegalFormErrors = BasicPlanLegalErrors;
export interface BasicPlanLegalFormProps {
  language: AppLanguage;
  step: "legal-choice" | "lawyer-details";
  legal: BasicPlanLegal;
  onChange: (legal: BasicPlanLegal) => void;
  errors: BasicPlanLegalFormErrors;
  validationAttempt?: number;
  disabled?: boolean;
}

/** Presentation only. The parent persists the answer and its conditional fields. */
export function BasicPlanLegalForm({ language, legal, onChange, errors, validationAttempt = 0, disabled = false }: BasicPlanLegalFormProps) {
  const { t } = usePageTranslation("basic-plan-legal", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [touched, setTouched] = useState<Partial<Record<keyof BasicPlanLegalFormErrors, boolean>>>({});
  const inputs = useRef<Partial<Record<keyof BasicPlanLegal["lawyer"], TextInput | null>>>({});
  const latest = useRef({ errors, t }); latest.current = { errors, t };
  useEffect(() => {
    if (validationAttempt === 0) return;
    const order = ["hasLawyer", "lawyerFirstName", "lawyerLastName", "lawyerPhoneNumber"] as const;
    const first = order.find(key => latest.current.errors[key]);
    if (!first) return;
    const field = ({ hasLawyer: null, lawyerFirstName: "firstName", lawyerLastName: "lastName", lawyerPhoneNumber: "phoneNumber" } as const)[first];
    if (field) inputs.current[field]?.focus();
    const error = latest.current.errors[first];
    if (error) AccessibilityInfo.announceForAccessibility(latest.current.t(error));
  }, [validationAttempt]);
  const error = (key: keyof BasicPlanLegalFormErrors) => { const value = errors[key]; return (touched[key] || validationAttempt > 0) && value ? t(value) : undefined; };
  const update = (key: keyof BasicPlanLegal["lawyer"], value: string) => { if (!disabled) onChange({ ...legal, lawyer: { ...legal.lawyer, [key]: value } }); };
  const field = (key: keyof BasicPlanLegal["lawyer"], label: "lawyerFirstName" | "lawyerLastName" | "lawyerPhoneNumber" | "practice", next?: keyof BasicPlanLegal["lawyer"]) => {
    const required = key !== "practice";
    const keyError = label === "practice" ? undefined : error(label);
    return <Field key={key} ref={value => { inputs.current[key] = value; }} label={t(label)} required={required} value={legal.lawyer[key]} editable={!disabled} isRTL={isRTL}
      onChangeText={value => update(key, value)} onBlur={() => { if (label !== "practice") setTouched(previous => ({ ...previous, [label]: true })); }} error={keyError}
      accessibilityHint={[required ? t("requiredHint") : undefined, keyError ?? (key === "phoneNumber" ? t("phoneHint") : undefined)].filter(Boolean).join(". ") || undefined}
      autoCorrect={false} autoCapitalize={key === "phoneNumber" ? "none" : "words"} keyboardType={key === "phoneNumber" ? "phone-pad" : "default"}
      textContentType={key === "firstName" ? "givenName" : key === "lastName" ? "familyName" : key === "phoneNumber" ? "telephoneNumber" : "organizationName"}
      inputStyle={key === "phoneNumber" ? { writingDirection: "ltr", textAlign: "left" } : undefined} hint={key === "phoneNumber" ? t("phoneHint") : undefined}
      returnKeyType={next ? "next" : "done"} onSubmitEditing={() => { if (next) inputs.current[next]?.focus(); }} doneButtonText={t("done")} testID={`legal-${key}`} />;
  };
  return <View testID="basic-plan-legal-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("title")}</Text>
    <Text className={`mt-2 mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("body")}</Text>
    <ChoiceGroup label={t("question")} value={legal.hasLawyer === "unanswered" ? null : legal.hasLawyer} options={[{ value: "yes", label: t("yes") }, { value: "no", label: t("no") }, { value: "unknown", label: t("unknown") }]}
      disabled={disabled} isRTL={isRTL} onChange={hasLawyer => { if (!disabled) onChange({ ...legal, hasLawyer }); }} testID="legal-lawyer-choice" />
    {error("hasLawyer") && <Text accessibilityRole="alert" className={`font-ready text-ready-caption text-ready-error ${alignment}`}>{error("hasLawyer")}</Text>}
    {legal.hasLawyer === "yes" && <View testID="legal-lawyer-fields">{field("firstName", "lawyerFirstName", "lastName")}{field("lastName", "lawyerLastName", "practice")}{field("practice", "practice", "phoneNumber")}{field("phoneNumber", "lawyerPhoneNumber")}</View>}
  </View>;
}
