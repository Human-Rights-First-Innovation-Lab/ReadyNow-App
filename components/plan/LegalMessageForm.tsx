import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { getBasicPlanMessageText } from "../../lib/plan/basic-plan-draft";
import type { LegalMessageErrors } from "../../lib/plan/basic-plan-legal";
import type { GeneratedPersonalMessage } from "../../lib/plan/personal-message";
import type { BasicPlanMessageDraft, BasicPlanRecipientSnapshot } from "../../types/basic-plan";
import { ActionButton, Field, readyTheme, Sheet } from "../ui";

export interface LegalMessageFormProps {
  language: AppLanguage;
  message: BasicPlanMessageDraft;
  generated: GeneratedPersonalMessage;
  sourceChanged: boolean;
  lawyerChanged: boolean;
  currentLawyer: BasicPlanRecipientSnapshot | null;
  errors?: LegalMessageErrors;
  disabled?: boolean;
  validationAttempt?: number;
  onApplyMessage: (text: string) => Promise<void>;
  onRegenerate: () => Promise<void>;
  onReviewLawyer: () => Promise<void>;
  onEditLawyer: () => void;
}

/** Exact native prose editing and one explicitly reviewed lawyer recipient. */
export function LegalMessageForm({ language, message, generated, sourceChanged, lawyerChanged, currentLawyer, errors = {}, disabled: parentDisabled = false, validationAttempt = 0, onApplyMessage, onRegenerate, onReviewLawyer, onEditLawyer }: LegalMessageFormProps) {
  const { t } = usePageTranslation("basic-plan-legal", language);
  const { t: p } = usePageTranslation("basic-plan-personal", language);
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";
  const [editing, setEditing] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [editText, setEditText] = useState("");
  const [operation, setOperation] = useState<"message" | "regenerate" | "lawyer" | null>(null);
  const [operationError, setOperationError] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  const editorOpener = useRef<View>(null);
  const regenerateOpener = useRef<View>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const latest = useRef({ errors, t }); latest.current = { errors, t };
  useEffect(() => {
    if (validationAttempt > 0) {
      const error = latest.current.errors.lawyer ?? latest.current.errors.text ?? latest.current.errors.recipients;
      if (error) AccessibilityInfo.announceForAccessibility(latest.current.t(error));
    }
  }, [validationAttempt]);
  const disabled = parentDisabled || operation !== null;
  const apply = async (kind: "message" | "regenerate" | "lawyer") => {
    if (disabled || pending.current) return;
    pending.current = true; setOperation(kind); setOperationError(false);
    try {
      if (kind === "message") await onApplyMessage(editText);
      else if (kind === "regenerate") await onRegenerate();
      else await onReviewLawyer();
      if (alive.current) { if (kind === "message") setEditing(false); if (kind === "regenerate") setRegenerating(false); }
    } catch { if (alive.current) setOperationError(true); }
    finally { pending.current = false; if (alive.current) setOperation(null); }
  };
  const canHighlight = message.customText === null && message.generatedText === generated.text;
  const savedLawyer = message.recipients[0];
  return <View testID="legal-message-form" style={{ direction: isRTL ? "rtl" : "ltr" }}>
    <Text accessibilityRole="header" className={`mt-4 font-ready text-ready-ink ${alignment}`} style={{ fontSize: 28, lineHeight: 36 }}>{t("messageTitle")}</Text>
    <Text className={`mt-2 mb-4 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("messageBody")}</Text>
    {sourceChanged && <View className="mb-4 rounded-ready-field border border-ready-outline bg-ready-surface p-3" testID="legal-source-changed"><Text accessibilityLiveRegion="polite" className={`font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("sourceChanged")}</Text></View>}
    <View className="rounded-ready-field border border-ready-outline bg-ready-background p-4" testID="legal-message-preview">
      <Text className={`mb-2 font-ready-medium text-ready-caption text-ready-muted ${alignment}`}>{p(message.customText === null ? "generatedLabel" : "customLabel")}</Text>
      <Text selectable className={`font-ready text-ready-caption text-ready-ink ${alignment}`} style={{ writingDirection: isRTL ? "rtl" : "ltr", lineHeight: 21 }} testID="legal-message-text">
        {canHighlight ? generated.segments.map((segment, index) => <Text key={index} testID={segment.source ? `legal-source-value-${index}` : undefined} style={segment.source ? { color: readyTheme.colors.primary, backgroundColor: readyTheme.colors.tonal, fontFamily: "ReadyRobotoMedium" } : undefined}>{segment.text}</Text>) : getBasicPlanMessageText(message)}
      </Text>
      <ActionButton ref={editorOpener} label={p("editMessage")} variant="text" disabled={disabled} onPress={() => { if (!disabled) { setOperationError(false); setEditText(getBasicPlanMessageText(message)); setEditing(true); } }} />
    </View>
    {(sourceChanged || message.customText !== null) && <ActionButton ref={regenerateOpener} label={p("regenerate")} variant="text" disabled={disabled} onPress={() => { if (disabled) return; setOperationError(false); if (message.customText !== null) setRegenerating(true); else void apply("regenerate"); }} />}
    {operationError && !editing && !regenerating && <Text accessibilityRole="alert" className={`my-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("legalSaveError")}</Text>}
    {validationAttempt > 0 && errors.text && <Text accessibilityRole="alert" className={`my-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t(errors.text)}</Text>}
    <Text className={`mt-3 font-ready text-ready-caption text-ready-muted ${alignment}`}>{p("onlyWhenAlert")}</Text>
    <Text accessibilityRole="header" className={`mt-6 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{t("recipientTitle")}</Text>
    <Text className={`mt-1 mb-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("recipientBody")}</Text>
    {savedLawyer ? <View className="rounded-ready-field border border-ready-outline p-3" testID="legal-lawyer-recipient">
      <Text className={`font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{savedLawyer.name}</Text>
      <Text className={`mt-1 font-ready text-ready-caption text-ready-ink ${alignment}`} style={{ writingDirection: "ltr", textAlign: "left" }}>{savedLawyer.phoneNumber}</Text>
    </View> : <Text className={`font-ready text-ready-caption text-ready-error ${alignment}`}>{t("legalLawyerRecipientRequired")}</Text>}
    <ActionButton label={t("editLawyer")} variant="text" disabled={disabled} onPress={() => { if (!disabled) onEditLawyer(); }} />
    {lawyerChanged && <View className="mb-3 rounded-ready-field border border-ready-outline bg-ready-surface p-3" testID="legal-lawyer-changed">
      <Text accessibilityLiveRegion="polite" className={`font-ready text-ready-caption text-ready-ink ${alignment}`}>{t("lawyerChanged")}</Text>
      {currentLawyer && <><Text className={`mt-2 font-ready-medium text-ready-body text-ready-ink ${alignment}`}>{currentLawyer.name}</Text><Text className={`font-ready text-ready-caption text-ready-ink ${alignment}`} style={{ writingDirection: "ltr", textAlign: "left" }}>{currentLawyer.phoneNumber}</Text></>}
      <ActionButton label={t("reviewLawyer")} variant="secondary" disabled={disabled || !currentLawyer} loading={operation === "lawyer"} onPress={() => { void apply("lawyer"); }} />
    </View>}
    {validationAttempt > 0 && (errors.lawyer || errors.recipients) && <Text accessibilityRole="alert" className={`mb-3 font-ready text-ready-caption text-ready-error ${alignment}`}>{t((errors.lawyer ?? errors.recipients)!)}</Text>}
    <Sheet visible={editing} title={p("editorTitle")} closeLabel={p("cancel")} onClose={() => { if (!pending.current) setEditing(false); }} openerRef={editorOpener} isRTL={isRTL} corner="square" largeTitle testID="legal-message-editor">
      <Field label={p("messageLabel")} value={editText} multiline isRTL={isRTL} editable={!disabled} onChangeText={text => { if (!disabled) setEditText(text); }} doneButtonText={p("done")} inputStyle={{ minHeight: 240, writingDirection: isRTL ? "rtl" : "ltr" }} testID="legal-message-editor-input" />
      {operationError && <Text accessibilityRole="alert" className={`mt-2 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("legalSaveError")}</Text>}
      <View style={{ gap: 8 }} className="mt-3"><ActionButton label={p("saveEdits")} disabled={disabled} loading={operation === "message"} onPress={() => { void apply("message"); }} /><ActionButton label={p("cancel")} variant="text" disabled={operation !== null} onPress={() => setEditing(false)} /></View>
    </Sheet>
    <Sheet visible={regenerating} title={p("regenerateTitle")} closeLabel={p("cancel")} onClose={() => { if (!pending.current) setRegenerating(false); }} openerRef={regenerateOpener} isRTL={isRTL} testID="legal-regenerate-confirmation">
      <Text className={`mb-4 font-ready text-ready-body text-ready-ink ${alignment}`}>{p("regenerateBody")}</Text>
      {operationError && <Text accessibilityRole="alert" className={`mb-3 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("legalSaveError")}</Text>}
      <ActionButton label={p("replaceMessage")} disabled={disabled} loading={operation === "regenerate"} onPress={() => { void apply("regenerate"); }} /><ActionButton label={p("cancel")} variant="text" disabled={operation !== null} onPress={() => setRegenerating(false)} />
    </Sheet>
  </View>;
}
