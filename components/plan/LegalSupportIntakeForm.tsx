import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Switch, Text, TextInput, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { supportDateOfBirthFromInput, supportDateOfBirthToInput } from "../../lib/plan/basic-plan-support";
import type { BasicPlanSupportErrors } from "../../lib/plan/basic-plan-support";
import type { BasicPlanLegal, BasicPlanOwner, BasicPlanRecipientSnapshot } from "../../types/basic-plan";
import { ActionButton, Field, readyTheme } from "../ui";

export interface LegalSupportIntakeFormProps {
  language: AppLanguage;
  owner: BasicPlanOwner;
  intake: BasicPlanLegal["intake"];
  onChange: (intake: BasicPlanLegal["intake"]) => void;
  errors: BasicPlanSupportErrors;
  validationAttempt?: number;
  disabled?: boolean;
  onRequestLocation: () => Promise<void>;
  onOpenPrivacy: () => Promise<void>;
  onEditOwner: () => void;
}

/** Keeps consent separate from the OS authorization reported by the parent. */
export function LegalSupportIntakeForm({ language, owner, intake, onChange, errors, validationAttempt = 0, disabled = false, onRequestLocation, onOpenPrivacy, onEditOwner }: LegalSupportIntakeFormProps) {
  const { t } = usePageTranslation("basic-plan-support", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [touched, setTouched] = useState<Partial<Record<keyof BasicPlanSupportErrors, boolean>>>({});
  const [requesting, setRequesting] = useState(false);
  const [openingPrivacy, setOpeningPrivacy] = useState(false);
  const [requestError, setRequestError] = useState(false);
  const [privacyError, setPrivacyError] = useState(false);
  const pendingRequest = useRef(false);
  const pendingPrivacy = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const fields = useRef<Partial<Record<keyof BasicPlanSupportErrors, TextInput | null>>>({});
  const latest = useRef({ errors, t }); latest.current = { errors, t };
  useEffect(() => {
    if (validationAttempt === 0) return;
    const first = (["firstName", "lastName", "aNumber", "countryOfBirth", "dateOfBirth", "emergencyContactName", "emergencyContactPhone", "email", "locationPermission", "locationAuthorization"] as const).find(key => latest.current.errors[key]);
    if (!first) return;
    fields.current[first]?.focus();
    const error = latest.current.errors[first];
    if (error) AccessibilityInfo.announceForAccessibility(latest.current.t(error));
  }, [validationAttempt]);
  const fieldError = (key: keyof BasicPlanSupportErrors) => { const value = errors[key]; return value && (touched[key] || validationAttempt > 0) ? t(value) : undefined; };
  const markTouched = (key: keyof BasicPlanSupportErrors) => () => setTouched(previous => ({ ...previous, [key]: true }));
  const update = (patch: Partial<BasicPlanLegal["intake"]>) => { if (!disabled && !requesting) onChange({ ...intake, ...patch }); };
  const updateContact = (patch: Partial<BasicPlanRecipientSnapshot>) => update({ emergencyContact: { contactId: "", name: "", phoneNumber: "", relationship: "", ...intake.emergencyContact, ...patch } });
  const requestLocation = async () => {
    if (disabled || pendingRequest.current || intake.locationPermission !== "yes") return;
    pendingRequest.current = true; setRequesting(true); setRequestError(false);
    try { await onRequestLocation(); } catch { if (alive.current) setRequestError(true); }
    finally { pendingRequest.current = false; if (alive.current) setRequesting(false); }
  };
  const openPrivacy = async () => {
    if (disabled || pendingPrivacy.current) return;
    pendingPrivacy.current = true; setOpeningPrivacy(true); setPrivacyError(false);
    try { await onOpenPrivacy(); } catch { if (alive.current) setPrivacyError(true); }
    finally { pendingPrivacy.current = false; if (alive.current) setOpeningPrivacy(false); }
  };
  const shared = { isRTL, editable: !disabled && !requesting, doneButtonText: t("done"), autoCorrect: false };
  const fieldProps = (key: keyof BasicPlanSupportErrors) => ({ ref: (input: TextInput | null) => { fields.current[key] = input; }, onBlur: markTouched(key), error: fieldError(key), accessibilityHint: [t("requiredHint"), fieldError(key), key === "dateOfBirth" ? t("dateHint") : key === "emergencyContactPhone" ? t("phoneHint") : undefined].filter(Boolean).join(". ") });
  const authorization = intake.locationAuthorization ?? "not-requested";
  const locationCopy = ({ "not-requested": "locationNotRequested", granted: "locationGranted", denied: "locationDenied", unavailable: "locationUnavailable", error: "locationError" } as const)[authorization];
  const ownerError = (["firstName", "lastName", "aNumber"] as const).map(fieldError).find(Boolean);
  return <View testID="legal-support-intake-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("intakeTitle")}</Text>
    <Text className={`mt-2 mb-2 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("intakeBody")}</Text>
    {validationAttempt > 0 && errors.supportDecision && <Text accessibilityRole="alert" className={`mb-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(errors.supportDecision)}</Text>}
    <ActionButton label={t("privacyLink")} variant="text" disabled={disabled || openingPrivacy} loading={openingPrivacy} onPress={() => { void openPrivacy(); }} testID="support-privacy" />
    {privacyError && <Text accessibilityRole="alert" className={`mb-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("supportLinkError")}</Text>}
    <Text className={`mt-1 font-ready-medium text-ready-label text-ready-ink ${alignment}`}>{t("ownerInformation")}</Text>
    <Text className={`mt-1 font-ready text-ready-body text-ready-ink ${alignment}`} testID="support-owner-name">{[owner.firstName, owner.middleName, owner.lastName].filter(Boolean).join(" ")}</Text>
    {owner.hasANumber === "yes" && <Text className={`mt-1 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("aNumber")}: <Text style={{ writingDirection: "ltr" }}>{owner.aNumber}</Text></Text>}
    {ownerError && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{ownerError}</Text>}
    <ActionButton label={t("editOwner")} variant="text" disabled={disabled || requesting} onPress={() => { if (!disabled && !requesting) onEditOwner(); }} testID="support-edit-owner" />
    <Field {...shared} {...fieldProps("countryOfBirth")} label={t("countryOfBirth")} required value={intake.countryOfBirth} onChangeText={countryOfBirth => update({ countryOfBirth })} autoCapitalize="words" returnKeyType="next" onSubmitEditing={() => fields.current.dateOfBirth?.focus()} testID="support-countryOfBirth" />
    <Field {...shared} {...fieldProps("dateOfBirth")} label={t("dateOfBirth")} required value={supportDateOfBirthToInput(intake.dateOfBirth)} placeholder="MM/DD/YYYY" hint={t("dateHint")} onChangeText={dateOfBirth => update({ dateOfBirth: supportDateOfBirthFromInput(dateOfBirth) })} keyboardType="numbers-and-punctuation" autoCapitalize="none" inputStyle={{ writingDirection: "ltr", textAlign: "left" }} returnKeyType="next" onSubmitEditing={() => fields.current.emergencyContactName?.focus()} testID="support-dateOfBirth" />
    <Text className={`mt-4 mb-2 font-ready-medium text-ready-label text-ready-ink ${alignment}`}>{t("emergencyContact")}</Text>
    <Text className={`mb-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("emergencyContactBody")}</Text>
    <Field {...shared} {...fieldProps("emergencyContactName")} label={t("emergencyContactName")} required value={intake.emergencyContact?.name ?? ""} onChangeText={name => updateContact({ name })} autoCapitalize="words" textContentType="name" returnKeyType="next" onSubmitEditing={() => fields.current.emergencyContactPhone?.focus()} testID="support-emergencyContactName" />
    <Field {...shared} {...fieldProps("emergencyContactPhone")} label={t("emergencyContactPhone")} required value={intake.emergencyContact?.phoneNumber ?? ""} onChangeText={phoneNumber => updateContact({ phoneNumber })} keyboardType="phone-pad" textContentType="telephoneNumber" autoCapitalize="none" hint={t("phoneHint")} inputStyle={{ writingDirection: "ltr", textAlign: "left" }} returnKeyType="next" onSubmitEditing={() => fields.current.email?.focus()} testID="support-emergencyContactPhone" />
    <Field {...shared} {...fieldProps("email")} label={t("emergencyContactEmail")} required value={intake.email} onChangeText={email => update({ email })} keyboardType="email-address" autoCapitalize="none" textContentType="emailAddress" inputStyle={{ writingDirection: "ltr", textAlign: "left" }} testID="support-email" />
    <Field {...shared} label={t("emergencyContactRelationship")} value={intake.emergencyContact?.relationship ?? ""} onChangeText={relationship => updateContact({ relationship })} autoCapitalize="words" testID="support-emergencyContactRelationship" />
    <View className="mt-4 mb-2 flex-row items-center" style={{ minHeight: 48 }}>
      <Switch accessibilityLabel={t("enableLocation")} accessibilityHint={t("locationConsentHint")} accessibilityState={{ checked: intake.locationPermission === "yes", disabled: disabled || requesting }} aria-checked={intake.locationPermission === "yes"} aria-disabled={disabled || requesting} value={intake.locationPermission === "yes"} disabled={disabled || requesting} onValueChange={value => update({ locationPermission: value ? "yes" : "no" })} trackColor={{ false: readyTheme.colors.disabled, true: readyTheme.colors.primary }} testID="support-location-consent" />
      <Text className={`mx-3 flex-1 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("enableLocation")}</Text>
    </View>
    <Text className={`mb-2 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("locationBody")}</Text>
    {fieldError("locationPermission") && <Text accessibilityRole="alert" className={`mb-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{fieldError("locationPermission")}</Text>}
    <Text accessibilityLiveRegion="polite" className={`mb-3 font-ready text-ready-caption text-ready-muted ${alignment}`} testID="support-location-status">{requesting ? t("locationRequesting") : t(locationCopy)}</Text>
    {(requestError || fieldError("locationAuthorization")) && <Text accessibilityRole="alert" className={`mb-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{requestError ? t("locationError") : fieldError("locationAuthorization")}</Text>}
    {intake.locationPermission === "yes" && authorization !== "granted" && <ActionButton label={t("allowLocation")} variant="secondary" corner="square" loading={requesting} disabled={disabled || requesting} onPress={() => { void requestLocation(); }} testID="support-allow-location" />}
  </View>;
}
