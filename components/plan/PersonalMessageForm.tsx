import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { getBasicPlanMessageText } from "../../lib/plan/basic-plan-draft";
import { contactToRecipient, normalizeUSContactPhone, validatePersonalMessage } from "../../lib/plan/personal-message";
import type { GeneratedPersonalMessage } from "../../lib/plan/personal-message";
import type { BasicPlanContact, BasicPlanMessageDraft } from "../../types/basic-plan";
import type { PersonalContactImportResult } from "../../types/personal-contact-import";
import { ActionButton, Field, readyTheme, RecipientRow, Sheet } from "../ui";
import { PersonalContactSheet } from "./PersonalContactSheet";
import type { PersonalContactInput } from "./PersonalContactSheet";

export interface PersonalMessageFormProps {
  language: AppLanguage;
  message: BasicPlanMessageDraft;
  generated: GeneratedPersonalMessage;
  sourceChanged: boolean;
  contacts: BasicPlanContact[];
  disabled?: boolean;
  validationAttempt?: number;
  onChange: (message: BasicPlanMessageDraft) => void;
  /** Called after the user explicitly confirms replacing any custom prose. */
  onRegenerate: () => Promise<void>;
  onApplyMessage: (text: string) => Promise<void>;
  onApplyContact: (fields: PersonalContactInput) => Promise<void>;
  onSelectExistingContact: (contactId: string, replacingContactId?: string) => Promise<void>;
  onImportContacts?: () => Promise<PersonalContactImportResult>;
}

