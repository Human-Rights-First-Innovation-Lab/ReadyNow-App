import type { BasicPlanDraft, BasicPlanRecord } from "../../types/basic-plan";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError } from "./basic-plan-errors";
import {
  createEmptyBasicPlanDraft,
  createEmptyBasicPlanRecord,
  isBasicPlanDraft,
  isBasicPlanRecord,
} from "./basic-plan-draft";
import {
  loadBasicPlanRecord,
  updateBasicPlanRecord,
} from "./recoverable-plan-record";

export { BasicPlanDraftConflictError, BasicPlanDraftReadError } from "./basic-plan-errors";

export type BasicPlanDraftLoadResult =
  | { status: "empty" }
  | { status: "ready"; record: BasicPlanRecord }
  | { status: "unreadable"; reason: "storage" | "invalid-record" | "unsupported-schema" };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const schemaFailure = (value: unknown): "invalid-record" | "unsupported-schema" =>
  isObject(value) && typeof value.schemaVersion === "number" && value.schemaVersion !== 1
    ? "unsupported-schema"
    : "invalid-record";

// Values cross an asynchronous persistence boundary. Capture them immediately
// so a subsequent keystroke cannot mutate an already queued save.
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Preserve additive object metadata without interpreting or stripping it. */
const mergeObjects = (existing: unknown, incoming: unknown): unknown => {
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    // Incoming membership is authoritative, but a retained contact/recipient
    // keeps additive metadata under its stable identity.
    return incoming.map((item) => {
      if (!isObject(item)) return item;
      const identity = typeof item.id === "string" ? "id" : "contactId";
      if (typeof item[identity] !== "string") return item;
      const previous = existing.find(value => isObject(value) && value[identity] === item[identity]);
      return mergeObjects(previous, item);
    });
  }
  if (!isObject(existing) || !isObject(incoming)) return incoming;
  return Object.fromEntries(Object.entries({ ...existing, ...incoming }).map(([key, value]) => [
    key,
    Object.prototype.hasOwnProperty.call(incoming, key)
      ? mergeObjects(existing[key], incoming[key])
      : value,
  ]));
};

const readCurrent = (value: unknown | null): BasicPlanRecord => {
  if (value === null) return createEmptyBasicPlanRecord();
  if (!isBasicPlanRecord(value)) throw new BasicPlanDraftReadError();
  return value;
};

const checkRevision = (expectedRevision: number): void => {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new BasicPlanDraftConflictError();
  }
};

const nextRevision = (record: BasicPlanRecord): number => {
  const revision = record.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new BasicPlanDraftConflictError();
  return revision;
};

/**
 * This additive repository stores questionnaire drafts only. Existing saved
 * messages, completion flags, referrals and the alert payload are untouched.
 */
export const loadBasicPlanDraft = async (): Promise<BasicPlanDraftLoadResult> => {
  const result = await loadBasicPlanRecord();
  if (result.status === "empty") return result;
  if (result.status === "unreadable") return { status: "unreadable", reason: "storage" };
  if (!isBasicPlanRecord(result.value)) {
    return { status: "unreadable", reason: schemaFailure(result.value) };
  }
  return { status: "ready", record: copy(result.value) };
};

/** Resume a durable draft, or explicitly start an empty session. */
export const beginBasicPlanDraft = async (sessionId: string): Promise<BasicPlanRecord> => {
  // Validate caller identity even on the resume path. No sample answers or
  // default consent enter a newly created draft.
  createEmptyBasicPlanDraft(sessionId);
  const result = await updateBasicPlanRecord((value) => {
    const current = readCurrent(value);
    if (current.draft) return current;
    return {
      ...current,
      revision: nextRevision(current),
      draft: createEmptyBasicPlanDraft(sessionId, current.revision),
    } satisfies BasicPlanRecord;
  });
  return copy(result as BasicPlanRecord);
};

/**
 * Compare and commit inside the same storage transaction. Whole-plan saved
 * messages are deliberately not part of this API; a draft is never sendable.
 */
export const saveBasicPlanDraft = async (
  draft: BasicPlanDraft,
  expectedRevision: number
): Promise<BasicPlanRecord> => {
  checkRevision(expectedRevision);
  if (!isBasicPlanDraft(draft)) throw new Error("Invalid Basic Plan draft.");
  const submitted = copy(draft);
  const result = await updateBasicPlanRecord((value) => {
    const current = readCurrent(value);
    if (
      current.revision !== expectedRevision ||
      !current.draft ||
      current.draft.sessionId !== submitted.sessionId ||
      current.draft.sourceRevision !== submitted.sourceRevision
    ) throw new BasicPlanDraftConflictError();
    return {
      ...current,
      revision: nextRevision(current),
      draft: mergeObjects(current.draft, submitted) as BasicPlanDraft,
    } satisfies BasicPlanRecord;
  });
  return copy(result as BasicPlanRecord);
};

/**
 * Keep a revisioned tombstone so a stale autosave cannot recreate a discarded
 * session. This is distinct from wiping all sensitive records on reset.
 */
export const discardBasicPlanDraft = async (
  sessionId: string,
  expectedRevision: number
): Promise<BasicPlanRecord> => {
  checkRevision(expectedRevision);
  const result = await updateBasicPlanRecord((value) => {
    const current = readCurrent(value);
    if (
      current.revision !== expectedRevision ||
      !current.draft ||
      current.draft.sessionId !== sessionId
    ) throw new BasicPlanDraftConflictError();
    return { ...current, revision: nextRevision(current), draft: null } satisfies BasicPlanRecord;
  });
  return copy(result as BasicPlanRecord);
};
