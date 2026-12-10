import * as SecureStore from "expo-secure-store";
import type { MessageData } from "../components/MessageSetup";
import { encryptData, decryptData, isAeadCiphertext, wipeSensitiveData } from "./encryption-utils";

import { runBasicPlanRecordTransaction } from "../../lib/plan/basic-plan-record-storage";
import {
  parseSavedPlanDocument, readSavedPlanMessages, replaceSavedPlanMessages,
  selectSavedPlanPartition,
} from "../../lib/plan/saved-plan-document";
import type { SavedPlanDocument } from "../../lib/plan/saved-plan-document";
import { readSavedPlanRecord, writeSavedPlanRecord } from "../../lib/plan/saved-plan-record";

// Key for storing user data
export const USER_DATA_KEY = "user_data";

// Load sample data into SecureStore
export const loadSampleData = async (sampleData: unknown): Promise<boolean> => {
  try {
    const jsonString = JSON.stringify(sampleData);
    await SecureStore.setItemAsync(USER_DATA_KEY, jsonString);
    return true;
  } catch (error) {
    console.error("Error loading sample data:", 
      error instanceof Error ? error.message : String(error));
    return false;
  }
};

// Get user data from SecureStore
export const getUserData = async (): Promise<unknown> => {
  try {
    const data = await SecureStore.getItemAsync(USER_DATA_KEY);
    return data ? JSON.parse(data) : null;
  } catch (error) {
    console.error("Error getting user data:", 
      error instanceof Error ? error.message : String(error));
    return null;
  }
};

// Get data for a specific phone number
export const getUserDataByPhone = async (phoneNumber: string): Promise<unknown> => {
  try {
    const userData = await getUserData();
    if (!userData) return null;
    return (userData as Record<string, unknown>)[phoneNumber] ?? null;
  } catch (error) {
    // The phone number is deliberately not logged - console output can be
    // captured as breadcrumbs and it identifies the user.
    console.error("Error retrieving user data by phone:", error);
    return null;
  }
};

// Update user data
export const updateUserData = async (phoneNumber: string, newData: unknown): Promise<boolean> => {
  try {
    const userData = (await getUserData() || {}) as Record<string, unknown>;
    userData[phoneNumber] = newData;
    await SecureStore.setItemAsync(USER_DATA_KEY, JSON.stringify(userData));
    return true;
  } catch (error) {
    console.error("Error updating user data:", error);
    return false;
  }
};

// Clear all user data
export const clearUserData = async (): Promise<boolean> => {
  try {
    await SecureStore.deleteItemAsync(USER_DATA_KEY);
    return true;
  } catch (error) {
    console.error("Error clearing user data:", error);
    return false;
  }
};

export const clearAdditionalLegalHelp = async (): Promise<boolean> => {
  let cleared = true;
  // A previous intake draft is sensitive too; attempt both even if one fails.
  for (const key of ["additionalLegalHelp", "additionalLegalHelp_draft"]) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch (error) {
      console.error("Error clearing additional legal help data:", error);
      cleared = false;
    }
  }
  return cleared;
};


const USER_PHONE_KEY = "user_phone_number";
/** A non-dialable local partition key; never written as the user's phone. */
export const UNASSIGNED_PLAN_KEY = "__unassigned__";

export class EmergencyPlanReadError extends Error {
  readonly code = "unreadable-plan";
  constructor() {
    super("Saved emergency plan could not be read. The original data has been retained.");
    this.name = "EmergencyPlanReadError";
  }
}

export type EmergencyPlanSnapshot =
  | { status: "empty"; messages: MessageData[] }
  | { status: "ready"; messages: MessageData[] }
  | { status: "unreadable"; error: EmergencyPlanReadError };

/** Decode released formats only. A future/unknown format must never be replaced. */
const readDocument = async (assertCurrent: () => void): Promise<{
  document: SavedPlanDocument;
  empty: boolean;
  needsUpgrade: boolean;
}> => {
  try {
    const { record, formatVersion } = await readSavedPlanRecord(assertCurrent);
    if (formatVersion !== null && !["1", "2", "3", "4", "5"].includes(formatVersion)) {
      throw new EmergencyPlanReadError();
    }
    if (record === null) return { document: parseSavedPlanDocument({}), empty: true, needsUpgrade: false };
    const encrypted = ["2", "4", "5"].includes(formatVersion ?? "");
    // Current records must carry the authenticated envelope. Retired readers
    // remain available exclusively for versions emitted by released clients.
    if (formatVersion === "5" && !isAeadCiphertext(record)) throw new EmergencyPlanReadError();
    const plaintext = encrypted ? await decryptData(record) : record;
    assertCurrent();
    return {
      document: parseSavedPlanDocument(JSON.parse(plaintext)),
      empty: false,
      needsUpgrade: formatVersion !== "5",
    };
  } catch {
    // Native/parser errors can include stored contents. Return a fixed error.
    console.error("Saved emergency plan is unreadable; retained original storage.");
    throw new EmergencyPlanReadError();
  }
};

