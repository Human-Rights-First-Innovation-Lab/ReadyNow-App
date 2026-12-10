import * as SecureStore from "expo-secure-store";
import type { LegalSupportData } from "../../app/components/LegalSupportForm";
import type { BasicPlanDraft, BasicPlanLegalSupportEligibility, BasicPlanRecord } from "../../types/basic-plan";
import { isBasicPlanDraft, isBasicPlanRecord } from "./basic-plan-draft";
import { getBasicPlanSupportPayload, isBasicPlanSupportPayload } from "./basic-plan-support";
import { getBasicPlanLegalErrors } from "./basic-plan-legal";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError, BasicPlanPublicationPendingError } from "./basic-plan-errors";
import { BasicPlanAccessError, BasicPlanOwnershipError, type BasicPlanAccess } from "./owned-basic-plan-store";
import { peekBasicPlanRecord, updateBasicPlanRecord } from "./recoverable-plan-record";
import { getBasicPlanSessionGeneration, isBasicPlanAccessTransitionPending } from "./basic-plan-access-fence";
import { invalidateBasicPlanCompletion } from "./basic-plan-completion";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// Match generic draft saves: retained identities preserve additive metadata.
const merge = (before: unknown, after: unknown): unknown => {
  if (Array.isArray(before) && Array.isArray(after)) return after.map(item => {
    if (!isObject(item)) return item;
    const key = typeof item.id === "string" ? "id" : "contactId";
    return typeof item[key] === "string"
      ? merge(before.find(candidate => isObject(candidate) && candidate[key] === item[key]), item) : item;
  });
  if (!isObject(before) || !isObject(after)) return after;
  return Object.fromEntries(Object.entries({ ...before, ...after }).map(([key, value]) => [key,
    Object.prototype.hasOwnProperty.call(after, key) ? merge(before[key], after[key]) : value,
  ]));
};

export type BasicPlanSupportCommitMode = "branch" | "offer" | "intake";

export class BasicPlanSupportValidationError extends Error {
  readonly code = "invalid-legal-support";
  constructor() {
    super("Review the legal support answers before saving.");
    this.name = "BasicPlanSupportValidationError";
  }
}

const eligibilityFor = (draft: BasicPlanDraft, mode: BasicPlanSupportCommitMode): BasicPlanLegalSupportEligibility => {
  const { legal } = draft.values;
  if (mode !== "branch" && mode !== "offer" && mode !== "intake") throw new BasicPlanSupportValidationError();
  if (legal.hasLawyer === "unanswered" || draft.stepStatus["legal-choice"] !== "answered") {
    throw new BasicPlanSupportValidationError();
  }
  const base = { version: 1 as const, sessionId: draft.sessionId };
  if (mode === "branch") {
    if (Object.keys(getBasicPlanLegalErrors("legal-choice", draft.values)).length) throw new BasicPlanSupportValidationError();
    return { ...base, state: "disabled", reason: legal.hasLawyer === "yes" ? "has-lawyer" : "incomplete" };
  }
  if (legal.hasLawyer === "yes" || !["accepted", "declined"].includes(legal.supportDecision) ||
      draft.stepStatus["legal-offer"] !== "answered") throw new BasicPlanSupportValidationError();
  if (mode === "offer") return { ...base, state: "disabled", reason: legal.supportDecision === "declined" ? "declined" : "incomplete" };
  if (legal.supportDecision !== "accepted" || draft.stepStatus["legal-intake"] !== "answered") {
    throw new BasicPlanSupportValidationError();
  }
  const intake = getBasicPlanSupportPayload(draft);
  if (!isBasicPlanSupportPayload(intake)) throw new BasicPlanSupportValidationError();
  return { ...base, state: "enabled", intake };
};

/**
 * One encrypted commit owns both the reviewed draft and referral eligibility.
 * Setup never writes the legacy intake, obtains coordinates or calls a service.
 * An affirmative offer alone is explicitly inactive until validated intake save.
 */
export const commitOwnedLegalSupport = async (
  access: BasicPlanAccess, draft: BasicPlanDraft, expectedRevision: number, mode: BasicPlanSupportCommitMode
): Promise<BasicPlanRecord> => {
  if (!access || typeof access.accountId !== "string" || !access.accountId.trim() || typeof access.assertCurrent !== "function") {
    throw new BasicPlanAccessError();
  }
  const accountId = access.accountId;
  const guard = access.assertCurrent;
  const assertCurrent = () => { try { guard(); } catch { throw new BasicPlanAccessError(); } };
  assertCurrent();
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !isBasicPlanDraft(draft)) throw new BasicPlanDraftConflictError();
  const submitted = copy(draft);
  const eligibility = eligibilityFor(submitted, mode);
  try {
    const next = await updateBasicPlanRecord(value => {
      if (value === null) throw new BasicPlanDraftConflictError();
      if (!isBasicPlanRecord(value)) throw new BasicPlanDraftReadError();
      if (value.ownerAccountId !== accountId) throw new BasicPlanOwnershipError(value.ownerAccountId === undefined ? "unowned" : "different-account");
      if (!value.draft || value.revision !== expectedRevision || !Number.isSafeInteger(value.revision + 1) ||
          value.draft.sessionId !== submitted.sessionId || value.draft.sourceRevision !== submitted.sourceRevision) throw new BasicPlanDraftConflictError();
      if (value.draft.messageDrafts.personal?.publication?.pending || value.draft.messageDrafts.legal?.publication?.pending) {
        throw new BasicPlanPublicationPendingError();
      }
      if ((["personal", "legal"] as const).some(key =>
        JSON.stringify(value.draft!.messageDrafts[key]?.publication) !== JSON.stringify(submitted.messageDrafts[key]?.publication))) {
        throw new BasicPlanDraftConflictError();
      }
      const nextDraft = merge(value.draft, submitted) as BasicPlanDraft;
      const completion = invalidateBasicPlanCompletion(value.completion, value.draft, nextDraft, value.legalSupportEligibility, eligibility);
      return { ...value, revision: value.revision + 1, draft: nextDraft, legalSupportEligibility: eligibility,
        ...(completion ? { completion } : {}),
      };
    }, assertCurrent);
    assertCurrent();
    return copy(next as BasicPlanRecord);
  } catch (error) {
    assertCurrent();
    throw error;
  }
};

