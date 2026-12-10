/**
 * Business schema for the additive Basic Plan draft record. This version is
 * independent of the encryption envelope's format version.
 *
 * Drafts are never a sendable plan. Existing saved messages remain the source
 * of committed message text and recipients after an explicit reviewed commit.
 */
export const BASIC_PLAN_SCHEMA_VERSION = 1 as const;

export const BASIC_PLAN_STEPS = [
  "owner",
  "a-number",
  "documents",
  "medications",
  "doctor",
  "medical-needs",
  "personal-message",
  "legal-choice",
  "lawyer-details",
  "share-contact",
  "legal-message",
  "legal-offer",
  "legal-intake",
  "heads-up",
] as const;

export type BasicPlanStep = (typeof BASIC_PLAN_STEPS)[number];
export type BasicPlanStepStatus = "unanswered" | "answered" | "skipped";
export type BasicPlanAnswer = "unanswered" | "yes" | "no";
export type BasicPlanLawyerAnswer = BasicPlanAnswer | "unknown";
/** An explicit consent answer is separate from an observed OS permission. */
export type BasicPlanLocationAuthorization = "not-requested" | "granted" | "denied" | "unavailable" | "error";

export interface BasicPlanOwner {
  firstName: string;
  middleName: string;
  lastName: string;
  hasANumber: BasicPlanAnswer;
  aNumber: string;
  documents: string;
}

export interface BasicPlanMedical {
  takesMedications: BasicPlanAnswer;
  medications: string;
  hasDoctor: BasicPlanAnswer;
  doctor: {
    firstName: string;
    lastName: string;
    phoneNumber: string;
  };
  otherNeeds: string;
}

/** Stable identity is explicit; display names are never split or deduplicated. */
export interface BasicPlanContact {
  id: string;
  displayName: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  relationship: string;
}

/** A reviewed recipient value is separate from the reusable contact record. */
export interface BasicPlanRecipientSnapshot {
  contactId: string;
  name: string;
  phoneNumber: string;
  relationship: string;
}

export interface BasicPlanLegal {
  hasLawyer: BasicPlanLawyerAnswer;
  lawyer: {
    firstName: string;
    lastName: string;
    phoneNumber: string;
    practice: string;
  };
  sharedContact: BasicPlanRecipientSnapshot | null;
  supportDecision: "unanswered" | "accepted" | "declined";
  intake: {
    countryOfBirth: string;
    dateOfBirth: string;
    email: string;
    emergencyContact: BasicPlanRecipientSnapshot | null;
    locationPermission: BasicPlanAnswer;
    /** Missing on older drafts; it never means that OS permission was granted. */
    locationAuthorization?: BasicPlanLocationAuthorization;
  };
}

export interface BasicPlanValues {
  owner: BasicPlanOwner;
  medical: BasicPlanMedical;
  contacts: BasicPlanContact[];
  legal: BasicPlanLegal;
}

export interface BasicPlanMessageDraft {
  generatedText: string;
  /** Null means no customization; even an empty custom string is deliberate. */
  customText: string | null;
  recipients: BasicPlanRecipientSnapshot[];
  /** Set only by the explicit publication repository, never by text editors. */
  publication?: BasicPlanMessagePublication;
}

/** Exact compatible saved-message snapshot, including additive metadata. */
export interface BasicPlanSavedMessageSnapshot {
  id: string;
  topic: string;
  message: string;
  contacts: { id: string; name: string; phoneNumber: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

/** An encrypted retry intent spans the two independently committed stores. */
export interface BasicPlanMessagePublication {
  messageId: string;
  partitionPhone: string;
  /** An explicit review after legacy deletion allocates a fresh stable ID. */
  replacement?: number;
  lastSavedSnapshot: BasicPlanSavedMessageSnapshot | null;
  pending: {
    before: BasicPlanSavedMessageSnapshot | null;
    after: BasicPlanSavedMessageSnapshot;
  } | null;
}

/** Retained for callers written before Legal Message publication was added. */
export type BasicPlanPersonalPublication = BasicPlanMessagePublication;

export interface BasicPlanDraft {
  sessionId: string;
  sourceRevision: number;
  currentStep: BasicPlanStep;
  values: BasicPlanValues;
  stepStatus: Record<BasicPlanStep, BasicPlanStepStatus>;
  messageDrafts: {
    personal: BasicPlanMessageDraft | null;
    legal: BasicPlanMessageDraft | null;
  };
}

export interface BasicPlanRecord {
  schemaVersion: typeof BASIC_PLAN_SCHEMA_VERSION;
  revision: number;
  /** Auth provider subject, never a phone number or a guessed legacy owner. */
  ownerAccountId?: string;
  draft: BasicPlanDraft | null;
  /** Repository-owned referral eligibility; an absent field retains legacy meaning. */
  legalSupportEligibility?: BasicPlanLegalSupportEligibility;
  /** Owned P7 milestone; legacy sending never depends on this additive marker. */
  completion?: BasicPlanCompletion;
}

/** Permission covers the reviewed Basic recipients, not the editable address book. */
export interface BasicPlanPermissionReview {
  sessionId: string;
  messages: {
    messageId: string;
    topic: "Personal Emergency" | "Legal Support";
    recipients: { id: string; name: string; phoneNumber: string }[];
  }[];
}

/** The encrypted milestone commits before its recoverable legacy projection. */
export interface BasicPlanCompletion {
  version: 1;
  sessionId: string;
  partitionPhone: string;
  state: "pending-projection" | "complete" | "invalidated";
  permissionReview: BasicPlanPermissionReview;
  messages: BasicPlanSavedMessageSnapshot[];
  acknowledged: boolean;
  /** Captured before the first projection; absent metadata retains legacy routing. */
  legacyAlreadyCompleted?: boolean;
}

/** Existing NILRA intake fields, captured without obtaining setup-time coordinates. */
export interface BasicPlanSupportPayload {
  firstName: string;
  middleName: string;
  lastName: string;
  aNumber: string;
  countryOfBirth: string;
  dateOfBirth: string;
  hasImmigrationAttorney: "No" | "Unknown";
  immigrationAttorneyNotes: string;
  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactEmail: string;
  emergencyContactPhone: string;
  canContactEmergencyContact: boolean;
  enableLocationSharing: boolean;
  /** Setup offers no separate permission for HRF to contact the applicant. */
  canHRFContact: false;
}

export type BasicPlanLegalSupportEligibility =
  | { version: 1; sessionId: string; state: "enabled"; intake: BasicPlanSupportPayload }
  | { version: 1; sessionId: string; state: "disabled"; reason: "has-lawyer" | "declined" | "incomplete" };