const accountPhone = async (explicit?: string): Promise<string | undefined> => {
  const phone = explicit ?? await SecureStore.getItemAsync(USER_PHONE_KEY) ?? undefined;
  // Validate even when the record is flat/empty, before creating any new keys.
  if (phone !== undefined) selectSavedPlanPartition(parseSavedPlanDocument({}), phone);
  return phone;
};

const targetPartition = (document: SavedPlanDocument, phone?: string): string =>
  phone ?? selectSavedPlanPartition(document) ?? UNASSIGNED_PLAN_KEY;

const writeDocument = async (document: Record<string, unknown>, assertCurrent: () => void): Promise<void> => {
  const encrypted = await encryptData(JSON.stringify(document));
  assertCurrent();
  await writeSavedPlanRecord(encrypted, assertCurrent);
};

/**
 * Explicit collection replacement (for imports). Ordinary edits use the atomic
 * mutator below, which reads the latest messages inside the same shared queue.
 * Snapshot caller input now, before any asynchronous work can change it.
 */
export const saveEmergencyPlanData = (
  data: { messages: MessageData[] } | MessageData[],
  userPhoneNumber?: string,
): Promise<void> => {
  let messages: MessageData[];
  try {
    const source = Array.isArray(data) ? data : data.messages;
    messages = JSON.parse(JSON.stringify(source));
    readSavedPlanMessages(parseSavedPlanDocument({ messages }));
  } catch {
    return Promise.reject(new Error("Invalid emergency plan messages"));
  }
  return mutateEmergencyPlanData(() => messages, userPhoneNumber);
};

/** Serialize read, patch, encryption and commit with draft saves and full wipes. */
export const mutateEmergencyPlanData = (
  updater: (messages: MessageData[]) => MessageData[],
  userPhoneNumber?: string,
): Promise<void> => runBasicPlanRecordTransaction(async (assertCurrent) => {
  const { document } = await readDocument(assertCurrent);
  const phone = await accountPhone(userPhoneNumber);
  assertCurrent();
  const messages = updater(readSavedPlanMessages(document, phone));
  const updated = replaceSavedPlanMessages(document, messages, targetPartition(document, phone));
  assertCurrent();
  await writeDocument(updated, assertCurrent);
});

/**
 * Internal publication bridge. The caller already holds the shared record
 * transaction and supplies the phone verified against the native account.
 * Unlike the legacy API this never guesses a partition from the first key.
 */
export const readScopedEmergencyPlanMessagesUnlocked = async (
  phone: string, assertCurrent: () => void,
): Promise<MessageData[]> => {
  assertCurrent();
  const hasSelector = await assertScopedPhone(phone, assertCurrent);
  const { document } = await readDocument(assertCurrent);
  assertScopedDocument(document, phone, hasSelector);
  assertCurrent();
  return readSavedPlanMessages(document, phone);
};

const assertScopedPhone = async (phone: string, assertCurrent: () => void): Promise<boolean> => {
  if (!/^\+1[2-9]\d{9}$/.test(phone)) throw new EmergencyPlanReadError();
  const currentPhone = await SecureStore.getItemAsync(USER_PHONE_KEY);
  assertCurrent();
  if (currentPhone !== null && currentPhone !== phone) throw new EmergencyPlanReadError();
  return currentPhone !== null;
};

const assertScopedDocument = (document: SavedPlanDocument, phone: string, hasSelector: boolean): void => {
  if (hasSelector) return;
  // Unbound legacy content may still be actively sent by the released reader's
  // fallback. Do not hide it by introducing a selector for a newly made plan.
  if ((document.kind === "flat" && readSavedPlanMessages(document).length > 0) ||
      (document.kind === "partitioned" && document.partitionKeys.length > 0 &&
        (!document.partitionKeys.includes(phone) || document.partitionKeys.includes(UNASSIGNED_PLAN_KEY)))) {
    throw new EmergencyPlanReadError();
  }
};

