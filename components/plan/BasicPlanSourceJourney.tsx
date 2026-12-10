import React, { useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, Linking, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import type { NavigationAction } from "@react-navigation/native";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { isBasicPlanRecord } from "../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../lib/plan/basic-plan-errors";
import {
  getBasicPlanSourceErrors, isBasicPlanSourceStep,
  prepareBasicPlanSourceSave,
} from "../../lib/plan/basic-plan-source";
import {
  generateLegalMessage, getBasicPlanLegalErrors,
  getLegalLawyerRecipient, initializeLegalMessage, isBasicPlanLegalFormStep,
  prepareBasicPlanLegalSave, regenerateLegalMessage, updateLegalLawyerRecipient, validateLegalMessage,
} from "../../lib/plan/basic-plan-legal";
import { acknowledgeBasicPlanSupport, getBasicPlanSupportErrors, getBasicPlanSupportPayload, getBasicPlanSupportResumeStep, prepareBasicPlanSupportSave } from "../../lib/plan/basic-plan-support";
import { equalBasicPlanCompletionValue, getBasicPlanPermissionRecipients, getBasicPlanPermissionReview } from "../../lib/plan/basic-plan-completion";
import { getBasicPlanProgress } from "../../lib/plan/basic-plan-steps";
import { contactToRecipient, createPersonalContact, findDuplicatePersonalContact, generatePersonalMessage, initializePersonalMessage, regeneratePersonalMessage, validatePersonalMessage } from "../../lib/plan/personal-message";
import type { BasicPlanCompletion, BasicPlanDraft, BasicPlanMessageDraft, BasicPlanPermissionReview, BasicPlanRecord, BasicPlanStep, BasicPlanValues } from "../../types/basic-plan";
import type { PersonalContactImportResult } from "../../types/personal-contact-import";
import { ActionButton, readyTheme, Sheet } from "../ui";
import { BasicPlanShell } from "./BasicPlanShell";
import type { BasicPlanNavigationTab } from "./BasicPlanShell";
import { BasicPlanSourceForm } from "./BasicPlanSourceForm";
import { PersonalMessageForm } from "./PersonalMessageForm";
import { BasicPlanLegalForm } from "./BasicPlanLegalForm";
import { SharedLegalContactForm } from "./SharedLegalContactForm";
import { LegalMessageForm } from "./LegalMessageForm";
import { LegalSupportOfferForm } from "./LegalSupportOfferForm";
import { LegalSupportIntakeForm } from "./LegalSupportIntakeForm";
import { BasicPlanHeadsUp } from "./BasicPlanHeadsUp";
import { BasicPlanComplete } from "./BasicPlanComplete";
import type { PersonalContactInput } from "./PersonalContactSheet";

export type BasicPlanSourceDestination = BasicPlanNavigationTab | "introduction" | "messages" | "preparation" | "import" | "saved-messages" | "heads-up" | "practice" | "more-messages" | "secure-copy";
export interface BasicPlanSourceJourneyProps {
  language: AppLanguage;
  initialDraft: BasicPlanDraft;
  initialRevision: number | null;
  initialCompletion?: BasicPlanCompletion | null;
  persist: (draft: BasicPlanDraft, expectedRevision: number | null) => Promise<BasicPlanRecord>;
  assertCurrent: () => void;
  onLeave: (destination: BasicPlanSourceDestination) => Promise<void>;
  onReload: () => void;
  publishPersonal?: (draft: BasicPlanDraft, expectedRevision: number) => Promise<BasicPlanRecord>;
  reloadPersonal?: (expectedRevision: number) => Promise<BasicPlanRecord>;
  publishLegal?: (draft: BasicPlanDraft, expectedRevision: number) => Promise<BasicPlanRecord>;
  reloadLegal?: (expectedRevision: number) => Promise<BasicPlanRecord>;
  commitSupport?: (draft: BasicPlanDraft, expectedRevision: number, mode: "branch" | "offer" | "intake") => Promise<BasicPlanRecord>;
  requestLocation?: () => Promise<NonNullable<BasicPlanValues["legal"]["intake"]["locationAuthorization"]>>;
  verifyLocation?: () => Promise<NonNullable<BasicPlanValues["legal"]["intake"]["locationAuthorization"]>>;
  openSupportAbout?: () => Promise<void>;
  finalizePlan?: (draft: BasicPlanDraft, expectedRevision: number, review: BasicPlanPermissionReview | null) => Promise<BasicPlanRecord>;
  acknowledgeCompletion?: (expectedRevision: number) => Promise<BasicPlanRecord>;
  abandonCompletion?: (expectedRevision: number) => Promise<BasicPlanRecord>;
  copyInvitation?: (text: string) => Promise<boolean>;
  importContact?: () => Promise<PersonalContactImportResult>;
  createContactId?: () => string;
  /** Only the synthetic development preview turns removal protection off. */
  protectNavigation?: boolean;
}
type MessageKey = "personal" | "legal";
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const resumeStep = (draft: BasicPlanDraft, completion?: BasicPlanCompletion | null): BasicPlanStep =>
  (completion?.state === "pending-projection" || (completion?.state === "complete" && !completion.acknowledged)) && !draft.messageDrafts.personal?.publication?.pending && !draft.messageDrafts.legal?.publication?.pending
    ? "heads-up" : getBasicPlanSupportResumeStep(draft);

/**
 * The same source journey drives production and the local-only visual preview.
 * A step transition is published only after the injected durable save succeeds.
 * Publication is explicit and delegated to the compatible message repository.
 */
export function BasicPlanSourceJourney({ language, initialDraft, initialRevision, initialCompletion, persist, assertCurrent, onLeave, onReload, publishPersonal, reloadPersonal, publishLegal, reloadLegal, commitSupport, requestLocation, verifyLocation, openSupportAbout, finalizePlan, acknowledgeCompletion, abandonCompletion, copyInvitation, importContact, createContactId, protectNavigation = true }: BasicPlanSourceJourneyProps) {
  const { t } = usePageTranslation("basic-plan-source", language);
  const { t: basic } = usePageTranslation("basic-plan", language);
  const { t: personalCopy } = usePageTranslation("basic-plan-personal", language);
  const { t: legalCopy } = usePageTranslation("basic-plan-legal", language);
  const { t: supportCopy } = usePageTranslation("basic-plan-support", language);
  const { t: completionCopy } = usePageTranslation("basic-plan-completion", language);
  const navigation = useNavigation();
  const [draft, setDraft] = useState(() => copy(initialDraft));
  const [step, setStep] = useState<BasicPlanStep>(() => resumeStep(initialDraft, initialCompletion));
  const [values, setValues] = useState(() => copy(initialDraft.values));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"save" | "publication" | "conflict" | "personal" | "completion" | null>(null);
  const [completion, setCompletion] = useState<BasicPlanCompletion | null>(() => initialCompletion ? copy(initialCompletion) : null);
  // Production supplies a complete initial marker only after canonical verification.
  const [completeVisible, setCompleteVisible] = useState(initialCompletion?.state === "complete" && !initialCompletion.acknowledged);
  const [permissionReview, setPermissionReview] = useState<BasicPlanPermissionReview | null>(() => {
    const review = getBasicPlanPermissionReview(initialDraft);
    return initialCompletion && initialCompletion.state !== "invalidated" && review && equalBasicPlanCompletionValue(review, initialCompletion.permissionReview) ? copy(review) : null;
  });
  const [savedMessage, setSavedMessage] = useState<MessageKey | null>(null);
  const [reloadedMessage, setReloadedMessage] = useState<MessageKey | null>(null);
  const [validationAttempt, setValidationAttempt] = useState(0);
  const [allowRemoval, setAllowRemoval] = useState(false);
  const [exitAction, setExitAction] = useState<(() => Promise<void>) | null>(null);
  const [optionsVisible, setOptionsVisible] = useState(false);
  const [supportSaved, setSupportSaved] = useState(() => {
    if (initialDraft.currentStep !== "legal-intake" || initialDraft.stepStatus["legal-intake"] !== "answered" || getBasicPlanSupportResumeStep(initialDraft) !== "legal-intake") return false;
    try { getBasicPlanSupportPayload(initialDraft); return true; } catch { return false; }
  });
  const [supportPrivacy, setSupportPrivacy] = useState(false);
  const optionsOpener = useRef<View>(null);
  const saveMessageOpener = useRef<View>(null);
  const revision = useRef(initialRevision);
  const pending = useRef(false);
  const exiting = useRef(false);
  const accessGuard = useRef(assertCurrent);
  accessGuard.current = assertCurrent;
  const alive = useRef(true);
  const latest = useRef({ draft, step, values, dirty, error, savedMessage, supportSaved, allowRemoval, completion, completeVisible, permissionReview });
  latest.current = { draft, step, values, dirty, error, savedMessage, supportSaved, allowRemoval, completion, completeVisible, permissionReview };
  const isRTL = ["ar", "dr", "ps"].includes(language);
  const alignment = isRTL ? "text-right" : "text-left";

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const current = () => {
    if (!alive.current) throw new Error("Basic Plan view ended.");
    assertCurrent();
  };
  const queueExit = (action: () => Promise<void>) => {
    if (!alive.current) return;
    exiting.current = true;
    setExitAction(() => action);
    setAllowRemoval(true);
  };
  // Navigation dispatch waits for the removal guard to be disabled in a render.
  useEffect(() => {
    if (!allowRemoval || !exitAction) return;
    let cancelled = false;
    void exitAction().then(() => {
      if (!cancelled && alive.current) {
        try { accessGuard.current(); } catch { return; }
        exiting.current = false;
        setAllowRemoval(false);
        setExitAction(null);
      }
    }, () => {
      if (!cancelled && alive.current) {
        try { accessGuard.current(); } catch { return; }
        exiting.current = false;
        setAllowRemoval(false);
        setExitAction(null);
        setError("save");
      }
    });
    return () => { cancelled = true; };
  }, [allowRemoval, exitAction]);

  const acceptSaved = (saved: BasicPlanRecord, sessionId: string) => {
    current();
    if (!isBasicPlanRecord(saved) || !saved.draft || saved.draft.sessionId !== sessionId) {
      throw new BasicPlanDraftConflictError();
    }
    revision.current = saved.revision;
    const committed = copy(saved.draft);
    setDraft(committed);
    setCompletion(saved.completion ? copy(saved.completion) : null);
    if (!equalBasicPlanCompletionValue(getBasicPlanPermissionReview(committed), latest.current.permissionReview)) setPermissionReview(null);
    setValues(copy(committed.values));
    setStep(resumeStep(committed, saved.completion));
    setDirty(false);
    setValidationAttempt(0);
  };
  const save = async (next: BasicPlanDraft) => {
    current();
    const saved = await persist(copy(next), revision.current);
    acceptSaved(saved, next.sessionId);
  };
  // An explicitly reviewed generated message becomes a draft on exit, never on
  // mount. Source changes can then be reviewed against that exact baseline.
  const captureLegalReview = (snapshot: BasicPlanDraft): BasicPlanDraft => snapshot.messageDrafts.legal ? snapshot : {
    ...snapshot, messageDrafts: { ...snapshot.messageDrafts, legal: initializeLegalMessage(snapshot, language) },
  };

  const run = async (action: () => Promise<void>, fallbackError: "save" | "publication" | "completion" = "save") => {
    if (pending.current || exiting.current || latest.current.error === "conflict") return false;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      current();
      Keyboard.dismiss();
      await action();
      return true;
    } catch (failure) {
      if (alive.current) {
        // Revoked capabilities belong to the outer access gate, never a retry
        // which could replay the previous account's values into a new session.
        try { assertCurrent(); }
        catch { return false; }
        const code = typeof failure === "object" && failure !== null && "code" in failure ? failure.code : undefined;
        const messageConflict = typeof code === "string" && ["personal-message-conflict", "personal-publication-pending", "legal-message-conflict", "legal-publication-pending"].includes(code);
        setError(messageConflict ? "personal" : failure instanceof BasicPlanDraftConflictError ? "conflict" : fallbackError);
      }
      return false;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const saveForLeave = async () => {
    const snapshot = latest.current;
    if (!snapshot.dirty && !(snapshot.step === "legal-message" && !snapshot.draft.messageDrafts.legal)) return;
    if (isBasicPlanSourceStep(snapshot.step)) {
      await save(prepareBasicPlanSourceSave(snapshot.draft, snapshot.step, snapshot.values, "leave"));
    } else if (snapshot.step === "personal-message") {
      await save({ ...snapshot.draft, currentStep: "personal-message" });
    } else if (isBasicPlanLegalFormStep(snapshot.step)) {
      await save(prepareBasicPlanLegalSave(snapshot.draft, snapshot.step, snapshot.values, "leave"));
    } else if (snapshot.step === "legal-message") {
      await save({ ...captureLegalReview(snapshot.draft), currentStep: "legal-message" });
    } else if (snapshot.step === "legal-offer" || snapshot.step === "legal-intake") {
      await save(prepareBasicPlanSupportSave(snapshot.draft, snapshot.step, snapshot.values, "leave"));
    }
  };
  const leave = (destination: BasicPlanSourceDestination) => {
    if (destination === "plan" || latest.current.supportSaved || latest.current.completeVisible || latest.current.error === "completion" || latest.current.completion?.state === "pending-projection") return;
    void run(async () => {
      await saveForLeave();
      current();
      queueExit(async () => { current(); await onLeave(destination); });
    });
  };
  const continueStep = (intent: "continue" | "skip") => {
    const snapshot = latest.current;
    if (!isBasicPlanSourceStep(snapshot.step)) return;
    if (intent === "continue" && Object.keys(getBasicPlanSourceErrors(snapshot.step, snapshot.values)).length) {
      setValidationAttempt(attempt => attempt + 1);
      return;
    }
    const sourceStep = snapshot.step;
    void run(async () => { await save(prepareBasicPlanSourceSave(snapshot.draft, sourceStep, snapshot.values, intent)); });
  };
  const back = () => {
    const snapshot = latest.current;
    if (snapshot.savedMessage || snapshot.supportSaved || snapshot.completeVisible || snapshot.completion?.state === "pending-projection" || snapshot.error === "completion" || snapshot.error === "personal" || snapshot.error === "publication" ||
        snapshot.draft.messageDrafts.personal?.publication?.pending || snapshot.draft.messageDrafts.legal?.publication?.pending) return;
    if (snapshot.step === "owner") { leave("introduction"); return; }
    void run(async () => {
      if (isBasicPlanSourceStep(snapshot.step)) {
        await save(prepareBasicPlanSourceSave(snapshot.draft, snapshot.step, snapshot.values, "back"));
      } else if (isBasicPlanLegalFormStep(snapshot.step)) {
        await save(prepareBasicPlanLegalSave(snapshot.draft, snapshot.step, snapshot.values, "back"));
      } else if (snapshot.step === "legal-offer" || snapshot.step === "legal-intake") {
        await save(prepareBasicPlanSupportSave(snapshot.draft, snapshot.step, snapshot.values, "back"));
      } else {
        const previous = snapshot.step === "personal-message" ? "medical-needs"
          : snapshot.step === "legal-message" ? "share-contact"
          : snapshot.step === "heads-up" ? snapshot.draft.values.legal.hasLawyer === "yes" ? "legal-message"
            : snapshot.draft.values.legal.supportDecision === "accepted" ? "legal-intake" : "legal-offer" : "legal-choice";
        const reviewed = snapshot.step === "legal-message" ? captureLegalReview(snapshot.draft) : snapshot.draft;
        await save({ ...reviewed, currentStep: previous });
      }
    });
  };
  // Hardware Back follows the same awaited source-step boundary as the header.
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { backRef.current(); return true; });
    return () => subscription.remove();
  }, []);

  usePreventRemove(protectNavigation && !allowRemoval && (dirty || busy || supportSaved || completeVisible || completion?.state === "pending-projection" || error === "completion" || error === "conflict" || (step === "legal-message" && !draft.messageDrafts.legal)), ({ data }: { data: { action: NavigationAction } }) => {
    const dispatch = async () => { navigation.dispatch(data.action); };
    // Authentication-driven removal must remain possible after revocation.
    try { assertCurrent(); }
    catch { queueExit(dispatch); return; }
    if (pending.current || latest.current.supportSaved || latest.current.completeVisible || latest.current.completion?.state === "pending-projection" || latest.current.error === "completion" || latest.current.error === "conflict") return;
    void run(async () => { await saveForLeave(); current(); queueExit(dispatch); });
  });

  const sourceStep = isBasicPlanSourceStep(step) ? step : null;
  const errors = sourceStep ? getBasicPlanSourceErrors(sourceStep, values) : {};
  const personalStep = step === "personal-message";
  const legalStep = step === "legal-message";
  const legalFormStep = isBasicPlanLegalFormStep(step) ? step : null;
  const legalErrors = legalFormStep ? getBasicPlanLegalErrors(legalFormStep, values) : {};
  const supportStep = step === "legal-offer" || step === "legal-intake" ? step : null;
  const supportErrors = supportStep ? getBasicPlanSupportErrors(supportStep, values) : {};
  const headsUpStep = step === "heads-up";
  const currentPermissionReview = getBasicPlanPermissionReview(draft);
  const permission = Boolean(permissionReview && currentPermissionReview && equalBasicPlanCompletionValue(permissionReview, currentPermissionReview));
  const reviewedRecipients = getBasicPlanPermissionRecipients(currentPermissionReview).map(contact => ({ contactId: contact.id, name: contact.name, phoneNumber: contact.phoneNumber, relationship: "" }));
  const messageKey: MessageKey | null = personalStep ? "personal" : legalStep ? "legal" : null;
  const personal = personalStep ? initializePersonalMessage(draft, language) : null;
  const legalMessage = legalStep ? initializeLegalMessage(draft, language) : null;
  const message = personal ?? legalMessage;
  const generated = (() => {
    try { return personalStep ? generatePersonalMessage(draft, language) : legalStep ? generateLegalMessage(draft, language) : null; }
    catch (failure) {
      if (!message?.publication?.pending) throw failure;
      return { text: message.generatedText, segments: [{ text: message.generatedText }] };
    }
  })();
  const reviewedDraft = messageKey && message ? { ...draft, messageDrafts: { ...draft.messageDrafts, [messageKey]: message } } : draft;
  const currentLawyer = draft.values.legal.hasLawyer === "yes" && !Object.keys(getBasicPlanLegalErrors("lawyer-details", draft.values)).length ? getLegalLawyerRecipient(draft) : null;
  const lawyerChanged = legalStep && Boolean(validateLegalMessage(reviewedDraft).recipients);
  const pendingPublication = Boolean(draft.messageDrafts.personal?.publication?.pending || draft.messageDrafts.legal?.publication?.pending);
  const disabled = busy || error === "conflict" || error === "personal" || allowRemoval;
  const completionPending = completion?.state === "pending-projection";
  const formDisabled = disabled || pendingPublication || error === "publication" || error === "completion" || completionPending || completeVisible;
  const assertMessageEditable = (key: MessageKey) => {
    current();
    const snapshot = latest.current;
    if (snapshot.step !== `${key}-message` || snapshot.savedMessage || snapshot.allowRemoval ||
        snapshot.error === "personal" || snapshot.error === "conflict" || snapshot.error === "publication" || (snapshot.draft.messageDrafts.personal?.publication?.pending || snapshot.draft.messageDrafts.legal?.publication?.pending)) {
      throw new Error("Personal Message editing is unavailable.");
    }
  };
  const updatePersonal = (message: BasicPlanMessageDraft) => {
    if (pending.current || exiting.current) return;
    try { assertMessageEditable("personal"); } catch { return; }
    setDraft(previous => ({ ...previous, messageDrafts: { ...previous.messageDrafts, personal: copy(message) } }));
    setDirty(true);
    setError(null);
    setReloadedMessage(null);
  };
  const applyMessage = async (text?: string, key: MessageKey = "personal") => {
    assertMessageEditable(key);
    const result = await run(async () => {
      const snapshot = latest.current;
      const initialize = key === "personal" ? initializePersonalMessage : initializeLegalMessage;
      const regenerate = key === "personal" ? regeneratePersonalMessage : regenerateLegalMessage;
      const updated = text === undefined ? { ...regenerate(snapshot.draft, language), customText: null }
        : { ...initialize(snapshot.draft, language), customText: text };
      await save({ ...snapshot.draft, messageDrafts: { ...snapshot.draft.messageDrafts, [key]: updated } });
      setReloadedMessage(null);
    });
    if (!result) throw new Error("Message edits were not saved.");
  };
  const assignContact = async (input: PersonalContactInput | string, replacingContactId?: string) => {
    assertMessageEditable("personal");
    const result = await run(async () => {
      const snapshot = latest.current;
      const message = initializePersonalMessage(snapshot.draft, language);
      const contact = typeof input === "string" ? snapshot.draft.values.contacts.find(item => item.id === input)
        : createPersonalContact(input.id ?? createContactId?.() ?? "", input);
      if (!contact || findDuplicatePersonalContact(snapshot.draft.values.contacts, contact.phoneNumber, contact.id)) throw new Error("Check the selected contact.");
      if (typeof input !== "string" && input.id && !snapshot.draft.values.contacts.some(item => item.id === input.id) &&
          !message.recipients.some(item => item.contactId === input.id)) throw new BasicPlanDraftConflictError();
      const recipient = contactToRecipient(contact);
      const previous = message.recipients.filter(item => !replacingContactId || item.contactId !== replacingContactId || item.contactId === contact.id);
      const selected = previous.some(item => item.contactId === contact.id)
        ? previous.map(item => item.contactId === contact.id ? recipient : item)
        : [...previous, recipient];
      const nextMessage = { ...message, recipients: selected };
      if (validatePersonalMessage(nextMessage).recipients) throw new Error("Check the selected contacts.");
      const contacts = typeof input === "string" ? snapshot.draft.values.contacts
        : snapshot.draft.values.contacts.some(item => item.id === contact.id)
          ? snapshot.draft.values.contacts.map(item => item.id === contact.id ? { ...item, ...contact } : item)
          : [...snapshot.draft.values.contacts, contact];
      await save({ ...snapshot.draft, values: { ...snapshot.draft.values, contacts }, messageDrafts: { ...snapshot.draft.messageDrafts, personal: nextMessage } });
    });
    if (!result) throw new Error("Contact changes were not saved.");
  };
  const saveMessage = (key: MessageKey) => {
    const snapshot = latest.current;
    if (snapshot.step !== `${key}-message` || snapshot.savedMessage || snapshot.allowRemoval || snapshot.error === "personal" || snapshot.error === "conflict") return;
    const reviewed = (key === "personal" ? initializePersonalMessage : initializeLegalMessage)(snapshot.draft, language);
    const submitted = { ...snapshot.draft, messageDrafts: { ...snapshot.draft.messageDrafts, [key]: reviewed } };
    if (Object.keys(key === "personal" ? validatePersonalMessage(reviewed) : validateLegalMessage(submitted)).length) { setValidationAttempt(value => value + 1); return; }
    void run(async () => {
      const publish = key === "personal" ? publishPersonal : publishLegal;
      if (!publish || revision.current === null) throw new Error("Message save is unavailable.");
      const saved = await publish(copy(submitted), revision.current);
      acceptSaved(saved, submitted.sessionId);
      setSavedMessage(key);
    }, "publication");
  };
  const reloadSaved = (key: MessageKey) => { void run(async () => {
    const reload = key === "personal" ? reloadPersonal : reloadLegal;
    if (!reload || revision.current === null) throw new Error("Message reload is unavailable.");
    const saved = await reload(revision.current);
    acceptSaved(saved, latest.current.draft.sessionId);
    setReloadedMessage(key);
    setSavedMessage(null);
  }); };
  const assertLegalFormEditable = () => {
    current();
    const snapshot = latest.current;
    if (!isBasicPlanLegalFormStep(snapshot.step) || snapshot.savedMessage || snapshot.allowRemoval ||
        snapshot.error === "conflict" || snapshot.error === "personal" || snapshot.error === "publication" ||
        snapshot.draft.messageDrafts.personal?.publication?.pending || snapshot.draft.messageDrafts.legal?.publication?.pending) {
      throw new Error("Legal form editing is unavailable.");
    }
  };
  const continueLegal = () => {
    const snapshot = latest.current;
    if (!isBasicPlanLegalFormStep(snapshot.step)) return;
    try { assertLegalFormEditable(); } catch { return; }
    if (Object.keys(getBasicPlanLegalErrors(snapshot.step, snapshot.values)).length) {
      setValidationAttempt(value => value + 1); return;
    }
    void run(async () => {
      const next = prepareBasicPlanLegalSave(snapshot.draft, snapshot.step as "legal-choice" | "lawyer-details" | "share-contact", snapshot.values, "continue");
      if (snapshot.step === "share-contact") await save(next);
      else {
        if (!commitSupport || revision.current === null) throw new Error("Legal choice save is unavailable.");
        acceptSaved(await commitSupport(copy(next), revision.current, "branch"), next.sessionId);
      }
    });
  };
  const shareContact = async (input: PersonalContactInput | string | null) => {
    assertLegalFormEditable();
    if (latest.current.step !== "share-contact") throw new Error("Contact sharing is unavailable.");
    const result = await run(async () => {
      const snapshot = latest.current;
      const contact = input === null ? null : typeof input === "string" ? snapshot.draft.values.contacts.find(item => item.id === input)
        : createPersonalContact(input.id ?? createContactId?.() ?? "", input);
      if (input !== null && (!contact || findDuplicatePersonalContact(snapshot.draft.values.contacts, contact.phoneNumber, contact.id))) throw new Error("Check the selected contact.");
      if (input && typeof input !== "string" && input.id && !snapshot.draft.values.contacts.some(item => item.id === input.id) && snapshot.draft.values.legal.sharedContact?.contactId !== input.id) throw new BasicPlanDraftConflictError();
      const contacts = !contact || typeof input === "string" ? snapshot.draft.values.contacts
        : snapshot.draft.values.contacts.some(item => item.id === contact.id)
          ? snapshot.draft.values.contacts.map(item => item.id === contact.id ? { ...item, ...contact } : item)
          : [...snapshot.draft.values.contacts, contact];
      const nextValues = { ...snapshot.draft.values, contacts,
        legal: { ...snapshot.draft.values.legal, sharedContact: contact ? contactToRecipient(contact) : null } };
      const next = prepareBasicPlanLegalSave(snapshot.draft, "share-contact", nextValues, "leave");
      await save({ ...next, values: { ...next.values, contacts } });
    });
    if (!result) throw new Error("Shared contact changes were not saved.");
  };
  const reviewLawyer = async () => {
    assertMessageEditable("legal");
    const result = await run(async () => {
      const snapshot = latest.current;
      await save({ ...snapshot.draft, messageDrafts: { ...snapshot.draft.messageDrafts, legal: updateLegalLawyerRecipient(snapshot.draft, language) } });
    });
    if (!result) throw new Error("Lawyer review was not saved.");
  };
  const editLawyer = () => {
    try { assertMessageEditable("legal"); } catch { return; }
    void run(async () => { await save({ ...captureLegalReview(latest.current.draft), currentStep: "lawyer-details" }); });
  };
  const assertSupportEditable = (expectedStep: "legal-offer" | "legal-intake") => {
    current();
    const snapshot = latest.current;
    if (snapshot.step !== expectedStep || snapshot.savedMessage || snapshot.supportSaved || snapshot.allowRemoval ||
        snapshot.error === "conflict" || snapshot.error === "personal" || snapshot.error === "publication" ||
        snapshot.draft.messageDrafts.personal?.publication?.pending || snapshot.draft.messageDrafts.legal?.publication?.pending) {
      throw new Error("Legal support editing is unavailable.");
    }
  };
  const continueSupport = (expectedStep: "legal-offer" | "legal-intake") => {
    const snapshot = latest.current;
    if (snapshot.step !== expectedStep) return;
    const supportStep = snapshot.step;
    try { assertSupportEditable(supportStep); } catch { return; }
    if (Object.keys(getBasicPlanSupportErrors(supportStep, snapshot.values)).length) { setValidationAttempt(value => value + 1); return; }
    void run(async () => {
      if (!commitSupport || revision.current === null) throw new Error("Legal support save is unavailable.");
      let checkedValues = snapshot.values;
      if (supportStep === "legal-intake") {
        // Recheck authorization without prompting or obtaining coordinates.
        const authorization = await (verifyLocation?.() ?? Promise.resolve("unavailable" as const));
        current();
        checkedValues = { ...snapshot.values, legal: { ...snapshot.values.legal,
          intake: { ...snapshot.values.legal.intake, locationAuthorization: authorization } } };
        if (authorization !== "granted") {
          await save(prepareBasicPlanSupportSave(snapshot.draft, supportStep, checkedValues, "leave"));
          setValidationAttempt(value => value + 1);
          return;
        }
      }
      const next = prepareBasicPlanSupportSave(snapshot.draft, supportStep, checkedValues, "continue");
      acceptSaved(await commitSupport(copy(next), revision.current, supportStep === "legal-offer" ? "offer" : "intake"), next.sessionId);
      if (supportStep === "legal-intake") setSupportSaved(true);
    });
  };
  const requestSupportLocation = async () => {
    assertSupportEditable("legal-intake");
    if (latest.current.values.legal.intake.locationPermission !== "yes") throw new Error("Location consent is required.");
    const result = await run(async () => {
      const snapshot = latest.current;
      const authorization = await (requestLocation?.() ?? Promise.resolve("unavailable" as const));
      current();
      const nextValues = { ...snapshot.values, legal: { ...snapshot.values.legal,
        intake: { ...snapshot.values.legal.intake, locationAuthorization: authorization } } };
      await save(prepareBasicPlanSupportSave(snapshot.draft, "legal-intake", nextValues, "leave"));
    });
    if (!result) throw new Error("Location permission could not be recorded.");
  };
  const editSupportOwner = () => {
    try { assertSupportEditable("legal-intake"); } catch { return; }
    void run(async () => {
      const snapshot = latest.current;
      await save({ ...prepareBasicPlanSupportSave(snapshot.draft, "legal-intake", snapshot.values, "leave"), currentStep: "owner" });
    });
  };
  const aboutSupport = async () => {
    const capturedStep = latest.current.step;
    if (capturedStep !== "legal-offer" && capturedStep !== "legal-intake") throw new Error("Legal support information is unavailable.");
    assertSupportEditable(capturedStep);
    const result = await run(async () => { await (openSupportAbout?.() ?? Linking.openURL("https://nilra.org/")); current(); });
    if (!result) throw new Error("The legal support website could not be opened.");
  };
  const changePermission = (value: boolean) => {
    const snapshot = latest.current;
    if (snapshot.step !== "heads-up" || snapshot.completeVisible || snapshot.completion?.state === "pending-projection" ||
        snapshot.error === "completion" || snapshot.error === "conflict" || pending.current || exiting.current) return;
    try { current(); } catch { return; }
    const review = getBasicPlanPermissionReview(snapshot.draft);
    setPermissionReview(value && review ? copy(review) : null);
    setError(null);
  };
  const copyHeadsUp = async (text: string) => {
    const snapshot = latest.current;
    if (snapshot.step !== "heads-up" || snapshot.completeVisible || snapshot.completion?.state === "pending-projection" || snapshot.error === "completion") return false;
    let verified = false;
    const result = await run(async () => { verified = await (copyInvitation?.(text) ?? Promise.resolve(false)); current(); });
    return result && verified;
  };
  const finish = (expectedReview: BasicPlanPermissionReview | null) => {
    const snapshot = latest.current;
    if (snapshot.step !== "heads-up" || snapshot.completeVisible || snapshot.allowRemoval || snapshot.error === "personal" || snapshot.error === "conflict" ||
        snapshot.draft.messageDrafts.personal?.publication?.pending || snapshot.draft.messageDrafts.legal?.publication?.pending) return;
    const review = getBasicPlanPermissionReview(snapshot.draft);
    if (!review || !expectedReview || !equalBasicPlanCompletionValue(review, expectedReview) || !snapshot.permissionReview || !equalBasicPlanCompletionValue(review, snapshot.permissionReview)) {
      setValidationAttempt(value => value + 1); return;
    }
    void run(async () => {
      if (!finalizePlan || revision.current === null) throw new Error("Basic Plan completion is unavailable.");
      const saved = await finalizePlan(copy(snapshot.draft), revision.current, copy(snapshot.permissionReview));
      acceptSaved(saved, snapshot.draft.sessionId);
      if (saved.completion?.state !== "complete" || saved.completion.sessionId !== snapshot.draft.sessionId ||
          !equalBasicPlanCompletionValue(saved.completion.permissionReview, snapshot.permissionReview)) throw new Error("Completion was not confirmed.");
      setCompleteVisible(true);
    }, "completion");
  };
  const completeAction = (destination: "practice" | "more-messages" | null, expectedRevision: number | null) => {
    const snapshot = latest.current;
    if (revision.current !== expectedRevision || !snapshot.completeVisible || snapshot.completion?.state !== "complete" || snapshot.step !== "heads-up" || snapshot.allowRemoval) return;
    void run(async () => {
      if (!snapshot.completion?.acknowledged) {
        if (!acknowledgeCompletion || revision.current === null) throw new Error("Completion acknowledgement is unavailable.");
        const saved = await acknowledgeCompletion(revision.current);
        acceptSaved(saved, snapshot.draft.sessionId);
        if (saved.completion?.state !== "complete" || !saved.completion.acknowledged) throw new Error("Completion acknowledgement was not confirmed.");
      }
      if (destination) queueExit(async () => { current(); await onLeave(destination); });
      else setCompleteVisible(false);
    }, "completion");
  };
  const reviewMessageForCompletion = (key: MessageKey) => {
    const snapshot = latest.current;
    if (snapshot.step !== "heads-up" || snapshot.completeVisible || disabled || pendingPublication) return;
    if (snapshot.error === "completion" && snapshot.completion?.state !== "pending-projection") { onReload(); return; }
    void run(async () => {
      let reviewedDraft = snapshot.draft;
      if (snapshot.completion?.state === "pending-projection") {
        if (!abandonCompletion || revision.current === null) throw new Error("Completion recovery is unavailable.");
        const abandoned = await abandonCompletion(revision.current);
        acceptSaved(abandoned, snapshot.draft.sessionId);
        if (abandoned.completion?.state !== "invalidated" || !abandoned.draft) throw new Error("Completion review is still pending.");
        reviewedDraft = abandoned.draft;
      }
      const reload = key === "personal" ? reloadPersonal : reloadLegal;
      if (reload && reviewedDraft.messageDrafts[key]?.publication?.lastSavedSnapshot && revision.current !== null) {
        acceptSaved(await reload(revision.current), reviewedDraft.sessionId);
        setReloadedMessage(key);
      } else await save({ ...reviewedDraft, currentStep: `${key}-message` });
      setPermissionReview(null);
      setOptionsVisible(false);
    });
  };
  const renderedRevision = revision.current;
  return <BasicPlanShell language={language} step={step} progress={getBasicPlanProgress(draft, step)}
    onBack={() => { if (!formDisabled && !savedMessage && !supportSaved) back(); }}
    onNavigate={leave}
    footer={<View style={{ gap: 8 }}>
      {error && <Text accessibilityRole="alert" className={`font-ready text-ready-caption text-ready-error ${alignment}`}>
        {error === "completion" ? completionCopy("saveError") : error === "personal" ? personalCopy("personalConflictError") : error === "publication" ? personalCopy("publicationSaveError") : t(error === "conflict" ? "sourceConflictError" : "sourceSaveError")}
      </Text>}
      {error === "conflict" ? <ActionButton label={t("reloadDraft")} onPress={onReload} /> : messageKey && message ? <>
        {pendingPublication && <Text accessibilityRole="alert" className={`font-ready text-ready-caption text-ready-ink ${alignment}`}>{personalCopy("pendingSave")}</Text>}
        {error !== "personal" && <ActionButton ref={saveMessageOpener} label={personalCopy("saveMessage")} loading={busy}
          disabled={disabled || Object.keys(messageKey === "personal" ? validatePersonalMessage(message) : validateLegalMessage(reviewedDraft)).length > 0}
          onPress={() => saveMessage(messageKey)} />}
        {error === "publication" && <ActionButton label={t("reloadDraft")} variant="secondary" disabled={busy || allowRemoval} onPress={onReload} />}
        {(pendingPublication || error === "personal") && <ActionButton label={personalCopy("reloadSavedVersion")} variant="secondary" disabled={busy || allowRemoval} onPress={() => reloadSaved(messageKey)} />}
      </> : sourceStep ? <>
        <ActionButton label={t("continue")} loading={busy} disabled={formDisabled || Object.keys(errors).length > 0} onPress={() => continueStep("continue")} />
        {sourceStep !== "owner" && <ActionButton label={t("skip")} variant="text" disabled={formDisabled} onPress={() => continueStep("skip")} />}
      </> : legalFormStep ? <ActionButton label={t("continue")} loading={busy} disabled={formDisabled || Object.keys(legalErrors).length > 0} onPress={continueLegal} />
      : supportStep ? <ActionButton ref={saveMessageOpener} testID="legal-support-continue" label={supportCopy("continue")} loading={busy} disabled={formDisabled || supportSaved || Object.keys(supportErrors).length > 0} onPress={() => continueSupport(supportStep)} />
      : headsUpStep ? <>
        {!currentPermissionReview && <Text accessibilityRole="alert" className={`font-ready text-ready-caption text-ready-error ${alignment}`}>{completionCopy("recipientsChanged")}</Text>}
        <ActionButton ref={saveMessageOpener} testID="basic-plan-finish" label={completionCopy("finish")} loading={busy} disabled={disabled || completeVisible || pendingPublication || !permission || !currentPermissionReview} onPress={() => finish(currentPermissionReview)} />
        {(error === "completion" || completionPending) && <ActionButton label={t("reloadDraft")} variant="secondary" disabled={busy || allowRemoval} onPress={onReload} />}
        <ActionButton label={completionCopy("reviewSaved")} variant="text" disabled={disabled || completeVisible} onPress={() => setOptionsVisible(true)} />
        {!currentPermissionReview && !formDisabled && <ActionButton label={basic("personalMessage")} variant="text" onPress={() => reviewMessageForCompletion("personal")} />}
      </> : null}
    </View>}>
    {sourceStep ? <BasicPlanSourceForm key={sourceStep} language={language} step={sourceStep} values={values}
      errors={errors} disabled={disabled} validationAttempt={validationAttempt} onChange={(next: BasicPlanValues) => {
        if (latest.current.step !== sourceStep || pending.current || exiting.current || latest.current.error === "conflict" || allowRemoval) return;
        try { current(); } catch { return; }
        setValues(copy(next));
        setDirty(true);
        setError(null);
      }} /> : personalStep && personal && generated ? <>
      {reloadedMessage === "personal" && <Text accessibilityLiveRegion="polite" className={`mb-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{personalCopy("personalReloadNotice")}</Text>}
      <PersonalMessageForm language={language} message={personal} generated={generated} sourceChanged={personal.generatedText !== generated.text}
        contacts={draft.values.contacts} disabled={formDisabled || Boolean(savedMessage)} validationAttempt={validationAttempt}
        onChange={updatePersonal} onApplyMessage={text => applyMessage(text)} onRegenerate={() => applyMessage()}
        onApplyContact={assignContact} onSelectExistingContact={assignContact} onImportContacts={importContact} />
    </> : legalFormStep === "share-contact" ? <SharedLegalContactForm language={language} sharedContact={draft.values.legal.sharedContact}
      contacts={draft.values.contacts} error={legalErrors.sharedContact === "legalSharedContactInvalid" ? legalErrors.sharedContact : undefined} disabled={formDisabled} onSelectContact={shareContact} onApplyContact={shareContact}
      onSelectExistingContact={shareContact} onImportContacts={importContact} />
    : legalFormStep ? <BasicPlanLegalForm language={language} step={legalFormStep} legal={values.legal} errors={legalErrors}
      disabled={formDisabled} validationAttempt={validationAttempt} onChange={next => {
        if (latest.current.step !== legalFormStep || pending.current || exiting.current) return;
        try { assertLegalFormEditable(); } catch { return; }
        setValues(previous => ({ ...previous, legal: { ...previous.legal, hasLawyer: next.hasLawyer, lawyer: copy(next.lawyer) } }));
        setDirty(true); setError(null);
      }} />
    : legalStep && legalMessage && generated ? <>
      {reloadedMessage === "legal" && <Text accessibilityLiveRegion="polite" className={`mb-3 font-ready text-ready-caption text-ready-ink ${alignment}`}>{legalCopy("legalReloadNotice")}</Text>}
      <LegalMessageForm language={language} message={legalMessage} generated={generated} sourceChanged={legalMessage.generatedText !== generated.text}
        lawyerChanged={lawyerChanged} currentLawyer={currentLawyer} errors={validateLegalMessage(reviewedDraft)} disabled={formDisabled || Boolean(savedMessage)} validationAttempt={validationAttempt}
        onApplyMessage={text => applyMessage(text, "legal")} onRegenerate={() => applyMessage(undefined, "legal")}
        onReviewLawyer={reviewLawyer} onEditLawyer={editLawyer} />
    </> : supportStep === "legal-offer" ? <LegalSupportOfferForm language={language} decision={values.legal.supportDecision}
      errors={supportErrors} disabled={formDisabled} validationAttempt={validationAttempt} onOpenAbout={aboutSupport}
      onChange={decision => {
        if (pending.current || exiting.current) return;
        try { assertSupportEditable("legal-offer"); } catch { return; }
        setValues(previous => ({ ...previous, legal: { ...previous.legal, supportDecision: decision } }));
        setDirty(true); setError(null);
      }} />
    : supportStep === "legal-intake" ? <LegalSupportIntakeForm language={language} owner={values.owner} intake={values.legal.intake}
      errors={supportErrors} disabled={formDisabled || supportSaved} validationAttempt={validationAttempt} onRequestLocation={requestSupportLocation}
      onOpenPrivacy={async () => { assertSupportEditable("legal-intake"); setSupportPrivacy(true); }} onEditOwner={editSupportOwner}
      onChange={intake => {
        if (pending.current || exiting.current) return;
        try { assertSupportEditable("legal-intake"); } catch { return; }
        setValues(previous => ({ ...previous, legal: { ...previous.legal, intake: {
          ...copy(intake), emergencyContact: intake.emergencyContact ? { ...copy(intake.emergencyContact),
            contactId: intake.emergencyContact.contactId || `basic-intake-contact:${encodeURIComponent(latest.current.draft.sessionId)}` } : null,
        } } }));
        setDirty(true); setError(null);
      }} />
    : headsUpStep ? <BasicPlanHeadsUp language={language} recipients={reviewedRecipients} permission={permission} disabled={formDisabled}
      permissionError={validationAttempt > 0 && !permission} copyInvitation={copyHeadsUp} onPermissionChange={changePermission} />
    : null}
    <Pressable ref={optionsOpener} accessibilityRole="button" accessibilityLabel={t("planOptions")} accessibilityState={{ disabled }}
      disabled={disabled} onPress={() => setOptionsVisible(true)} className="mt-4 min-h-ready-touch justify-center">
      <Text className={`font-ready-medium text-ready-caption text-ready-primary underline ${alignment}`}>{t("planOptions")}</Text>
    </Pressable>
    <Sheet visible={optionsVisible} title={t("planOptions")} closeLabel={t("done")} onClose={() => setOptionsVisible(false)} openerRef={optionsOpener} isRTL={isRTL}>
      {headsUpStep && <>
        <ActionButton label={basic("personalMessage")} variant="text" disabled={disabled || completeVisible} onPress={() => reviewMessageForCompletion("personal")} />
        {draft.values.legal.hasLawyer === "yes" && <ActionButton label={basic("legalMessage")} variant="text" disabled={disabled || completeVisible} onPress={() => reviewMessageForCompletion("legal")} />}
      </>}
      {([ ["preparation", "preparation"], ["import", "importPlan"], ["saved-messages", "savedMessages"] ] as const).map(([destination, key]) =>
        <ActionButton key={destination} label={basic(key)} variant="text" disabled={disabled} onPress={() => { setOptionsVisible(false); leave(destination); }} />)}
      {completion?.state === "complete" && <ActionButton label={completionCopy("secureCopy")} variant="text" disabled={formDisabled} onPress={() => { setOptionsVisible(false); leave("secure-copy"); }} />}
    </Sheet>
    <Sheet visible={savedMessage !== null} title={savedMessage === "legal" ? legalCopy("savedTitle") : personalCopy("savedTitle")} closeLabel={personalCopy("done")} onClose={() => { if (!busy) setSavedMessage(null); }} openerRef={saveMessageOpener} isRTL={isRTL} placement="center" testID={savedMessage === "legal" ? "legal-message-saved" : "personal-message-saved"}>
      <View className="mb-4 items-center" accessible={false}><Ionicons name="checkbox-outline" size={40} color={readyTheme.colors.success} accessible={false} /></View>
      <Text className="mb-5 text-center font-ready text-ready-body text-ready-ink">{savedMessage === "legal" ? legalCopy("savedBody") : personalCopy("savedBody")}</Text>
      {error && <Text accessibilityRole="alert" className={`mb-4 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("sourceSaveError")}</Text>}
      <ActionButton label={personalCopy("gotIt")} loading={busy} onPress={() => { void run(async () => {
        await save({ ...latest.current.draft, currentStep: savedMessage === "legal" ? "heads-up" : "legal-choice" });
        setSavedMessage(null);
      }); }} />
    </Sheet>
    <Sheet visible={supportPrivacy} title={supportCopy("privacyTitle")} closeLabel={t("done")} onClose={() => setSupportPrivacy(false)} isRTL={isRTL}>
      <Text className={`font-ready text-ready-body text-ready-ink ${alignment}`}>{supportCopy("privacyBody")}</Text>
    </Sheet>
    <Sheet visible={supportSaved && step === "legal-intake"} title={supportCopy("nextStepsTitle")} closeLabel={t("done")} onClose={() => { if (!busy) setSupportSaved(false); }} openerRef={saveMessageOpener} isRTL={isRTL} placement="center" testID="legal-support-next-steps">
      <Text className={`mb-5 font-ready text-ready-body text-ready-ink ${alignment}`}>{supportCopy("nextStepsBody")}</Text>
      {error && <Text accessibilityRole="alert" className={`mb-4 font-ready text-ready-caption text-ready-error ${alignment}`}>{t("sourceSaveError")}</Text>}
      <ActionButton testID="legal-support-acknowledge" label={supportCopy("continue")} loading={busy} onPress={() => {
        if (latest.current.step !== "legal-intake" || !latest.current.supportSaved || latest.current.allowRemoval) return;
        void run(async () => {
        await save(acknowledgeBasicPlanSupport(latest.current.draft));
        setSupportSaved(false);
      }); }} />
    </Sheet>
    <BasicPlanComplete visible={completeVisible} language={language} disabled={busy || allowRemoval}
      error={error ? completionCopy("acknowledgeError") : undefined} openerRef={saveMessageOpener}
      onReload={error ? onReload : undefined}
      onClose={() => completeAction(null, renderedRevision)} onPractice={() => completeAction("practice", renderedRevision)} onMoreMessages={() => completeAction("more-messages", renderedRevision)} />
  </BasicPlanShell>;
}