export interface AlertLegalSupportContext {
  source: "legacy" | "owned" | "disabled";
  data: LegalSupportData | null;
  /** Recheck after every asynchronous permission/location boundary and before send. */
  isCurrent: () => Promise<boolean>;
}

interface Selection {
  source: AlertLegalSupportContext["source"];
  data: LegalSupportData | null;
  fingerprint: string;
}

const disabled: Selection = { source: "disabled", data: null, fingerprint: "disabled" };
const OPTIONAL_READ_TIMEOUT_MS = 1000;

/**
 * Old clients/updated legacy installs need no new account/profile answers. Only
 * presence of the additive eligibility field selects the owned P6 adapter.
 * Unreadable new data suppresses optional referral/location, never SMS.
 */
const readAlertSelection = async (sessionGeneration: number): Promise<Selection> => {
  const current = () => sessionGeneration === getBasicPlanSessionGeneration() && !isBasicPlanAccessTransitionPending();
  if (!current()) return disabled;
  const loaded = await peekBasicPlanRecord(() => { if (!current()) throw new BasicPlanAccessError(); });
  if (!current() || loaded.status === "unreadable") return disabled;
  if (loaded.status === "empty" || (isBasicPlanRecord(loaded.value) && !Object.prototype.hasOwnProperty.call(loaded.value, "legalSupportEligibility"))) {
    try {
      const raw = await SecureStore.getItemAsync("additionalLegalHelp");
      if (!current() || raw === null) return { source: "legacy", data: null, fingerprint: "legacy-empty" };
      const data: unknown = JSON.parse(raw);
      if (!isObject(data)) return disabled;
      const { location: _location, ...withoutLocation } = data;
      return { source: "legacy", data: data as unknown as LegalSupportData, fingerprint: JSON.stringify(withoutLocation) };
    } catch { return disabled; }
  }
  if (!isBasicPlanRecord(loaded.value) || !loaded.value.legalSupportEligibility || !loaded.value.ownerAccountId) return disabled;
  const record = loaded.value;
  const eligibility = record.legalSupportEligibility!;
  if (eligibility.state !== "enabled" || !isBasicPlanSupportPayload(eligibility.intake) ||
      !record.draft || record.draft.sessionId !== eligibility.sessionId ||
      !["no", "unknown"].includes(record.draft.values.legal.hasLawyer) ||
      record.draft.values.legal.supportDecision !== "accepted" || record.draft.stepStatus["legal-intake"] !== "answered") return disabled;
  try {
    // USER_INFO was bound to the verified native subject at sign-in. Do not
    // refresh credentials or add a new auth requirement to emergency delivery.
    const raw = await SecureStore.getItemAsync("user_info");
    const user: unknown = raw === null ? null : JSON.parse(raw);
    if (!current() || !isObject(user) || user.isAuthenticated !== true || user.userId !== record.ownerAccountId) return disabled;
    return { source: "owned", data: copy(eligibility.intake), fingerprint: JSON.stringify([record.ownerAccountId, eligibility]) };
  } catch { return disabled; }
};

// Optional questionnaire recovery must not indefinitely hold up saved-message
// delivery behind a native read or a pending draft transaction. Late reads are
// read-only and remain fenced by the captured session generation.
const boundedSelection = (generation: number): Promise<Selection> => new Promise(resolve => {
  const timeout = setTimeout(() => resolve(disabled), OPTIONAL_READ_TIMEOUT_MS);
  void readAlertSelection(generation).then(value => {
    clearTimeout(timeout); resolve(value);
  }, () => { clearTimeout(timeout); resolve(disabled); });
});

export const loadAlertLegalSupport = async (): Promise<AlertLegalSupportContext> => {
  const generation = getBasicPlanSessionGeneration();
  const selected = await boundedSelection(generation);
  return {
    source: selected.source,
    data: selected.data,
    isCurrent: async () => {
      if (selected.source === "disabled" || selected.data === null) return false;
      try {
        const latest = await boundedSelection(generation);
        return latest.source === selected.source && latest.fingerprint === selected.fingerprint && latest.data !== null;
      } catch { return false; }
    },
  };
};