/** Object-key order is not a concurrent edit; every actual JSON value is. */
export const equalSavedPlanMessage = (left: MessageData | null, right: MessageData | null): boolean => {
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stable(child)]))
      : value;
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
};

export class EmergencyPlanMessageConflictError extends Error {
  readonly code = "personal-message-conflict";
  constructor() {
    super("The saved message has changed. Review the saved version before saving again.");
    this.name = "EmergencyPlanMessageConflictError";
  }
}

/**
 * UNLOCKED idempotent compare-and-set of one stable message ID. The encrypted
 * journal handles interrupted canonical writes; the caller owns the durable
 * cross-store intent. Untouched messages and document metadata are preserved.
 */
export const compareAndSetScopedEmergencyPlanMessageUnlocked = async (
  phone: string, before: MessageData | null, after: MessageData, assertCurrent: () => void, language?: string,
): Promise<void> => {
  assertCurrent();
  const hasSelector = await assertScopedPhone(phone, assertCurrent);
  const { document } = await readDocument(assertCurrent);
  assertScopedDocument(document, phone, hasSelector);
  const messages = readSavedPlanMessages(document, phone);
  const current = messages.find(message => message.id === after.id) ?? null;
  const alreadySaved = equalSavedPlanMessage(current, after);
  if (!alreadySaved && !equalSavedPlanMessage(current, before)) throw new EmergencyPlanMessageConflictError();
  const next = current === null ? [...messages, after]
    : messages.map(message => message.id === after.id ? after : message);
  const updated = replaceSavedPlanMessages(document, next, phone);
  // A newly named partition may use the chosen UI language. Existing partition
  // language and the metadata of retired flat documents remain authoritative.
  if (document.kind === "partitioned" && !document.partitionKeys.includes(phone) && language) {
    (updated[phone] as Record<string, unknown>).language = language;
  }
  if (!hasSelector) {
    // New accounts have never had this released selector. Bind only an absent
    // key to the independently verified profile phone, after intent preparation.
    // A mismatch is never repaired by guessing or overwriting another account.
    assertCurrent();
    await SecureStore.setItemAsync(USER_PHONE_KEY, phone);
    assertCurrent();
  }
  if (alreadySaved) return;
  assertCurrent();
  await writeDocument(updated, assertCurrent);
  assertCurrent();
};

/** A recoverable read contract for callers that distinguish empty from damaged. */
export const loadEmergencyPlanSnapshot = (): Promise<EmergencyPlanSnapshot> =>
  runBasicPlanRecordTransaction(async (assertCurrent): Promise<EmergencyPlanSnapshot> => {
    const { document, empty, needsUpgrade } = await readDocument(assertCurrent);
    const phone = await accountPhone();
    const messages = readSavedPlanMessages(document, phone);
    assertCurrent();
    if (needsUpgrade) {
      // Preserve the full decoded document (language, other accounts and unknown
      // metadata). Only pre-phone flat records need the compatible projection.
      const upgraded = document.kind === "flat"
        ? replaceSavedPlanMessages(document, messages, targetPartition(document, phone))
        : document.data;
      try {
        await writeDocument(upgraded, assertCurrent);
      } catch {
        // A usable retired record remains usable when encryption/upgrade fails.
        // The journal preserves its prior committed value on an interrupted save.
        console.error("Saved emergency plan upgrade deferred; retained original record.");
        assertCurrent();
      }
    }
    return { status: empty ? "empty" : "ready", messages };
  }).catch(() => ({ status: "unreadable", error: new EmergencyPlanReadError() }));

/** Existing healthy callers retain their shape; unreadable is never empty. */
export const loadEmergencyPlanData = async (): Promise<{ messages: MessageData[] }> => {
  const snapshot = await loadEmergencyPlanSnapshot();
  if (snapshot.status === "unreadable") throw snapshot.error;
  return { messages: snapshot.messages };
};

/** Best-effort upgrade; strict readers still expose any unreadable source. */
export const migrateToNewFormat = async (): Promise<void> => {
  await loadEmergencyPlanSnapshot();
};

export const resetEmergencyPlanData = (): Promise<void> => wipeSensitiveData();

/** Known historical aliases are normalized by the shared document projection. */
export const migrateTopicNames = async (): Promise<void> => {
  await loadEmergencyPlanSnapshot();
};

export default {
  saveEmergencyPlanData,
  mutateEmergencyPlanData,
  loadEmergencyPlanData,
  loadEmergencyPlanSnapshot,
  migrateToNewFormat,
  resetEmergencyPlanData,
  migrateTopicNames,
};
