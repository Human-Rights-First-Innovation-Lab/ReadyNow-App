import * as SecureStore from "expo-secure-store";
import { getCurrentUser } from "../../app/utils/auth-service";
import { equalSavedPlanMessage, readScopedEmergencyPlanMessagesUnlocked } from "../../app/utils/storage-utils";
import type { BasicPlanCompletion, BasicPlanDraft, BasicPlanPermissionReview, BasicPlanRecord } from "../../types/basic-plan";
import { assertBasicPlanSession } from "./basic-plan-access";
import {
  equalBasicPlanCompletionValue, getBasicPlanPublishedMessages, validateBasicPlanCompletion,
} from "./basic-plan-completion";
import { isBasicPlanDraft, isBasicPlanRecord } from "./basic-plan-draft";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError, BasicPlanPublicationPendingError } from "./basic-plan-errors";
import { BasicPlanAccessError, BasicPlanOwnershipError, type BasicPlanAccess } from "./owned-basic-plan-store";
import { transactBasicPlanRecord } from "./recoverable-plan-record";

const LEGACY_COMPLETION_KEY = "emergency_plan_completed";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const assertRevision = (value: number): void => {
  if (!Number.isSafeInteger(value) || value < 0) throw new BasicPlanDraftConflictError();
};
const nextRevision = (record: BasicPlanRecord): number => {
  const next = record.revision + 1;
  assertRevision(next);
  return next;
};
const readOwned = (value: unknown, accountId: string): BasicPlanRecord & { draft: BasicPlanDraft } => {
  if (!isBasicPlanRecord(value)) throw new BasicPlanDraftReadError();
  if (value.ownerAccountId !== accountId) throw new BasicPlanOwnershipError(value.ownerAccountId === undefined ? "unowned" : "different-account");
  if (!value.draft) throw new BasicPlanDraftConflictError();
  return value as BasicPlanRecord & { draft: BasicPlanDraft };
};
const captureAccount = async (access: BasicPlanAccess) => {
  if (!access || typeof access.accountId !== "string" || !access.accountId.trim() || typeof access.assertCurrent !== "function") throw new BasicPlanAccessError();
  const accountId = access.accountId;
  const guard = access.assertCurrent;
  const assertCurrent = () => { try { guard(); } catch { throw new BasicPlanAccessError(); } };
  const captured = { accountId, assertCurrent };
  assertCurrent();
  await assertBasicPlanSession(captured);
  const user = await getCurrentUser();
  assertCurrent();
  if (user?.isAuthenticated !== true || user.userId !== accountId || typeof user.phone !== "string" || !/^\+1[2-9]\d{9}$/.test(user.phone)) throw new BasicPlanAccessError();
  return { access: captured, phone: user.phone };
};

export class BasicPlanCompletionMessageConflictError extends Error {
  readonly code = "basic-completion-message-conflict";
  constructor(readonly messageKey: "personal" | "legal") {
    super("A saved Basic message changed. Review the saved message before finishing.");
    this.name = "BasicPlanCompletionMessageConflictError";
  }
}

const assertCanonical = async (
  draft: BasicPlanDraft, phone: string, assertCurrent: () => void,
) => {
  const snapshots = getBasicPlanPublishedMessages(draft);
  if (!snapshots) throw new BasicPlanCompletionMessageConflictError("personal");
  const messages = await readScopedEmergencyPlanMessagesUnlocked(phone, assertCurrent);
  assertCurrent();
  for (const snapshot of snapshots) {
    const key = snapshot.topic === "Personal Emergency" ? "personal" : "legal";
    if (draft.messageDrafts[key]?.publication?.partitionPhone !== phone ||
        !equalSavedPlanMessage(messages.find(message => message.id === snapshot.id) ?? null, snapshot)) {
      throw new BasicPlanCompletionMessageConflictError(key);
    }
  }
  return snapshots;
};

const assertNoPublicationPending = (draft: BasicPlanDraft) => {
  if (draft.messageDrafts.personal?.publication?.pending || draft.messageDrafts.legal?.publication?.pending) throw new BasicPlanPublicationPendingError();
};

