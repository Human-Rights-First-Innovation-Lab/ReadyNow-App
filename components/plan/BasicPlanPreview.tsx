import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { getTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { createEmptyBasicPlanDraft } from "../../lib/plan/basic-plan-draft";
import { getBasicPlanMessageText } from "../../lib/plan/basic-plan-draft";
import { generateLegalMessage, getLegalLawyerRecipient } from "../../lib/plan/basic-plan-legal";
import { generatePersonalMessage } from "../../lib/plan/personal-message";
import { BASIC_PLAN_SOURCE_STEPS, isBasicPlanSourceStep } from "../../lib/plan/basic-plan-source";
import { getBasicPlanPermissionReview, getBasicPlanPublishedMessages, invalidateBasicPlanCompletion, validateBasicPlanCompletion } from "../../lib/plan/basic-plan-completion";
import { getBasicPlanSupportPayload } from "../../lib/plan/basic-plan-support";
import { type BasicPlanCompletion, type BasicPlanDraft, type BasicPlanLegalSupportEligibility, type BasicPlanPermissionReview, type BasicPlanSavedMessageSnapshot, type BasicPlanStep } from "../../types/basic-plan";
import { BasicPlanSourceJourney, type BasicPlanSourceDestination } from "./BasicPlanSourceJourney";
import { ActionButton } from "../ui";

export interface BasicPlanPreviewProps {
  initialLanguage: AppLanguage;
  initialStep: BasicPlanStep;
  /** Development-only visual comparison removes the synthetic preview banner. */
  presentation?: boolean;
}

/** Synthetic local state only. Deliberately imports no auth, repository or services. */
export function BasicPlanPreview(props: BasicPlanPreviewProps) {
  return <SourcePreview {...props} />;
}

const snapshot = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Earlier optional steps are synthetic skips, never production defaults. */
function syntheticSourceDraft(initialStep: BasicPlanStep): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("synthetic-preview");
  const currentIndex = !isBasicPlanSourceStep(initialStep) ? BASIC_PLAN_SOURCE_STEPS.length : BASIC_PLAN_SOURCE_STEPS.findIndex(step => step === initialStep);
  for (let index = 0; index < currentIndex; index += 1) {
    const previous = BASIC_PLAN_SOURCE_STEPS[index];
    draft.stepStatus[previous] = previous === "owner" ? "answered" : "skipped";
  }
  if (currentIndex > 0) {
    draft.values.owner.firstName = "Synthetic";
    draft.values.owner.lastName = "Example";
  }
  if (![...BASIC_PLAN_SOURCE_STEPS, "personal-message"].includes(initialStep)) {
    draft.stepStatus["personal-message"] = "answered";
    draft.messageDrafts.personal = { generatedText: generatePersonalMessage(draft, "en").text, customText: null,
      recipients: [{ contactId: "synthetic-friend", name: "Synthetic Friend", phoneNumber: "+12025550142", relationship: "Friend" }] };
    draft.values.contacts = [{ id: "synthetic-friend", displayName: "Synthetic Friend", firstName: "Synthetic", lastName: "Friend", phoneNumber: "+12025550142", relationship: "Friend" }];
  }
  if (["share-contact", "legal-message", "heads-up"].includes(initialStep)) {
    draft.values.legal.hasLawyer = "yes";
    draft.values.legal.lawyer = { firstName: "Synthetic", lastName: "Lawyer", practice: "", phoneNumber: "+12025550143" };
    draft.stepStatus["legal-choice"] = "answered";
    draft.stepStatus["lawyer-details"] = "answered";
  }
  if (["legal-message", "heads-up"].includes(initialStep)) draft.stepStatus["share-contact"] = "answered";
  if (initialStep === "lawyer-details") draft.values.legal.hasLawyer = "yes";
  if (initialStep === "legal-offer" || initialStep === "legal-intake") {
    draft.values.legal.hasLawyer = "no";
    draft.stepStatus["legal-choice"] = "answered";
    if (initialStep === "legal-intake") {
      draft.values.legal.supportDecision = "accepted";
      draft.stepStatus["legal-offer"] = "answered";
    }
  }
  if (initialStep === "heads-up") {
    draft.messageDrafts.legal = { generatedText: generateLegalMessage(draft, "en").text, customText: null, recipients: [getLegalLawyerRecipient(draft)] };
    draft.stepStatus["legal-message"] = "answered";
  }
  for (const key of ["personal", "legal"] as const) {
    const message = draft.messageDrafts[key];
    if (!message || draft.stepStatus[`${key}-message`] !== "answered") continue;
    const id = `basic-${key}:${encodeURIComponent(draft.sessionId)}`;
    const saved: BasicPlanSavedMessageSnapshot = { id, topic: key === "personal" ? "Personal Emergency" : "Legal Support", message: getBasicPlanMessageText(message),
      contacts: message.recipients.map(recipient => ({ id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber })) };
    message.publication = { messageId: id, partitionPhone: "+12025550100", pending: null, lastSavedSnapshot: saved };
  }
  draft.currentStep = initialStep;
  return draft;
}

