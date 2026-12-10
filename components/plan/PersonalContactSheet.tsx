import React, { useEffect, useMemo, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { findDuplicatePersonalContact, validatePersonalContact } from "../../lib/plan/personal-message";
import type { PersonalContactFields } from "../../lib/plan/personal-message";
import type { BasicPlanContact } from "../../types/basic-plan";
import type { PersonalContactImportResult, PersonalImportedContact } from "../../types/personal-contact-import";
import { ActionButton, Field, Sheet } from "../ui";

export type { PersonalContactImportResult } from "../../types/personal-contact-import";
export type PersonalContactInput = PersonalContactFields & { id?: string };
export interface PersonalContactSheetProps {
  language: AppLanguage;
  visible: boolean;
  initialContact?: BasicPlanContact;
  contacts: BasicPlanContact[];
  disabled?: boolean;
  /** Invoking context can explain sharing without implying recipient assignment. */
  bodyText?: string;
  onClose: () => void;
  /** Must resolve only after the parent durably saves this contact and assignment. */
  onApply: (fields: PersonalContactInput) => Promise<void>;
  onSelectExisting: (contactId: string, replacingContactId?: string) => Promise<void>;
  onImportContacts?: () => Promise<PersonalContactImportResult>;
  openerRef?: React.RefObject<View | null>;
}
const emptyFields = (): PersonalContactFields => ({ firstName: "", lastName: "", phoneNumber: "", relationship: "" });

/** Local editor: Cancel/import never mutate the reusable contact or recipient. */
export function PersonalContactSheet({ language, visible, initialContact, contacts, disabled = false, bodyText, onClose, onApply, onSelectExisting, onImportContacts, openerRef }: PersonalContactSheetProps) {
  const { t } = usePageTranslation("basic-plan-personal", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [fields, setFields] = useState<PersonalContactFields>(emptyFields);
  const [touched, setTouched] = useState<Partial<Record<keyof PersonalContactFields, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"contactSaveError" | "importDenied" | "importUnavailable" | "importEmpty" | "importError" | null>(null);
  const [imported, setImported] = useState<Extract<PersonalContactImportResult, { status: "picked" }>["contact"] | null>(null);
  const [choices, setChoices] = useState<PersonalImportedContact[] | null>(null);
  const [search, setSearch] = useState("");
  const pending = useRef(false);
  const epoch = useRef(0);
  const alive = useRef(true);
  const inputs = useRef<Partial<Record<keyof PersonalContactFields, TextInput | null>>>({});
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current += 1; }; }, []);
  useEffect(() => {
    epoch.current += 1;
    pending.current = false;
    setBusy(false);
    setFields(initialContact ? { firstName: initialContact.firstName, lastName: initialContact.lastName, phoneNumber: initialContact.phoneNumber, relationship: initialContact.relationship } : emptyFields());
    setTouched({}); setError(null); setImported(null); setChoices(null); setSearch("");
  }, [visible, initialContact]);
  const errors = validatePersonalContact(fields);
  const duplicate = findDuplicatePersonalContact(contacts, fields.phoneNumber, initialContact?.id);
  const blocked = disabled || busy;
  const close = () => { if (!busy && !pending.current) { epoch.current += 1; setChoices(null); setSearch(""); setImported(null); onClose(); } };
  const filteredChoices = useMemo(() => {
    if (!choices) return [];
    const query = search.trim().toLocaleLowerCase();
    const digits = /^[+\d\s().-]+$/.test(query) ? query.replace(/\D/g, "") : "";
    return choices.filter(contact => !query || [contact.displayName, contact.firstName, contact.lastName, ...contact.phoneNumbers.map(phone => phone.number)].some(value => value.toLocaleLowerCase().includes(query)) || Boolean(digits && contact.phoneNumbers.some(phone => phone.number.replace(/\D/g, "").includes(digits))));
  }, [choices, search]);
  const pickContact = (contact: PersonalImportedContact) => {
    setChoices(null); setSearch(""); setError(null);
    // Native name components are never inferred from display names or numbers.
    // A new person without a number must not inherit the previous manual phone.
    if (contact.phoneNumbers.length === 0) {
      setFields(previous => ({ ...previous, firstName: contact.firstName, lastName: contact.lastName, phoneNumber: "" }));
      setError("importEmpty");
    } else if (contact.phoneNumbers.length === 1) {
      setFields(previous => ({ ...previous, firstName: contact.firstName, lastName: contact.lastName, phoneNumber: contact.phoneNumbers[0].number }));
    } else setImported(contact);
  };
  const change = (key: keyof PersonalContactFields, value: string) => {
    if (blocked || pending.current) return;
    setFields(previous => ({ ...previous, [key]: value })); setError(null);
  };
  const apply = async (existingId?: string) => {
    if (blocked || pending.current) return;
    if (!existingId && (Object.keys(errors).length || duplicate)) {
      setTouched({ firstName: true, phoneNumber: true });
      const first = Object.keys(errors)[0] as keyof PersonalContactFields | undefined;
      if (first) inputs.current[first]?.focus();
      return;
    }
    pending.current = true; setBusy(true); setError(null);
    const request = epoch.current;
    try {
      if (existingId) await onSelectExisting(existingId, initialContact?.id);
      else await onApply({ ...fields, ...(initialContact ? { id: initialContact.id } : {}) });
      if (alive.current && request === epoch.current) onClose();
    } catch {
      if (alive.current && request === epoch.current) setError("contactSaveError");
    } finally {
      if (alive.current && request === epoch.current) { pending.current = false; setBusy(false); }
    }
  };
  const importContact = async () => {
    if (blocked || pending.current) return;
    if (!onImportContacts) { setError("importUnavailable"); return; }
    pending.current = true; setBusy(true); setError(null);
    const request = epoch.current;
    try {
      const result = await onImportContacts();
      if (!alive.current || request !== epoch.current) return;
      if (result.status === "cancelled") return;
      if (result.status === "choose") {
        setChoices(result.contacts); setSearch(""); setImported(null);
        return;
      }
      if (result.status !== "picked") {
        setError(result.status === "denied" ? "importDenied" : result.status === "unavailable" ? "importUnavailable" : "importError");
        return;
      }
      pickContact(result.contact);
    } catch {
      if (alive.current && request === epoch.current) setError("importError");
    } finally {
      if (alive.current && request === epoch.current) { pending.current = false; setBusy(false); }
    }
  };
  const field = (key: keyof PersonalContactFields, required: boolean, next?: keyof PersonalContactFields) => {
    const translatedError = touched[key] && errors[key] ? t(errors[key]) : undefined;
    return <Field key={key} ref={input => { inputs.current[key] = input; }} label={t(key)} required={required}
      value={fields[key]} editable={!blocked} isRTL={isRTL} onChangeText={value => change(key, value)}
      onBlur={() => setTouched(previous => ({ ...previous, [key]: true }))} error={translatedError}
      accessibilityHint={[required ? t("requiredHint") : undefined, translatedError ?? (key === "phoneNumber" ? t("phoneHint") : undefined)].filter(Boolean).join(". ") || undefined}
      autoCorrect={false} autoCapitalize={key === "phoneNumber" ? "none" : "words"} doneButtonText={t("done")}
      keyboardType={key === "phoneNumber" ? "phone-pad" : "default"} textContentType={key === "phoneNumber" ? "telephoneNumber" : key === "firstName" ? "givenName" : key === "lastName" ? "familyName" : "none"}
      inputStyle={key === "phoneNumber" ? { writingDirection: "ltr", textAlign: "left" } : undefined}
      hint={key === "phoneNumber" ? t("phoneHint") : undefined} returnKeyType={next ? "next" : "done"}
      onSubmitEditing={() => { if (next) inputs.current[next]?.focus(); }} testID={`personal-contact-${key}`} />;
  };
  return <Sheet visible={visible} title={t(initialContact ? "editContactTitle" : "contactTitle")} closeLabel={t("cancel")} onClose={close} openerRef={openerRef} isRTL={isRTL} corner="square" largeTitle testID="personal-contact-sheet">
    <Text className={`mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{bodyText ?? t("contactBody")}</Text>
    {choices !== null ? <View testID="personal-contact-person-options">
      <Text accessibilityRole="header" className={`mb-3 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("choosePhoneContact")}</Text>
      <Field label={t("searchContacts")} value={search} onChangeText={value => { if (!blocked) setSearch(value); }} editable={!blocked} isRTL={isRTL} autoCorrect={false} autoCapitalize="none" doneButtonText={t("done")} testID="personal-contact-search" />
      <ActionButton label={t("cancel")} variant="text" disabled={blocked} testID="personal-contact-picker-cancel" onPress={() => { setChoices(null); setSearch(""); }} />
      {filteredChoices.length > 50 && <Text accessibilityLiveRegion="polite" className={`my-2 font-ready text-ready-caption text-ready-muted ${alignment}`}>{t("contactsTruncated")}</Text>}
      {filteredChoices.length === 0 && <Text accessibilityLiveRegion="polite" className={`my-3 font-ready text-ready-body text-ready-muted ${alignment}`}>{t(choices.length ? "contactsNoMatches" : "contactsEmpty")}</Text>}
      {filteredChoices.slice(0, 50).map((contact, index) => <ActionButton key={index} label={contact.displayName.trim() || contact.phoneNumbers[0]?.number || t("unnamedContact")} variant="secondary" disabled={blocked} testID={`personal-import-contact-${index}`} onPress={() => { if (!blocked) pickContact(contact); }} style={{ marginBottom: 8 }} />)}
    </View> : imported ? <View testID="personal-contact-phone-options">
      <Text accessibilityRole="header" className={`mb-3 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("chooseNumber")}</Text>
      <Text className={`mb-2 font-ready text-ready-body text-ready-ink ${alignment}`}>{imported.displayName}</Text>
      {imported.phoneNumbers.map((phone, index) => <ActionButton key={`${index}-${phone.label}`} label={[phone.label, phone.number].filter(Boolean).join(": ")} variant="secondary" disabled={blocked} testID={`personal-import-phone-${index}`} onPress={() => {
        if (blocked) return;
        setFields(previous => ({ ...previous, firstName: imported.firstName, lastName: imported.lastName, phoneNumber: phone.number }));
        setImported(null); setError(null);
      }} style={{ marginBottom: 8 }} />)}
      <ActionButton label={t("cancel")} variant="text" disabled={blocked} onPress={() => setImported(null)} />
    </View> : <>
      <ActionButton label={t("importFromPhone")} variant="secondary" disabled={blocked} loading={busy && pending.current} onPress={() => { void importContact(); }} />
      <View className="mt-4">{field("firstName", true, "lastName")}{field("lastName", false, "relationship")}{field("relationship", false, "phoneNumber")}{field("phoneNumber", true)}</View>
      {duplicate && <View className="my-2" testID="personal-contact-duplicate">
        <Text accessibilityLiveRegion="polite" className={`font-ready text-ready-caption text-ready-error ${alignment}`}>{t("duplicateContact")}</Text>
        <Text className={`mt-1 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{duplicate.displayName}</Text>
        <ActionButton label={t("useExistingContact")} variant="text" disabled={blocked} onPress={() => { void apply(duplicate.id); }} />
      </View>}
      {error && <Text accessibilityRole="alert" className={`my-3 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(error)}</Text>}
      <View style={{ gap: 8 }} className="mt-3">
        <ActionButton label={t(initialContact ? "apply" : "add")} disabled={blocked || Object.keys(errors).length > 0 || Boolean(duplicate)} loading={busy} onPress={() => { void apply(); }} />
        <ActionButton label={t("cancel")} variant="text" disabled={busy} onPress={close} />
      </View>
    </>}
  </Sheet>;
}