/** Presentation only: no storage, device permissions or delivery calls. */
export function PersonalMessageForm({ language, message, generated, sourceChanged, contacts, disabled: parentDisabled = false, validationAttempt = 0, onChange, onRegenerate, onApplyMessage, onApplyContact, onSelectExistingContact, onImportContacts }: PersonalMessageFormProps) {
  const { t } = usePageTranslation("basic-plan-personal", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [editing, setEditing] = useState(false);
  const [operation, setOperation] = useState<"message" | "regenerate" | null>(null);
  const [operationError, setOperationError] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const disabled = parentDisabled || operation !== null;
  const [editText, setEditText] = useState("");
  const [regenerating, setRegenerating] = useState(false);
  const [contactVisible, setContactVisible] = useState(false);
  const [editContact, setEditContact] = useState<BasicPlanContact | undefined>();
  const [selectionError, setSelectionError] = useState<"personalRecipientsInvalid" | "personalRecipientsDuplicate" | null>(null);
  const editorOpener = useRef<View>(null);
  const contactOpener = useRef<View>(null);
  const regenerateOpener = useRef<View>(null);
  const errors = validatePersonalMessage(message);
  const latest = useRef({ errors, t });
  latest.current = { errors, t };
  useEffect(() => {
    if (validationAttempt > 0) {
      const error = latest.current.errors.text ?? latest.current.errors.recipients;
      if (error) AccessibilityInfo.announceForAccessibility(latest.current.t(error));
    }
  }, [validationAttempt]);
  const available = contacts.filter(contact => !message.recipients.some(recipient => recipient.contactId === contact.id));
  const showContact = (contact?: BasicPlanContact) => {
    if (disabled) return;
    setEditContact(contact); setContactVisible(true);
  };
  const remove = (id: string) => {
    if (disabled) return;
    setSelectionError(null);
    onChange({ ...message, recipients: message.recipients.filter(recipient => recipient.contactId !== id) });
  };
  const select = (contact: BasicPlanContact) => {
    if (disabled) return;
    try {
      const snapshot = contactToRecipient(contact);
      if (message.recipients.some(recipient => normalizeUSContactPhone(recipient.phoneNumber) === snapshot.phoneNumber)) {
        setSelectionError("personalRecipientsDuplicate"); return;
      }
      setSelectionError(null);
      onChange({ ...message, recipients: [...message.recipients, snapshot] });
    } catch { setSelectionError("personalRecipientsInvalid"); }
  };
  const applyMessage = async () => {
    if (disabled || pending.current) return;
    pending.current = true; setOperation("message"); setOperationError(false);
    try { await onApplyMessage(editText); if (alive.current) setEditing(false); }
    catch { if (alive.current) setOperationError(true); }
    finally { pending.current = false; if (alive.current) setOperation(null); }
  };
  const regenerate = async () => {
    if (disabled || pending.current) return;
    pending.current = true; setOperation("regenerate"); setOperationError(false);
    try { await onRegenerate(); if (alive.current) setRegenerating(false); }
    catch { if (alive.current) setOperationError(true); }
    finally { pending.current = false; if (alive.current) setOperation(null); }
  };
  const canHighlight = message.customText === null && message.generatedText === generated.text;
  return <View testID="personal-message-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("title")}</Text>
    <Text className={`mt-2 mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("body")}</Text>
    {sourceChanged && <View className="mb-4 rounded-ready-field border border-ready-outline bg-ready-surface p-3" testID="personal-source-changed">
      <Text accessibilityLiveRegion="polite" className={`font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("sourceChanged")}</Text>
    </View>}
    <View className="rounded-ready-field border border-ready-outline bg-ready-background p-4" testID="personal-message-preview">
      <Text className={`mb-2 font-ready-medium text-ready-caption text-ready-muted ${alignment}`}>{t(message.customText === null ? "generatedLabel" : "customLabel")}</Text>
      <Text selectable className={`font-ready text-ready-caption text-ready-ink ${alignment}`} style={{ writingDirection: isRTL ? "rtl" : "ltr", lineHeight: 21 }} testID="personal-message-text">
        {canHighlight ? generated.segments.map((segment, index) => <Text key={index} testID={segment.source ? `personal-source-value-${index}` : undefined} style={segment.source ? { color: readyTheme.colors.primary, backgroundColor: readyTheme.colors.tonal, fontFamily: "ReadyRobotoMedium" } : undefined}>{segment.text}</Text>) : getBasicPlanMessageText(message)}
      </Text>
      <ActionButton ref={editorOpener} label={t("editMessage")} variant="text" disabled={disabled} onPress={() => { if (!disabled) { setOperationError(false); setEditText(getBasicPlanMessageText(message)); setEditing(true); } }} />
    </View>
    {(sourceChanged || message.customText !== null) && <ActionButton ref={regenerateOpener} label={t("regenerate")} variant="text" disabled={disabled} onPress={() => {
      if (disabled) return;
      setOperationError(false);
      if (message.customText !== null) setRegenerating(true);
      else void regenerate();
    }} />}
    {operationError && !editing && !regenerating && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("personalSaveError")}</Text>}
    {validationAttempt > 0 && errors.text && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(errors.text)}</Text>}
    <Text className={`mt-3 font-ready text-ready-caption text-ready-muted ${alignment}`}>{t("onlyWhenAlert")}</Text>
    <Text accessibilityRole="header" className={`mt-6 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("chooseRecipients")}</Text>
    <Text className={`mt-1 mb-2 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("recipientsBody")}</Text>
    {message.recipients.map(recipient => {
      const bookContact = contacts.find(candidate => candidate.id === recipient.contactId);
      // Edit the invoking message's reviewed snapshot. A reusable book entry may
      // still hold an older phone or relationship after another editor changed
      // this saved message. Name parts are reusable only for the same exact name.
      const contact = {
        id: recipient.contactId, displayName: recipient.name,
        firstName: bookContact?.displayName === recipient.name ? bookContact.firstName : "",
        lastName: bookContact?.displayName === recipient.name ? bookContact.lastName : "",
        phoneNumber: recipient.phoneNumber, relationship: recipient.relationship,
      };
      return <View key={recipient.contactId} testID={`personal-selected-${recipient.contactId}`} className="mb-2 border-b border-ready-border pb-2">
        <RecipientRow name={recipient.name} detail={[recipient.relationship, recipient.phoneNumber].filter(Boolean).join(" · ")} selected disabled={disabled} isRTL={isRTL} selectionLabel={t("selectContact")} onPress={() => remove(recipient.contactId)} testID={`personal-recipient-${recipient.contactId}`} />
        <View className="flex-row flex-wrap" style={{ justifyContent: isRTL ? "flex-end" : "flex-start" }}>
          {contact && <Pressable accessibilityRole="button" accessibilityLabel={`${t("editContact")}: ${recipient.name}`} disabled={disabled} accessibilityState={{ disabled }} className="min-h-ready-touch min-w-ready-touch flex-row items-center px-2" onPress={() => showContact(contact)} testID={`personal-edit-${recipient.contactId}`}>
            <Ionicons name="pencil-outline" size={16} color={readyTheme.colors.primary} accessible={false} />
            <Text className="mx-2 font-ready-medium text-ready-caption text-ready-primary">{t("editContact")}</Text>
          </Pressable>}
          <ActionButton label={t("removeRecipient")} accessibilityLabel={`${t("removeRecipient")}: ${recipient.name}`} variant="text" disabled={disabled} onPress={() => remove(recipient.contactId)} style={{ paddingHorizontal: 8 }} />
        </View>
      </View>;
    })}
    {contacts.length === 0 && <Text className={`my-2 font-ready text-ready-caption text-ready-muted ${alignment}`}>{t("noContacts")}</Text>}
    {available.length > 0 && <View className="mt-3" testID="personal-available-contacts">
      <Text className={`font-ready-medium text-ready-caption text-ready-muted ${alignment}`}>{t("availableContacts")}</Text>
      {available.map(contact => <RecipientRow key={contact.id} name={contact.displayName} detail={[contact.relationship, contact.phoneNumber].filter(Boolean).join(" · ")} selected={false} disabled={disabled} isRTL={isRTL} selectionLabel={t("selectContact")} onPress={() => select(contact)} testID={`personal-available-${contact.id}`} />)}
    </View>}
    {(selectionError || (validationAttempt > 0 && errors.recipients)) && <Text accessibilityRole="alert" className={`my-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(selectionError ?? errors.recipients!)}</Text>}
    <ActionButton ref={contactOpener} label={t(contacts.length ? "addAnotherContact" : "addContact")} variant="secondary" corner="square" disabled={disabled} onPress={() => showContact()} style={{ marginTop: 12 }} />

    <Sheet visible={editing} title={t("editorTitle")} closeLabel={t("cancel")} onClose={() => { if (!pending.current) setEditing(false); }} openerRef={editorOpener} isRTL={isRTL} corner="square" largeTitle testID="personal-message-editor">
      <Field label={t("messageLabel")} value={editText} multiline isRTL={isRTL} editable={!disabled} onChangeText={text => { if (!disabled) setEditText(text); }} doneButtonText={t("done")} inputStyle={{ minHeight: 240, writingDirection: isRTL ? "rtl" : "ltr" }} testID="personal-message-editor-input" />
      {operationError && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("personalSaveError")}</Text>}
      <View style={{ gap: 8 }} className="mt-3">
        <ActionButton label={t("saveEdits")} disabled={disabled} loading={operation === "message"} onPress={() => { void applyMessage(); }} />
        <ActionButton label={t("cancel")} variant="text" disabled={operation !== null} onPress={() => setEditing(false)} />
      </View>
    </Sheet>
    <Sheet visible={regenerating} title={t("regenerateTitle")} closeLabel={t("cancel")} onClose={() => { if (!pending.current) setRegenerating(false); }} openerRef={regenerateOpener} isRTL={isRTL} testID="personal-regenerate-confirmation">
      <Text className={`mb-4 font-ready text-ready-body text-ready-ink ${alignment}`}>{t("regenerateBody")}</Text>
      {operationError && <Text accessibilityRole="alert" className={`mb-3 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("personalSaveError")}</Text>}
      <ActionButton label={t("replaceMessage")} disabled={disabled} loading={operation === "regenerate"} onPress={() => { void regenerate(); }} />
      <ActionButton label={t("cancel")} variant="text" disabled={operation !== null} onPress={() => setRegenerating(false)} />
    </Sheet>
    <PersonalContactSheet language={language} visible={contactVisible} initialContact={editContact} contacts={contacts} disabled={disabled}
      onClose={() => setContactVisible(false)} onApply={onApplyContact} onSelectExisting={onSelectExistingContact} onImportContacts={onImportContacts} openerRef={contactOpener} />
  </View>;
}
