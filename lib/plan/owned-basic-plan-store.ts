import type { BasicPlanDraft, BasicPlanRecord } from "../../types/basic-plan";
import { createEmptyBasicPlanDraft, isBasicPlanDraft, isBasicPlanRecord } from "./basic-plan-draft";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError, BasicPlanPublicationPendingError } from "./basic-plan-errors";
import { BasicPlanRecordError, loadBasicPlanRecord, updateBasicPlanRecord } from "./recoverable-plan-record";
import { BasicPlanRecordStorageError } from "./basic-plan-record-storage";
import { invalidateBasicPlanCompletion } from "./basic-plan-completion";

/** A stable authenticated subject plus a session-epoch guard captured by the caller. */
export interface BasicPlanAccess {
  accountId: string;
  assertCurrent: () => void;
}

export type BasicPlanOwnershipFailure = "different-account" | "unowned";
export type OwnedBasicPlanDraftLoadResult =
  | { status: "empty" }
  | { status: "ready"; record: BasicPlanRecord }
  | { status: "blocked"; reason: BasicPlanOwnershipFailure }
  | { status: "unreadable"; reason: "storage" | "invalid-record" | "unsupported-schema" };

export class BasicPlanAccessError extends Error {
  readonly code = "operation-invalidated";
  constructor() {
    super("The authenticated Basic Plan session has changed.");
    this.name = "BasicPlanAccessError";
  }
}

