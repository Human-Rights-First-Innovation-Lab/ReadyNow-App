import { getCurrentUser } from "../../app/utils/auth-service";
import {
  compareAndSetScopedEmergencyPlanMessageUnlocked, equalSavedPlanMessage,
  EmergencyPlanMessageConflictError, readScopedEmergencyPlanMessagesUnlocked,
} from "../../app/utils/storage-utils";
import type {
  BasicPlanDraft, BasicPlanMessageDraft, BasicPlanMessagePublication,
  BasicPlanRecord, BasicPlanSavedMessageSnapshot,
} from "../../types/basic-plan";
import { assertBasicPlanSession } from "./basic-plan-access";
import { getBasicPlanMessageText, isBasicPlanDraft, isBasicPlanRecord } from "./basic-plan-draft";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError, BasicPlanPublicationPendingError } from "./basic-plan-errors";
import { BasicPlanAccessError, BasicPlanOwnershipError, type BasicPlanAccess } from "./owned-basic-plan-store";
import { transactBasicPlanRecord } from "./recoverable-plan-record";

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const mergeMetadata = (existing: unknown, incoming: unknown): unknown => {
  if (Array.isArray(existing) && Array.isArray(incoming)) return incoming.map(item => {
    if (!isObject(item)) return item;
    const identity = typeof item.id === "string" ? "id" : "contactId";
    return typeof item[identity] === "string"
      ? mergeMetadata(existing.find(previous => isObject(previous) && previous[identity] === item[identity]), item)
      : item;
  });
  if (!isObject(existing) || !isObject(incoming)) return incoming;
  return Object.fromEntries(Object.entries({ ...existing, ...incoming }).map(([key, value]) => [key,
    Object.prototype.hasOwnProperty.call(incoming, key) ? mergeMetadata(existing[key], incoming[key]) : value,
  ]));
};

const assertRevision = (revision: number): void => {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new BasicPlanDraftConflictError();
};

const nextRevision = (record: BasicPlanRecord): number => {
  const next = record.revision + 1;
  assertRevision(next);
  return next;
};

const readOwned = (value: unknown, accountId: string): BasicPlanRecord & { draft: BasicPlanDraft } => {
  if (!isBasicPlanRecord(value)) throw new BasicPlanDraftReadError();
  if (value.ownerAccountId === undefined) throw new BasicPlanOwnershipError("unowned");
  if (value.ownerAccountId !== accountId) throw new BasicPlanOwnershipError("different-account");
  if (!value.draft) throw new BasicPlanDraftConflictError();
  return value as BasicPlanRecord & { draft: BasicPlanDraft };
};

/** Route phones and the legacy partition key are never proof of account ownership. */
const captureAccount = async (access: BasicPlanAccess, explicitPhone?: string): Promise<{
  access: BasicPlanAccess; phone: string;
}> => {
  if (!access || typeof access.accountId !== "string" || !access.accountId.trim() ||
      typeof access.assertCurrent !== "function") throw new BasicPlanAccessError();
  const accountId = access.accountId;
  const assertCurrent = access.assertCurrent.bind(access);
  const captured = { accountId, assertCurrent };
  assertCurrent();
  await assertBasicPlanSession(captured);
  assertCurrent();
  const user = await getCurrentUser();
  assertCurrent();
  if (user?.isAuthenticated !== true || user.userId !== accountId ||
      typeof user.phone !== "string" || !/^\+1[2-9]\d{9}$/.test(user.phone) ||
      (explicitPhone !== undefined && explicitPhone !== user.phone)) throw new BasicPlanAccessError();
  return { access: captured, phone: user.phone };
};

type MessageKey = keyof BasicPlanDraft["messageDrafts"];
type PublicationConfig = {
  key: MessageKey;
  topic: "Personal Emergency" | "Legal Support";
  idPrefix: "basic-personal" | "basic-legal";
  step: "personal-message" | "legal-message";
  validate: (draft: BasicPlanDraft) => void;
};