const matchesMarker = (marker: BasicPlanCompletion | undefined, desired: BasicPlanCompletion): boolean => Boolean(marker &&
  marker.state !== "invalidated" && marker.sessionId === desired.sessionId && marker.partitionPhone === desired.partitionPhone &&
  equalBasicPlanCompletionValue(marker.messages, desired.messages) && equalBasicPlanCompletionValue(marker.permissionReview, desired.permissionReview));

/**
 * Explicit Finish only. Verify the owned saved review and actual compatible
 * canonical messages under their shared mutation lock. Commit the encrypted
 * milestone, project and verify the old readiness flag, then finalize. A failed
 * or uncertain native projection leaves a durable retry marker, never a modal.
 * No alert/referral, credential, location or destructive action is performed.
 */
export async function commitOwnedBasicPlanCompletion(
  access: BasicPlanAccess, draft: BasicPlanDraft, expectedRevision: number,
  permissionReview: BasicPlanPermissionReview | null,
): Promise<BasicPlanRecord> {
  assertRevision(expectedRevision);
  if (!isBasicPlanDraft(draft)) throw new BasicPlanDraftReadError();
  const submitted = clone(draft);
  const reviewedPermission = clone(permissionReview);
  const captured = await captureAccount(access);
  return transactBasicPlanRecord(async (value, persist, assertCurrent) => {
    let current = readOwned(value, captured.access.accountId);
    assertNoPublicationPending(current.draft);
    if (current.draft.sessionId !== submitted.sessionId || current.draft.sourceRevision !== submitted.sourceRevision || submitted.currentStep !== "heads-up") throw new BasicPlanDraftConflictError();
    const reviewedDraft: BasicPlanDraft = { ...submitted, currentStep: "heads-up", stepStatus: { ...submitted.stepStatus, "heads-up": "answered" } };
    if (!equalBasicPlanCompletionValue(current.draft, submitted) && !equalBasicPlanCompletionValue(current.draft, reviewedDraft)) throw new BasicPlanDraftConflictError();
    validateBasicPlanCompletion(submitted, current.legalSupportEligibility, reviewedPermission);
    const snapshots = await assertCanonical(submitted, captured.phone, assertCurrent);
    const previousLegacyFlag = await SecureStore.getItemAsync(LEGACY_COMPLETION_KEY);
    assertCurrent();
    const desired: BasicPlanCompletion = {
      version: 1, sessionId: submitted.sessionId, partitionPhone: captured.phone,
      state: "pending-projection", permissionReview: reviewedPermission!, messages: snapshots, acknowledged: false,
      legacyAlreadyCompleted: current.completion?.state === "pending-projection"
        ? current.completion.legacyAlreadyCompleted ?? true : previousLegacyFlag === "true",
    };
    const sameMarker = matchesMarker(current.completion, desired);
    const retry = sameMarker && !current.completion!.acknowledged &&
      ((current.completion!.state === "pending-projection" && current.revision === expectedRevision + 1) ||
       (current.completion!.state === "complete" && current.revision === expectedRevision + 2));
    if (current.revision !== expectedRevision && !retry) throw new BasicPlanDraftConflictError();
    if (sameMarker && current.completion!.state === "complete" && !current.completion!.acknowledged) {
      const completed = await SecureStore.getItemAsync(LEGACY_COMPLETION_KEY);
      assertCurrent();
      if (completed === "true") return clone(current);
    }
    const pending = sameMarker && current.completion!.state === "pending-projection";
    // Reserve all encrypted commits before exposing old readiness. A no-op
    // explicit retry reuses the first marker instead of manufacturing a new one.
    assertRevision(current.revision + (pending ? 1 : 2));
    if (!pending) {
      current = await persist({ ...current, revision: nextRevision(current), draft: reviewedDraft, completion: desired }) as typeof current;
      assertCurrent();
    }
    // Canonical legacy edits, publication, reset and this projection share the
    // queue. No message can change between verification and the marker/flag.
    assertCurrent();
    await SecureStore.setItemAsync(LEGACY_COMPLETION_KEY, "true");
    assertCurrent();
    const verified = await SecureStore.getItemAsync(LEGACY_COMPLETION_KEY);
    assertCurrent();
    if (verified !== "true") throw new Error("Basic Plan readiness projection could not be verified.");
    const result = await persist({ ...current, revision: nextRevision(current), completion: { ...current.completion!, state: "complete" } }) as BasicPlanRecord;
    assertCurrent();
    return clone(result);
  }, captured.access.assertCurrent);
}