function SourcePreview({ initialLanguage, initialStep, presentation = false }: BasicPlanPreviewProps) {
  const initial = useRef(syntheticSourceDraft(initialStep));
  const localDraft = useRef(initial.current);
  const localRevision = useRef<number | null>(isBasicPlanSourceStep(initialStep) ? null : 0);
  const localCompletion = useRef<BasicPlanCompletion | null>(null);
  const localEligibility = useRef<BasicPlanLegalSupportEligibility | undefined>(undefined);
  const savedMessages = useRef<Record<"personal" | "legal", BasicPlanSavedMessageSnapshot | null>>({ personal: initial.current.messageDrafts.personal?.publication?.lastSavedSnapshot ?? null, legal: initial.current.messageDrafts.legal?.publication?.lastSavedSnapshot ?? null });
  const contactCounter = useRef(0);
  const [generation, setGeneration] = useState(0);
  const [selectedDestination, setSelectedDestination] = useState<BasicPlanSourceDestination>("plan");
  const t = (key: Parameters<typeof getTranslation<"basic-plan">>[2]) => getTranslation("basic-plan", initialLanguage, key);
  const destinationLabel = selectedDestination === "alert" ? getTranslation("main", initialLanguage, "navAlert")
    : selectedDestination === "faq" ? getTranslation("main", initialLanguage, "navFaq")
    : selectedDestination === "settings" ? getTranslation("main", initialLanguage, "navSettings")
    : selectedDestination === "preparation" ? t("preparation")
    : selectedDestination === "import" ? t("importPlan")
    : selectedDestination === "saved-messages" ? t("savedMessages")
    : selectedDestination === "heads-up" ? t("headsUp")
    : selectedDestination === "messages" ? t("continueCreatingMessages")
    : selectedDestination === "practice" ? getTranslation("basic-plan-completion", initialLanguage, "practice")
    : selectedDestination === "more-messages" ? getTranslation("basic-plan-completion", initialLanguage, "moreMessages")
    : selectedDestination === "secure-copy" ? getTranslation("basic-plan-completion", initialLanguage, "secureCopy")
    : selectedDestination === "introduction" ? t("overviewTitle")
    : getTranslation("main", initialLanguage, "navPlan");

  const persist = async (draft: BasicPlanDraft, expectedRevision: number | null) => {
    if (expectedRevision !== localRevision.current) throw new Error("Synthetic preview revision changed.");
    localCompletion.current = invalidateBasicPlanCompletion(localCompletion.current ?? undefined, localDraft.current, draft, localEligibility.current, localEligibility.current) ?? null;
    const revision = (expectedRevision ?? 0) + 1;
    localRevision.current = revision;
    localDraft.current = snapshot(draft);
    return { schemaVersion: 1 as const, revision, draft: snapshot(draft), ...(localCompletion.current ? { completion: snapshot(localCompletion.current) } : {}), ...(localEligibility.current ? { legalSupportEligibility: snapshot(localEligibility.current) } : {}) };
  };
  const publish = async (key: "personal" | "legal", draft: BasicPlanDraft, expectedRevision: number) => {
    const message = draft.messageDrafts[key]!;
    const id = `basic-${key}:${encodeURIComponent(draft.sessionId)}`;
    const saved: BasicPlanSavedMessageSnapshot = { id, topic: key === "personal" ? "Personal Emergency" : "Legal Support", message: getBasicPlanMessageText(message),
      contacts: message.recipients.map(recipient => ({ id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber })) };
    const record = await persist({ ...draft, stepStatus: { ...draft.stepStatus, [`${key}-message`]: "answered" },
      messageDrafts: { ...draft.messageDrafts, [key]: { ...message, publication: {
        messageId: id, partitionPhone: "+12025550100", pending: null, lastSavedSnapshot: saved,
      } } } }, expectedRevision);
    savedMessages.current[key] = snapshot(saved);
    return record;
  };
  const reload = async (key: "personal" | "legal", expectedRevision: number) => {
    const message = localDraft.current.messageDrafts[key]!;
    const saved = savedMessages.current[key];
    return persist({ ...localDraft.current, messageDrafts: { ...localDraft.current.messageDrafts, [key]: {
      ...message, ...(saved ? { customText: saved.message,
        recipients: saved.contacts.map(contact => ({ contactId: contact.id, name: contact.name, phoneNumber: contact.phoneNumber, relationship: "" })) } : {}),
    } } }, expectedRevision);
  };
  const finish = async (draft: BasicPlanDraft, expectedRevision: number, review: BasicPlanPermissionReview | null) => {
    if (expectedRevision !== localRevision.current) throw new Error("Synthetic preview revision changed.");
    validateBasicPlanCompletion(draft, localEligibility.current, review);
    const currentReview = getBasicPlanPermissionReview(draft);
    const messages = getBasicPlanPublishedMessages(draft);
    if (!review || !currentReview || !messages || JSON.stringify(review) !== JSON.stringify(currentReview)) throw new Error("Review the synthetic contacts.");
    const completion: BasicPlanCompletion = { version: 1, sessionId: draft.sessionId, partitionPhone: "+12025550100", state: "complete", permissionReview: snapshot(review), messages: snapshot(messages), acknowledged: false };
    const record = await persist({ ...draft, stepStatus: { ...draft.stepStatus, "heads-up": "answered" } }, expectedRevision);
    localCompletion.current = completion;
    return { ...record, completion: snapshot(completion) };
  };
  return <View className="flex-1 bg-ready-background">
    {!presentation && <View className="px-8 py-2 bg-ready-tonal" style={{ direction: ["ar", "dr", "ps"].includes(initialLanguage) ? "rtl" : "ltr" }}>
      <Text className="font-ready-bold text-ready-caption text-ready-muted">{t("previewTitle")}</Text>
      <Text className="font-ready text-ready-caption text-ready-ink">{t("previewNotice")}</Text>
      <Text testID="preview-selected-tab" accessibilityLiveRegion="polite" className="font-ready text-ready-caption text-ready-muted">{destinationLabel}</Text>
    </View>}
    {(["practice", "more-messages", "secure-copy"] as BasicPlanSourceDestination[]).includes(selectedDestination) ? <View className="flex-1 justify-center px-8 gap-y-4">
      <Text accessibilityRole="header" className="text-center font-ready-heading text-ready-heading text-ready-primary">{destinationLabel}</Text>
      <Text className="text-center font-ready text-ready-body text-ready-ink">{t("previewNotice")}</Text>
      <ActionButton label={t("back")} onPress={() => { setSelectedDestination("plan"); setGeneration(value => value + 1); }} />
    </View> : <BasicPlanSourceJourney key={generation} language={initialLanguage} initialDraft={localDraft.current} initialRevision={localRevision.current} initialCompletion={localCompletion.current}
      assertCurrent={() => {}} protectNavigation={false}
      persist={persist}
      publishPersonal={(draft, expectedRevision) => publish("personal", draft, expectedRevision)}
      reloadPersonal={expectedRevision => reload("personal", expectedRevision)}
      publishLegal={(draft, expectedRevision) => publish("legal", draft, expectedRevision)}
      reloadLegal={expectedRevision => reload("legal", expectedRevision)}
      commitSupport={async (draft, expectedRevision, mode) => {
        const base = { version: 1 as const, sessionId: draft.sessionId };
        const eligibility: BasicPlanLegalSupportEligibility = mode === "intake" ? { ...base, state: "enabled", intake: getBasicPlanSupportPayload(draft) }
          : { ...base, state: "disabled", reason: draft.values.legal.hasLawyer === "yes" ? "has-lawyer" : draft.values.legal.supportDecision === "declined" ? "declined" : "incomplete" };
        const record = await persist(draft, expectedRevision);
        localCompletion.current = invalidateBasicPlanCompletion(localCompletion.current ?? undefined, draft, draft, localEligibility.current, eligibility) ?? null;
        localEligibility.current = eligibility;
        return { ...record, legalSupportEligibility: snapshot(eligibility), ...(localCompletion.current ? { completion: snapshot(localCompletion.current) } : {}) };
      }}
      requestLocation={async () => "granted"}
      verifyLocation={async () => "granted"}
      openSupportAbout={async () => undefined}
      copyInvitation={async () => true}
      finalizePlan={finish}
      abandonCompletion={async expectedRevision => {
        if (expectedRevision !== localRevision.current) throw new Error("Synthetic preview revision changed.");
        if (!localCompletion.current) throw new Error("No synthetic completion review.");
        const completion = { ...localCompletion.current, state: "invalidated" as const };
        const record = await persist(localDraft.current, expectedRevision);
        localCompletion.current = completion;
        return { ...record, completion: snapshot(completion) };
      }}
      acknowledgeCompletion={async expectedRevision => {
        if (expectedRevision !== localRevision.current) throw new Error("Synthetic preview revision changed.");
        if (!localCompletion.current || localCompletion.current.state !== "complete") throw new Error("Complete the synthetic plan first.");
        validateBasicPlanCompletion(localDraft.current, localEligibility.current, localCompletion.current.permissionReview);
        const completion = { ...localCompletion.current, acknowledged: true };
        const record = await persist({ ...localDraft.current, currentStep: "heads-up" }, expectedRevision);
        localCompletion.current = completion;
        return { ...record, completion: snapshot(completion) };
      }}
      createContactId={() => `synthetic-contact-${++contactCounter.current}`}
      importContact={async () => ({ status: "choose", contacts: [
        { displayName: "Synthetic Friend", firstName: "Synthetic", lastName: "Friend", phoneNumbers: [{ label: "Mobile", number: "+1 (202) 555-0142" }, { label: "Home", number: "2025550143" }] },
        { displayName: "Synthetic One Phone", firstName: "Synthetic", lastName: "", phoneNumbers: [{ label: "Mobile", number: "2025550144" }] },
        { displayName: "Synthetic Organization", firstName: "", lastName: "", phoneNumbers: [{ label: "Work", number: "2025550145" }] },
      ] })}
      onLeave={async destination => { setSelectedDestination(destination); }}
      onReload={() => { setGeneration(value => value + 1); }} />}
  </View>;
}