/** Shared encrypted-intent/CAS protocol; never sends or completes a plan. */
export const createOwnedMessagePublication = (config: PublicationConfig) => {
  const { key, topic, step } = config;
  const other: MessageKey = key === "personal" ? "legal" : "personal";
  const messageId = (sessionId: string, replacement = 0): string =>
    `${config.idPrefix}:${encodeURIComponent(sessionId)}${replacement ? `:replacement-${replacement}` : ""}`;

  const readBinding = (draft: BasicPlanDraft, phone: string): BasicPlanMessagePublication => {
    const binding = draft.messageDrafts[key]?.publication ?? {
      messageId: messageId(draft.sessionId), partitionPhone: phone, lastSavedSnapshot: null, pending: null,
    };
    if (binding.partitionPhone !== phone || binding.messageId !== messageId(draft.sessionId, binding.replacement)) {
      throw new BasicPlanDraftConflictError();
    }
    return binding;
  };

  const snapshot = (
    message: BasicPlanMessageDraft, id: string, previous: BasicPlanSavedMessageSnapshot | null,
  ): BasicPlanSavedMessageSnapshot => ({
    ...previous,
    id, topic, message: getBasicPlanMessageText(message),
    contacts: message.recipients.map(recipient => ({
      ...previous?.contacts.find(contact => contact.id === recipient.contactId),
      id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber,
    })),
  });

  const finalize = (
    record: BasicPlanRecord & { draft: BasicPlanDraft }, binding: BasicPlanMessagePublication,
    published: BasicPlanSavedMessageSnapshot,
  ): BasicPlanRecord => ({
    ...record, revision: nextRevision(record), draft: {
      ...record.draft, currentStep: step,
      stepStatus: { ...record.draft.stepStatus, [step]: "answered" },
      messageDrafts: { ...record.draft.messageDrafts, [key]: {
        ...record.draft.messageDrafts[key]!,
        publication: { ...binding, lastSavedSnapshot: published, pending: null },
      } },
    },
  });

  /**
   * Explicit publication only. First commit an encrypted intent in the owned
   * draft, then compare-and-set one stable ID in the released message document,
   * and finally commit the saved baseline. Those are independent durable commit
   * points, not a cross-store atomic write. Retries reconcile known before/after
   * states; reads and route mounts never publish or claim a successful save.
   */
  async function commit(
    access: BasicPlanAccess, draft: BasicPlanDraft, expectedRevision: number,
    language?: string, phone?: string,
  ): Promise<BasicPlanRecord> {
    assertRevision(expectedRevision);
    if (!isBasicPlanDraft(draft)) throw new BasicPlanDraftReadError();
    const submitted = copy(draft);
    config.validate(submitted);
    const captured = await captureAccount(access, phone);
    return transactBasicPlanRecord(async (value, persist, assertCurrent) => {
      let current = readOwned(value, captured.access.accountId);
      if (current.draft.messageDrafts[other]?.publication?.pending) throw new BasicPlanPublicationPendingError();
      const pending = current.draft.messageDrafts[key]?.publication?.pending;
      // A rejected save may have durably prepared its intent before failing.
      // That one revision is a retry of this exact review, not a stale edit.
      if ((current.revision !== expectedRevision && !(pending && current.revision === expectedRevision + 1)) ||
          current.draft.sessionId !== submitted.sessionId ||
          current.draft.sourceRevision !== submitted.sourceRevision) throw new BasicPlanDraftConflictError();
      // Reserve both durable draft commits before exposing a canonical message.
      assertRevision(current.revision + (pending ? 1 : 2));
      let binding = readBinding(current.draft, captured.phone);
      const submittedPublication = submitted.messageDrafts[key]?.publication;
      if (JSON.stringify(submitted.messageDrafts[other]?.publication) !==
            JSON.stringify(current.draft.messageDrafts[other]?.publication) ||
          (!pending && JSON.stringify(submittedPublication) !== JSON.stringify(current.draft.messageDrafts[key]?.publication))) {
        throw new BasicPlanDraftConflictError();
      }
      const desired = snapshot(submitted.messageDrafts[key]!, binding.messageId,
        binding.pending?.before ?? binding.lastSavedSnapshot);
      if (binding.pending && !equalSavedPlanMessage(desired, binding.pending.after)) throw new BasicPlanDraftConflictError();
      const messages = await readScopedEmergencyPlanMessagesUnlocked(captured.phone, assertCurrent);
      assertCurrent();
      const saved = messages.find(message => message.id === binding.messageId) as BasicPlanSavedMessageSnapshot | undefined;
      const actual = saved ?? null;
      if (binding.pending) {
        if (!equalSavedPlanMessage(actual, binding.pending.before) && !equalSavedPlanMessage(actual, binding.pending.after)) {
          throw new EmergencyPlanMessageConflictError();
        }
      } else {
        if (!equalSavedPlanMessage(actual, binding.lastSavedSnapshot)) throw new EmergencyPlanMessageConflictError();
        // Publish the exact reviewed draft, including current address-book changes.
        // The service alone owns its publication metadata.
        binding = { ...binding, pending: { before: binding.lastSavedSnapshot, after: desired } };
        const reviewed = mergeMetadata(current.draft, submitted) as BasicPlanDraft;
        current = await persist({ ...current, revision: nextRevision(current), draft: {
          ...reviewed, currentStep: step,
          stepStatus: { ...reviewed.stepStatus, [step]: "unanswered" },
          messageDrafts: { ...reviewed.messageDrafts, [key]: { ...reviewed.messageDrafts[key]!, publication: binding } },
        }, ...(current.completion ? { completion: { ...current.completion, state: "invalidated" as const } } : {}) }) as BasicPlanRecord & { draft: BasicPlanDraft };
        assertCurrent();
      }
      await compareAndSetScopedEmergencyPlanMessageUnlocked(captured.phone,
        binding.pending!.before, binding.pending!.after, assertCurrent, language);
      assertCurrent();
      const result = await persist(finalize(current, binding, binding.pending!.after)) as BasicPlanRecord;
      assertCurrent();
      return copy(result);
    }, captured.access.assertCurrent);
  }

  /**
   * Explicit conflict recovery: review the latest compatible saved value rather
   * than overwriting an edit made in the legacy editor. A deleted published ID
   * stays deleted; the next explicit save uses a fresh deterministic replacement.
   */
  async function reload(
    access: BasicPlanAccess, expectedRevision: number,
  ): Promise<BasicPlanRecord> {
    assertRevision(expectedRevision);
    const captured = await captureAccount(access);
    return transactBasicPlanRecord(async (value, persist, assertCurrent) => {
      const current = readOwned(value, captured.access.accountId);
      if (current.draft.messageDrafts[other]?.publication?.pending) throw new BasicPlanPublicationPendingError();
      const pending = current.draft.messageDrafts[key]?.publication?.pending;
      if ((current.revision !== expectedRevision && !(pending && current.revision === expectedRevision + 1)) ||
          !current.draft.messageDrafts[key]) throw new BasicPlanDraftConflictError();
      const binding = readBinding(current.draft, captured.phone);
      const messages = await readScopedEmergencyPlanMessagesUnlocked(captured.phone, assertCurrent);
      assertCurrent();
      const actual = messages.find(message => message.id === binding.messageId) as BasicPlanSavedMessageSnapshot | undefined;
      if (actual && actual.topic !== topic) throw new EmergencyPlanMessageConflictError();
      let nextBinding = { ...binding, lastSavedSnapshot: actual ?? null, pending: null };
      if (!actual && binding.lastSavedSnapshot !== null) {
        const replacement = (binding.replacement ?? 0) + 1;
        assertRevision(replacement);
        nextBinding = { ...nextBinding, replacement, messageId: messageId(current.draft.sessionId, replacement) };
      }
      const previous = current.draft.messageDrafts[key];
      const message: BasicPlanMessageDraft = {
        ...previous, publication: nextBinding,
        ...(actual ? { customText: actual.message, recipients: actual.contacts.map(contact => ({
          contactId: contact.id, name: contact.name, phoneNumber: contact.phoneNumber,
          relationship: previous.recipients.find(recipient => recipient.contactId === contact.id)?.relationship ?? "",
        })) } : {}),
      };
      const result = await persist({ ...current, revision: nextRevision(current), draft: {
        ...current.draft, currentStep: step,
        stepStatus: { ...current.draft.stepStatus, [step]: actual ? "answered" : "unanswered" },
        messageDrafts: { ...current.draft.messageDrafts, [key]: message },
      }, ...(current.completion ? { completion: { ...current.completion, state: "invalidated" as const } } : {}) }) as BasicPlanRecord;
      assertCurrent();
      return copy(result);
    }, captured.access.assertCurrent);
  }

  return { commit, reload };
};