/** Resume is read-only: a marker never implicitly retries a native write. */
export async function verifyOwnedBasicPlanCompletion(access: BasicPlanAccess, expectedRevision: number): Promise<boolean> {
  assertRevision(expectedRevision);
  const captured = await captureAccount(access);
  return transactBasicPlanRecord(async (value, _persist, assertCurrent) => {
    const current = readOwned(value, captured.access.accountId);
    if (current.revision !== expectedRevision) throw new BasicPlanDraftConflictError();
    const completion = current.completion;
    if (!completion || completion.state !== "complete" || completion.sessionId !== current.draft.sessionId || completion.partitionPhone !== captured.phone) return false;
    try {
      assertNoPublicationPending(current.draft);
      // A cursor-only revisit does not revoke an already committed milestone.
      validateBasicPlanCompletion({ ...current.draft, currentStep: "heads-up" }, current.legalSupportEligibility, completion.permissionReview);
      const snapshots = await assertCanonical(current.draft, captured.phone, assertCurrent);
      if (!equalBasicPlanCompletionValue(completion.messages, snapshots)) return false;
      const flag = await SecureStore.getItemAsync(LEGACY_COMPLETION_KEY);
      assertCurrent();
      return flag === "true";
    } catch (error) {
      assertCurrent();
      if (error instanceof BasicPlanAccessError) throw error;
      return false;
    }
  }, captured.access.assertCurrent);
}

/** The modal remains visible if its durable acknowledgement fails. */
export async function acknowledgeOwnedBasicPlanCompletion(access: BasicPlanAccess, expectedRevision: number): Promise<BasicPlanRecord> {
  assertRevision(expectedRevision);
  const captured = await captureAccount(access);
  return transactBasicPlanRecord(async (value, persist, assertCurrent) => {
    const current = readOwned(value, captured.access.accountId);
    if (current.revision !== expectedRevision || !current.completion || current.completion.state !== "complete" ||
        current.completion.sessionId !== current.draft.sessionId || current.completion.partitionPhone !== captured.phone) throw new BasicPlanDraftConflictError();
    assertNoPublicationPending(current.draft);
    const acknowledgedDraft: BasicPlanDraft = { ...current.draft, currentStep: "heads-up", stepStatus: { ...current.draft.stepStatus, "heads-up": "answered" } };
    validateBasicPlanCompletion(acknowledgedDraft, current.legalSupportEligibility, current.completion.permissionReview);
    const snapshots = await assertCanonical(current.draft, captured.phone, assertCurrent);
    if (!equalBasicPlanCompletionValue(current.completion.messages, snapshots)) throw new BasicPlanDraftConflictError();
    const flag = await SecureStore.getItemAsync(LEGACY_COMPLETION_KEY);
    assertCurrent();
    if (flag !== "true") throw new BasicPlanDraftConflictError();
    if (current.completion.acknowledged && equalBasicPlanCompletionValue(current.draft, acknowledgedDraft)) return clone(current);
    const saved = await persist({ ...current, revision: nextRevision(current), draft: acknowledgedDraft, completion: { ...current.completion, acknowledged: true } }) as BasicPlanRecord;
    assertCurrent();
    return clone(saved);
  }, captured.access.assertCurrent);
}

/** Explicitly abandon an uncertain review to correct answers/messages; SMS stays available. */
export async function clearOwnedPendingBasicPlanCompletion(access: BasicPlanAccess, expectedRevision: number): Promise<BasicPlanRecord> {
  assertRevision(expectedRevision);
  const captured = await captureAccount(access);
  return transactBasicPlanRecord(async (value, persist, assertCurrent) => {
    const current = readOwned(value, captured.access.accountId);
    if (current.revision !== expectedRevision || current.completion?.state !== "pending-projection" ||
        current.completion.sessionId !== current.draft.sessionId || current.completion.partitionPhone !== captured.phone) throw new BasicPlanDraftConflictError();
    const saved = await persist({ ...current, revision: nextRevision(current), completion: { ...current.completion, state: "invalidated" } }) as BasicPlanRecord;
    assertCurrent();
    return clone(saved);
  }, captured.access.assertCurrent);
}
