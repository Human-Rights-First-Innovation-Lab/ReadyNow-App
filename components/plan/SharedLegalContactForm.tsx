import React, { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import type { BasicPlanContact, BasicPlanRecipientSnapshot } from "../../types/basic-plan";
import type { PersonalContactImportResult } from "../../types/personal-contact-import";
import { ActionButton, RecipientRow } from "../ui";
import { PersonalContactSheet } from "./PersonalContactSheet";
import type { PersonalContactInput } from "./PersonalContactSheet";

export interface SharedLegalContactFormProps {
  language: AppLanguage;
  sharedContact: BasicPlanRecipientSnapshot | null;
  contacts: BasicPlanContact[];
  disabled?: boolean;
  error?: "legalSharedContactInvalid";
  onSelectContact: (contactId: string | null) => Promise<void>;
  onApplyContact: (fields: PersonalContactInput) => Promise<void>;
  onSelectExistingContact: (contactId: string, replacingContactId?: string) => Promise<void>;
  onImportContacts?: () => Promise<PersonalContactImportResult>;
}

/** The selected snapshot is message content only, never an alert recipient. */
export function SharedLegalContactForm({ language, sharedContact, contacts, disabled: parentDisabled = false, error: validationError, onSelectContact, onApplyContact, onSelectExistingContact, onImportContacts }: SharedLegalContactFormProps) {
  const { t } = usePageTranslation("basic-plan-legal", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState<BasicPlanContact>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const opener = useRef<View>(null);
  const disabled = parentDisabled || busy;
  const select = async (id: string | null) => {
    if (disabled || pending.current) return;
    pending.current = true; setBusy(true); setError(false);
    try { await onSelectContact(id); } catch { if (alive.current) setError(true); }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const show = (contact?: BasicPlanContact) => { if (!disabled) { setEditing(contact); setVisible(true); } };
  const selectedBook = contacts.find(contact => contact.id === sharedContact?.contactId);
  const editSnapshot = sharedContact ? { id: sharedContact.contactId, displayName: sharedContact.name, firstName: selectedBook?.displayName === sharedContact.name ? selectedBook.firstName : "", lastName: selectedBook?.displayName === sharedContact.name ? selectedBook.lastName : "", phoneNumber: sharedContact.phoneNumber, relationship: sharedContact.relationship } : undefined;
  const all = sharedContact && !contacts.some(contact => contact.id === sharedContact.contactId) ? [editSnapshot!, ...contacts] : contacts;
  return <View testID="shared-legal-contact-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("sharedTitle")}</Text>
    <Text className={`mt-2 mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("sharedBody")}</Text>
    {all.map(contact => {
      const selected = contact.id === sharedContact?.contactId;
      return <View key={contact.id} className="mb-2 border-b border-ready-border pb-2">
        <RecipientRow name={selected ? sharedContact.name : contact.displayName} detail={selected ? [sharedContact.relationship, sharedContact.phoneNumber].filter(Boolean).join(" · ") : [contact.relationship, contact.phoneNumber].filter(Boolean).join(" · ")}
          selected={selected} disabled={disabled} isRTL={isRTL} selectionLabel={t("selectSharedContact")} onPress={() => { void select(selected ? null : contact.id); }} testID={`legal-shared-${contact.id}`} />
        {selected && <ActionButton label={t("editContact")} variant="text" disabled={disabled} onPress={() => show(editSnapshot)} />}
      </View>;
    })}
    {all.length === 0 && <Text className={`mb-3 font-ready text-ready-caption text-ready-muted ${alignment}`}>{t("noContacts")}</Text>}
    {validationError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className={`my-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(validationError)}</Text>}
    {error && <Text accessibilityRole="alert" className={`my-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("legalSaveError")}</Text>}
    <ActionButton ref={opener} label={t("addContact")} variant="secondary" corner="square" disabled={disabled} onPress={() => show()} />
    <Text className={`mt-3 font-ready text-ready-caption text-ready-muted ${alignment}`}>{t("sharedOptional")}</Text>
    <PersonalContactSheet language={language} visible={visible} initialContact={editing} contacts={contacts} bodyText={t("sharedContactEditorBody")} disabled={disabled} onClose={() => setVisible(false)} onApply={onApplyContact} onSelectExisting={onSelectExistingContact} onImportContacts={onImportContacts} openerRef={opener} />
  </View>;
}