/** Carries no account identifier or foreign draft data. */
export class BasicPlanOwnershipError extends Error {
  constructor(readonly reason: BasicPlanOwnershipFailure) {
    super("This Basic Plan draft cannot be opened by the current account.");
    this.name = "BasicPlanOwnershipError";
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// Preserve additive metadata, matching the original draft repository. Incoming
// membership remains authoritative; retained stable identities keep metadata.
const mergeObjects = (existing: unknown, incoming: unknown): unknown => {
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    return incoming.map(item => {
      if (!isObject(item)) return item;
      const identity = typeof item.id === "string" ? "id" : "contactId";
      if (typeof item[identity] !== "string") return item;
      return mergeObjects(existing.find(value => isObject(value) && value[identity] === item[identity]), item);
    });
  }
  if (!isObject(existing) || !isObject(incoming)) return incoming;
  return Object.fromEntries(Object.entries({ ...existing, ...incoming }).map(([key, value]) => [
    key,
    Object.prototype.hasOwnProperty.call(incoming, key) ? mergeObjects(existing[key], incoming[key]) : value,
  ]));
};

const captureAccess = (access: BasicPlanAccess): BasicPlanAccess => {
  if (!access || typeof access.accountId !== "string" || !access.accountId.trim() ||
      typeof access.assertCurrent !== "function") throw new BasicPlanAccessError();
  const accountId = access.accountId;
  const guard = access.assertCurrent;
  const assertCurrent = () => {
    try { guard(); } catch { throw new BasicPlanAccessError(); }
  };
  assertCurrent();
  return { accountId, assertCurrent };
};

const ownerFailure = (record: BasicPlanRecord, accountId: string): BasicPlanOwnershipFailure | null =>
  record.ownerAccountId === undefined ? "unowned"
    : record.ownerAccountId === accountId ? null : "different-account";

const readOwned = (value: unknown | null, accountId: string): BasicPlanRecord => {
  if (!isBasicPlanRecord(value)) throw new BasicPlanDraftReadError();
  const failure = ownerFailure(value, accountId);
  if (failure) throw new BasicPlanOwnershipError(failure);
  return value;
};

const nextRevision = (record: BasicPlanRecord): number => {
  const revision = record.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new BasicPlanDraftConflictError();
  return revision;
};

const checkRevision = (revision: number) => {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new BasicPlanDraftConflictError();
};

const mutate = async (
  access: BasicPlanAccess,
  updater: (value: unknown | null) => BasicPlanRecord
): Promise<BasicPlanRecord> => {
  try {
    const result = await updateBasicPlanRecord(updater, access.assertCurrent);
    access.assertCurrent();
    return copy(result as BasicPlanRecord);
  } catch (error) {
    // A native rejection may coincide with logout. The caller must not render
    // a recoverable save failure for a session that has already ended.
    access.assertCurrent();
    if ((error instanceof BasicPlanRecordError || error instanceof BasicPlanRecordStorageError) &&
        error.code === "operation-invalidated") throw new BasicPlanAccessError();
    throw error;
  }
};

/** Foreign and pre-ownership draft contents never leave this repository. */
export const loadOwnedBasicPlanDraft = async (access: BasicPlanAccess): Promise<OwnedBasicPlanDraftLoadResult> => {
  const captured = captureAccess(access);
  const result = await loadBasicPlanRecord(captured.assertCurrent);
  captured.assertCurrent();
  if (result.status === "empty") return result;
  if (result.status === "unreadable") {
    if (result.reason === "operation-invalidated") throw new BasicPlanAccessError();
    return { status: "unreadable", reason: "storage" };
  }
  if (!isBasicPlanRecord(result.value)) {
    return { status: "unreadable", reason: isObject(result.value) &&
      typeof result.value.schemaVersion === "number" && result.value.schemaVersion !== 1
      ? "unsupported-schema" : "invalid-record" };
  }
  const failure = ownerFailure(result.value, captured.accountId);
  if (failure) return { status: "blocked", reason: failure };
  return { status: "ready", record: copy(result.value) };
};

/** Only absent committed storage may acquire an owner. Existing unbound data is never claimed. */
export const beginOwnedBasicPlanDraft = async (access: BasicPlanAccess, sessionId: string): Promise<BasicPlanRecord> => {
  const captured = captureAccess(access);
  createEmptyBasicPlanDraft(sessionId);
  return mutate(captured, value => {
    const current: BasicPlanRecord = value === null
      ? { schemaVersion: 1, revision: 0, ownerAccountId: captured.accountId, draft: null }
      : readOwned(value, captured.accountId);
    if (current.draft) return current;
    return { ...current, revision: nextRevision(current), draft: createEmptyBasicPlanDraft(sessionId, current.revision) };
  });
};

export const saveOwnedBasicPlanDraft = async (
  access: BasicPlanAccess, draft: BasicPlanDraft, expectedRevision: number
): Promise<BasicPlanRecord> => {
  const captured = captureAccess(access);
  checkRevision(expectedRevision);
  if (!isBasicPlanDraft(draft)) throw new Error("Invalid Basic Plan draft.");
  const submitted = copy(draft);
  return mutate(captured, value => {
    // An autosave cannot bind absent storage or resurrect a discarded session.
    if (value === null) throw new BasicPlanDraftConflictError();
    const current = readOwned(value, captured.accountId);
    if (current.revision !== expectedRevision || !current.draft ||
        current.draft.sessionId !== submitted.sessionId ||
        current.draft.sourceRevision !== submitted.sourceRevision) throw new BasicPlanDraftConflictError();
    if (current.draft.messageDrafts.personal?.publication?.pending ||
        current.draft.messageDrafts.legal?.publication?.pending) throw new BasicPlanPublicationPendingError();
    // Only the publication repository may create or replace its CAS baseline.
    if ((["personal", "legal"] as const).some(key =>
      JSON.stringify(current.draft!.messageDrafts[key]?.publication) !==
        JSON.stringify(submitted.messageDrafts[key]?.publication))) throw new BasicPlanDraftConflictError();
    const eligibility = current.legalSupportEligibility;
    const supportChanged = eligibility?.state === "enabled" && (
      submitted.values.legal.hasLawyer !== current.draft.values.legal.hasLawyer ||
      submitted.values.legal.supportDecision !== current.draft.values.legal.supportDecision ||
      JSON.stringify(submitted.values.legal.intake) !== JSON.stringify(current.draft.values.legal.intake) ||
      submitted.stepStatus["legal-intake"] !== "answered"
    );
    // A saved withdrawal or intake edit cannot resurrect earlier enrollment by
    // flipping an answer back. Only explicit validated intake commit re-enables.
    const legalSupportEligibility = supportChanged ? {
        version: 1 as const, sessionId: eligibility.sessionId, state: "disabled" as const,
        reason: submitted.values.legal.hasLawyer === "yes" ? "has-lawyer" as const
          : submitted.values.legal.supportDecision === "declined" ? "declined" as const : "incomplete" as const,
      } : current.legalSupportEligibility;
    const nextDraft = mergeObjects(current.draft, submitted) as BasicPlanDraft;
    const completion = invalidateBasicPlanCompletion(current.completion, current.draft, nextDraft, current.legalSupportEligibility, legalSupportEligibility);
    return { ...current, revision: nextRevision(current), draft: nextDraft,
      ...(legalSupportEligibility ? { legalSupportEligibility } : {}),
      ...(completion ? { completion } : {}),
    };
  });
};

export const discardOwnedBasicPlanDraft = async (
  access: BasicPlanAccess, sessionId: string, expectedRevision: number
): Promise<BasicPlanRecord> => {
  const captured = captureAccess(access);
  checkRevision(expectedRevision);
  return mutate(captured, value => {
    if (value === null) throw new BasicPlanDraftConflictError();
    const current = readOwned(value, captured.accountId);
    if (current.revision !== expectedRevision || !current.draft || current.draft.sessionId !== sessionId) {
      throw new BasicPlanDraftConflictError();
    }
    return { ...current, revision: nextRevision(current), draft: null,
      ...(current.completion ? { completion: { ...current.completion, state: "invalidated" as const } } : {}),
      ...(current.legalSupportEligibility ? { legalSupportEligibility: {
        version: 1 as const, sessionId, state: "disabled" as const, reason: "incomplete" as const,
      } } : {}),
    };
  });
};
