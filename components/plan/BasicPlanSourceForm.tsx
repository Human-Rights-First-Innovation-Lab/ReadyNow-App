import React, { useEffect, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { AccessibilityInfo, Pressable, Text, TextInput, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import type { BasicPlanSourceErrors, BasicPlanSourceStep } from "../../lib/plan/basic-plan-source";
import type { BasicPlanAnswer, BasicPlanValues } from "../../types/basic-plan";
import { AccountPrivacy } from "../account/AccountPrivacy";
import { accountCopyStyle } from "../account/AccountScreen";
import { ChoiceGroup, Field, readyTheme, Sheet } from "../ui";

export interface BasicPlanSourceFormProps {
  language: AppLanguage;
  step: BasicPlanSourceStep;
  values: BasicPlanValues;
  onChange: (values: BasicPlanValues) => void;
  errors: BasicPlanSourceErrors;
  /** Increment only for an explicit invalid submission; editing never steals focus. */
  validationAttempt?: number;
  disabled?: boolean;
}

const stepCopy = {
  owner: ["titleOwner", "bodyOwner"],
  "a-number": ["titleANumber", "bodyANumber"],
  documents: ["titleDocuments", "bodyDocuments"],
  medications: ["titleMedications", "bodyMedications"],
  doctor: ["titleDoctor", "bodyDoctor"],
  "medical-needs": ["titleMedicalNeeds", "bodyMedicalNeeds"],
} as const;

/** Source fields only. Callers own validation, persistence and navigation. */
export function BasicPlanSourceForm({ language, step, values, onChange, errors, validationAttempt = 0, disabled = false }: BasicPlanSourceFormProps) {
  const { t } = usePageTranslation("basic-plan-source", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const copyStyle = accountCopyStyle(isRTL);
  const [privacyVisible, setPrivacyVisible] = useState(false);
  const [guideVisible, setGuideVisible] = useState(false);
  const privacyOpener = useRef<View>(null);
  const guideOpener = useRef<View>(null);
  const fields = useRef<Partial<Record<keyof BasicPlanSourceErrors | "middleName", TextInput | null>>>({});
  const [touched, setTouched] = useState<Partial<Record<keyof BasicPlanSourceErrors, boolean>>>({});
  const latestErrors = useRef(errors);
  latestErrors.current = errors;
  const latestT = useRef(t);
  latestT.current = t;

  // Only an explicit invalid submission moves focus. Validation may change on
  // each keystroke without interrupting native caret/selection behavior.
  useEffect(() => {
    if (validationAttempt === 0) return;
    const order: (keyof BasicPlanSourceErrors)[] = ["firstName", "lastName", "hasANumber", "aNumber", "documents", "takesMedications", "medications", "hasDoctor", "doctorFirstName", "doctorLastName", "doctorPhoneNumber", "otherNeeds"];
    const first = order.find(key => latestErrors.current[key]);
    if (first) {
      fields.current[first]?.focus();
      const error = latestErrors.current[first];
      if (error) AccessibilityInfo.announceForAccessibility(latestT.current(error));
    }
  }, [validationAttempt, step]);

  useEffect(() => { setPrivacyVisible(false); setGuideVisible(false); setTouched({}); }, [step]);

  const fieldError = (key: keyof BasicPlanSourceErrors) => {
    const error = errors[key];
    return error && (touched[key] || validationAttempt > 0) ? t(error) : undefined;
  };
  const fieldHint = (key: keyof BasicPlanSourceErrors, required: boolean, hint?: string) => [required ? t("requiredHint") : undefined, fieldError(key) ?? hint].filter(Boolean).join(". ") || undefined;
  const updateOwner = (patch: Partial<BasicPlanValues["owner"]>) => { if (!disabled) onChange({ ...values, owner: { ...values.owner, ...patch } }); };
  const updateMedical = (patch: Partial<BasicPlanValues["medical"]>) => { if (!disabled) onChange({ ...values, medical: { ...values.medical, ...patch } }); };
  const updateDoctor = (patch: Partial<BasicPlanValues["medical"]["doctor"]>) => updateMedical({ doctor: { ...values.medical.doctor, ...patch } });
  const registerField = (key: keyof BasicPlanSourceErrors | "middleName") => (input: TextInput | null) => { fields.current[key] = input; };
  const markTouched = (key: keyof BasicPlanSourceErrors) => () => setTouched(previous => ({ ...previous, [key]: true }));
  const shared = { isRTL, editable: !disabled, doneButtonText: t("done"), autoCorrect: false };
  const choice = (key: "hasANumber" | "takesMedications" | "hasDoctor", label: string, value: BasicPlanAnswer, onSelect: (answer: "yes" | "no") => void) => (
    <View>
      <ChoiceGroup label={label} options={[{ value: "yes", label: t("yes") }, { value: "no", label: t("no") }]} value={value === "unanswered" ? null : value} onChange={onSelect} disabled={disabled} isRTL={isRTL} testID={`source-choice-${key}`} />
      {fieldError(key) && <Text accessibilityLiveRegion="polite" className={`font-ready text-ready-caption text-ready-error ${alignment}`} style={copyStyle}>{fieldError(key)}</Text>}
    </View>
  );

  return <View testID={`basic-plan-source-${step}`} style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`font-ready text-ready-ink ${alignment}`} style={[{ fontSize: 28, lineHeight: 36, marginTop: 16 }, copyStyle]}>{t(stepCopy[step][0])}</Text>
    <Text className={`mt-2 mb-3 font-ready text-ready-ink ${alignment}`} style={[{ fontSize: 14, lineHeight: 20 }, copyStyle]}>{t(stepCopy[step][1])}</Text>

    {step === "owner" && <View>
      <Field {...shared} ref={registerField("firstName")} onBlur={markTouched("firstName")} label={t("firstName")} required value={values.owner.firstName} onChangeText={firstName => updateOwner({ firstName })} error={fieldError("firstName")} accessibilityHint={fieldHint("firstName", true)} textContentType="givenName" autoComplete="given-name" autoCapitalize="words" returnKeyType="next" onSubmitEditing={() => fields.current.middleName?.focus()} testID="source-firstName" />
      <Field {...shared} ref={registerField("middleName")} label={t("middleName")} value={values.owner.middleName} onChangeText={middleName => updateOwner({ middleName })} textContentType="middleName" autoComplete="additional-name" autoCapitalize="words" returnKeyType="next" onSubmitEditing={() => fields.current.lastName?.focus()} testID="source-middleName" />
      <Field {...shared} ref={registerField("lastName")} onBlur={markTouched("lastName")} label={t("lastName")} required value={values.owner.lastName} onChangeText={lastName => updateOwner({ lastName })} error={fieldError("lastName")} accessibilityHint={fieldHint("lastName", true)} textContentType="familyName" autoComplete="family-name" autoCapitalize="words" returnKeyType="done" testID="source-lastName" />
    </View>}

    {step === "a-number" && <View>
      <Pressable ref={privacyOpener} accessibilityRole="button" accessibilityLabel={t("privacyLink")} disabled={disabled} accessibilityState={{ disabled }} onPress={() => setPrivacyVisible(true)} className="min-h-ready-touch flex-row items-center mb-2">
        <Ionicons name="lock-closed-outline" size={18} color={readyTheme.colors.primary} accessible={false} />
        <Text className={`flex-1 font-ready-bold text-ready-link underline ${alignment}`} style={[{ marginStart: 8, fontSize: 14, lineHeight: 20 }, copyStyle]}>{t("privacyLink")}</Text>
      </Pressable>
      {choice("hasANumber", t("hasANumber"), values.owner.hasANumber, hasANumber => updateOwner({ hasANumber }))}
      {values.owner.hasANumber === "yes" && <Field {...shared} ref={registerField("aNumber")} onBlur={markTouched("aNumber")} label={t("aNumber")} required value={values.owner.aNumber} onChangeText={aNumber => updateOwner({ aNumber })} placeholder={t("aNumberPlaceholder")} keyboardType="number-pad" autoCapitalize="none" error={fieldError("aNumber")} hint={t("aNumberHint")} accessibilityHint={fieldHint("aNumber", true, t("aNumberHint"))} inputStyle={{ writingDirection: "ltr", textAlign: "left" }} testID="source-aNumber" />}
    </View>}

    {step === "documents" && <View>
      <Pressable ref={guideOpener} accessibilityRole="button" accessibilityLabel={t("documentGuideAction")} disabled={disabled} accessibilityState={{ disabled }} onPress={() => setGuideVisible(true)} className="min-h-ready-touch flex-row items-center mb-2">
        <Ionicons name="information-circle-outline" size={18} color={readyTheme.colors.primary} accessible={false} />
        <Text className={`flex-1 font-ready-bold text-ready-link underline ${alignment}`} style={[{ marginStart: 8, fontSize: 14, lineHeight: 20 }, copyStyle]}>{t("documentGuideAction")}</Text>
      </Pressable>
      <Field {...shared} ref={registerField("documents")} onBlur={markTouched("documents")} label={t("documents")} required multiline value={values.owner.documents} onChangeText={documents => updateOwner({ documents })} placeholder={t("documentsPlaceholder")} error={fieldError("documents")} accessibilityHint={fieldHint("documents", true)} inputStyle={{ minHeight: 160 }} testID="source-documents" />
    </View>}

    {step === "medications" && <View>
      {choice("takesMedications", t("takesMedications"), values.medical.takesMedications, takesMedications => updateMedical({ takesMedications }))}
      {values.medical.takesMedications === "yes" && <Field {...shared} ref={registerField("medications")} onBlur={markTouched("medications")} label={t("medications")} required multiline value={values.medical.medications} onChangeText={medications => updateMedical({ medications })} placeholder={t("medicationsPlaceholder")} error={fieldError("medications")} accessibilityHint={fieldHint("medications", true)} inputStyle={{ minHeight: 160 }} testID="source-medications" />}
    </View>}

    {step === "doctor" && <View>
      {choice("hasDoctor", t("hasDoctor"), values.medical.hasDoctor, hasDoctor => updateMedical({ hasDoctor }))}
      {values.medical.hasDoctor === "yes" && <View>
        <Field {...shared} ref={registerField("doctorFirstName")} onBlur={markTouched("doctorFirstName")} label={t("doctorFirstName")} required value={values.medical.doctor.firstName} onChangeText={firstName => updateDoctor({ firstName })} error={fieldError("doctorFirstName")} accessibilityHint={fieldHint("doctorFirstName", true)} autoCapitalize="words" returnKeyType="next" onSubmitEditing={() => fields.current.doctorLastName?.focus()} testID="source-doctorFirstName" />
        <Field {...shared} ref={registerField("doctorLastName")} onBlur={markTouched("doctorLastName")} label={t("doctorLastName")} required value={values.medical.doctor.lastName} onChangeText={lastName => updateDoctor({ lastName })} error={fieldError("doctorLastName")} accessibilityHint={fieldHint("doctorLastName", true)} autoCapitalize="words" returnKeyType="next" onSubmitEditing={() => fields.current.doctorPhoneNumber?.focus()} testID="source-doctorLastName" />
        <Field {...shared} ref={registerField("doctorPhoneNumber")} onBlur={markTouched("doctorPhoneNumber")} label={t("doctorPhoneNumber")} required value={values.medical.doctor.phoneNumber} onChangeText={phoneNumber => updateDoctor({ phoneNumber })} keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" autoCapitalize="none" placeholder={t("phonePlaceholder")} hint={t("phoneHint")} error={fieldError("doctorPhoneNumber")} accessibilityHint={fieldHint("doctorPhoneNumber", true, t("phoneHint"))} inputStyle={{ writingDirection: "ltr", textAlign: "left" }} testID="source-doctorPhoneNumber" />
      </View>}
    </View>}

    {step === "medical-needs" && <Field {...shared} ref={registerField("otherNeeds")} onBlur={markTouched("otherNeeds")} label={t("otherNeeds")} required multiline value={values.medical.otherNeeds} onChangeText={otherNeeds => updateMedical({ otherNeeds })} placeholder={t("medicalNeedsPlaceholder")} error={fieldError("otherNeeds")} accessibilityHint={fieldHint("otherNeeds", true)} inputStyle={{ minHeight: 160 }} testID="source-otherNeeds" />}

    <AccountPrivacy visible={privacyVisible} onClose={() => setPrivacyVisible(false)} openerRef={privacyOpener} language={language} />
    <Sheet visible={guideVisible} onClose={() => setGuideVisible(false)} openerRef={guideOpener} title={t("documentGuideTitle")} closeLabel={t("close")} isRTL={isRTL} corner="square" largeTitle expanded testID="basic-plan-document-guide">
      {(["guideBody", "guideIdentity", "guideImmigration", "guideStay", "guideAccess"] as const).map(key => <Text key={key} className={`mb-5 font-ready text-ready-body text-ready-ink ${alignment}`} style={copyStyle}>{t(key)}</Text>)}
    </Sheet>
  </View>;
}
