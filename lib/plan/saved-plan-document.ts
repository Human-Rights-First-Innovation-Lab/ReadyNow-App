import type { MessageData } from "../../app/components/MessageSetup";

type JsonObject = Record<string, unknown>;

/** A validated, decoded legacy flat or phone-partitioned saved-message document. */
export interface SavedPlanDocument {
  kind: "flat" | "partitioned";
  data: JsonObject;
  partitionKeys: string[];
}

const own = (value: JsonObject, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const fail = (): never => {
  // Do not include stored values, message contents or phone numbers in errors.
  throw new Error("Unsupported or malformed saved plan document");
};

const isPartitionKey = (key: string): boolean => {
  if (key === "__unassigned__") return true;
  // Released writers used the provided phone string verbatim. Recognize common
  // formatting without normalizing identities or merging distinct partitions.
  if (!/^\+?[\d () .-]+$/.test(key)) return false;
  const digits = key.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
};

const assertJson = (value: unknown, ancestors = new Set<object>()): void => {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (!Array.isArray(value) && !isObject(value)) fail();
  const object = value as object;
  if (ancestors.has(object)) fail();
  ancestors.add(object);
  for (const [key, child] of Object.entries(value as JsonObject)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) fail();
    assertJson(child, ancestors);
  }
  ancestors.delete(object);
};

const assertId = (value: JsonObject): void => {
  if (own(value, "id") && (typeof value.id !== "string" || !value.id.trim())) fail();
};

const assertMessage = (value: unknown, flat: boolean): void => {
  if (!isObject(value) || typeof value.message !== "string" || !Array.isArray(value.contacts)) fail();
  const message = value as JsonObject;
  assertId(message);
  if (flat && (typeof message.topic !== "string" || !message.topic.trim())) fail();
  const contactIds = new Set<string>();
  for (const value of message.contacts as unknown[]) {
    if (!isObject(value)) fail();
    const contact = value as JsonObject;
    assertId(contact);
    const name = flat ? "name" : "contactName";
    const number = flat ? "phoneNumber" : "contactNumber";
    if (typeof contact[name] !== "string" || typeof contact[number] !== "string") fail();
    if (typeof contact.id === "string") {
      if (contactIds.has(contact.id)) fail();
      contactIds.add(contact.id);
    }
  }
};

const assertCategory = (value: unknown): void => {
  if (!isObject(value) || !Array.isArray(value.messages)) fail();
  for (const message of (value as JsonObject).messages as unknown[]) assertMessage(message, false);
};

const assertPartition = (value: unknown): void => {
  if (!isObject(value)) fail();
  const partition = value as JsonObject;
  if (own(partition, "messages") ||
    !["language", "lawyerInfo", "basicEmergencyInfo", "topics"].some((key) => own(partition, key))) fail();
  if (own(partition, "language") && typeof partition.language !== "string") fail();
  if (own(partition, "lawyerInfo")) assertCategory(partition.lawyerInfo);
  if (own(partition, "basicEmergencyInfo")) assertCategory(partition.basicEmergencyInfo);
  if (own(partition, "topics")) {
    if (!Array.isArray(partition.topics)) fail();
    for (const group of partition.topics as unknown[]) {
      if (!isObject(group)) fail();
      for (const category of Object.values(group as JsonObject)) assertCategory(category);
    }
  }
};

/** Validate before reading or rewriting. Unknown JSON metadata is retained verbatim. */
export const parseSavedPlanDocument = (value: unknown): SavedPlanDocument => {
  if (!isObject(value)) fail();
  assertJson(value);
  const data = value as JsonObject;
  const partitionKeys = Object.keys(data).filter(isPartitionKey);
  if (own(data, "messages")) {
    if (!Array.isArray(data.messages) || partitionKeys.length > 0) fail();
    if (own(data, "language") && typeof data.language !== "string") fail();
    for (const message of data.messages as unknown[]) assertMessage(message, true);
    const document: SavedPlanDocument = { kind: "flat", data, partitionKeys: [] };
    entries(document); // Also reject ambiguous duplicate supplied message IDs.
    return document;
  }
  if (partitionKeys.length === 0 && Object.keys(data).length > 0) fail();
  for (const key of partitionKeys) assertPartition(data[key]);
  const document: SavedPlanDocument = { kind: "partitioned", data, partitionKeys };
  for (const key of partitionKeys) entries(document, key);
  return document;
};

/** An explicit/stored account never falls through to another account's partition. */
export const selectSavedPlanPartition = (
  document: SavedPlanDocument,
  phoneNumber?: string,
): string | undefined => {
  if (phoneNumber !== undefined) {
    if (!isPartitionKey(phoneNumber)) fail();
    return document.partitionKeys.includes(phoneNumber) ? phoneNumber : undefined;
  }
  return document.partitionKeys[0];
};

/** Only known historical aliases change. Custom topic keys keep their exact spelling. */
export const normalizeSavedPlanTopic = (topic: string): string => {
  if (["Legal Support", "Legal support", "legal support", "법적지원", "Apoyo Legal"].includes(topic)) {
    return "Legal Support";
  }
  return topic === "other" ? "Other" : topic;
};

interface CategoryEntry {
  category: JsonObject;
  topic: string;
  path: (string | number)[];
}

interface MessageEntry {
  message: MessageData;
  raw: JsonObject;
  category?: JsonObject;
}

const categories = (partition: JsonObject, key: string): CategoryEntry[] => {
  const result: CategoryEntry[] = [];
  for (const [field, topic] of [
    ["lawyerInfo", "Legal Support"],
    ["basicEmergencyInfo", "Personal Emergency"],
  ]) {
    if (own(partition, field)) result.push({ category: partition[field] as JsonObject, topic, path: [key, field] });
  }
  ((partition.topics ?? []) as JsonObject[]).forEach((group, index) => {
    Object.entries(group).forEach(([topic, category]) => {
      result.push({ category: category as JsonObject, topic: normalizeSavedPlanTopic(topic), path: [key, "topics", index, topic] });
    });
  });
  return result;
};

const hashPath = (path: (string | number)[]): string => {
  // A deterministic path identifier, not a cryptographic hash or a content hash.
  const text = JSON.stringify(path);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(36);
};

const allocateId = (prefix: string, path: (string | number)[], reserved: Set<string>): string => {
  const base = `legacy-${prefix}-${hashPath(path)}`;
  let id = base;
  let suffix = 1;
  while (reserved.has(id)) id = `${base}-${suffix++}`;
  reserved.add(id);
  return id;
};

const without = (value: JsonObject, keys: string[]): JsonObject =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

const entries = (document: SavedPlanDocument, phoneNumber?: string): MessageEntry[] => {
  const sources: { raw: JsonObject; topic: string; path: (string | number)[]; category?: JsonObject }[] = [];
  if (document.kind === "flat") {
    (document.data.messages as JsonObject[]).forEach((raw, index) => {
      sources.push({ raw, topic: normalizeSavedPlanTopic(raw.topic as string), path: ["flat", index] });
    });
  } else {
    const key = selectSavedPlanPartition(document, phoneNumber);
    if (!key) return [];
    for (const { category, topic, path } of categories(document.data[key] as JsonObject, key)) {
      (category.messages as JsonObject[]).forEach((raw, index) => sources.push({ raw, category, topic, path: [...path, index] }));
    }
  }
  const messageIds = new Set<string>();
  const contactIds = new Set<string>();
  for (const { raw } of sources) {
    if (typeof raw.id === "string") {
      if (messageIds.has(raw.id)) fail();
      messageIds.add(raw.id);
    }
    for (const contact of raw.contacts as JsonObject[]) {
      if (typeof contact.id === "string") contactIds.add(contact.id);
    }
  }
  return sources.map(({ raw, topic, path, category }) => ({
    raw,
    category,
    message: {
      ...without(raw, ["topic", "contacts"]),
      id: typeof raw.id === "string" ? raw.id : allocateId("message", path, messageIds),
      topic,
      message: raw.message as string,
      contacts: (raw.contacts as JsonObject[]).map((contact, index) => ({
        ...without(contact, ["contactName", "contactNumber", "name", "phoneNumber"]),
        id: typeof contact.id === "string" ? contact.id : allocateId("contact", [...path, "contacts", index], contactIds),
        name: contact[document.kind === "flat" ? "name" : "contactName"] as string,
        phoneNumber: contact[document.kind === "flat" ? "phoneNumber" : "contactNumber"] as string,
      })),
    },
  }));
};

export const readSavedPlanMessages = (
  document: SavedPlanDocument,
  phoneNumber?: string,
): MessageData[] => entries(document, phoneNumber).map(({ message }) => message);

/**
 * Replace only the selected account's message lists. Metadata, language, other
 * accounts, and unchanged message/contact IDs survive every compatible edit.
 * An empty list deliberately clears messages while retaining category metadata.
 */
export const replaceSavedPlanMessages = (
  document: SavedPlanDocument,
  messages: MessageData[],
  targetPhone: string,
): JsonObject => {
  if (!isPartitionKey(targetPhone)) fail();
  const incoming = readSavedPlanMessages(parseSavedPlanDocument({ messages }));
  const data = JSON.parse(JSON.stringify(document.data)) as JsonObject;
  const cloned = parseSavedPlanDocument(data);
  const previous = entries(cloned, targetPhone);
  const previousById = new Map(previous.map((entry) => [entry.message.id, entry]));
  let partition: JsonObject;
  if (cloned.kind === "flat") {
    delete data.messages;
    partition = { language: typeof data.language === "string" ? data.language : "en" };
    data[targetPhone] = partition;
  } else if (own(data, targetPhone)) {
    partition = data[targetPhone] as JsonObject;
  } else {
    partition = { language: "en" };
    data[targetPhone] = partition;
  }
  const existingCategories = categories(partition, targetPhone);
  for (const { category } of existingCategories) category.messages = [];
  for (const message of incoming) {
    if (["__proto__", "prototype", "constructor"].includes(message.topic)) fail();
    const previousEntry = previousById.get(message.id);
    let category = previousEntry?.message.topic === message.topic ? previousEntry.category : undefined;
    category ??= existingCategories.find((entry) => entry.topic === message.topic)?.category;
    if (!category) {
      category = { messages: [] };
      const field = message.topic === "Legal Support" ? "lawyerInfo" : message.topic === "Personal Emergency" ? "basicEmergencyInfo" : undefined;
      if (field) partition[field] = category;
      else {
        const groups = (partition.topics ??= []) as JsonObject[];
        if (groups.length === 0) groups.push({});
        groups[0][message.topic] = category;
      }
      existingCategories.push({ category, topic: message.topic, path: [] });
    }
    const previousContacts = new Map(previousEntry?.message.contacts.map((contact) => [contact.id, contact]) ?? []);
    const raw = {
      ...without(previousEntry?.raw ?? {}, ["topic", "contacts"]),
      ...without(message as unknown as JsonObject, ["topic", "contacts"]),
      id: message.id,
      message: message.message,
      contacts: message.contacts.map((contact) => ({
        ...without((previousContacts.get(contact.id) ?? {}) as unknown as JsonObject, ["name", "phoneNumber"]),
        ...without(contact as unknown as JsonObject, ["name", "phoneNumber"]),
        id: contact.id,
        contactName: contact.name,
        contactNumber: contact.phoneNumber,
      })),
    };
    (category.messages as unknown[]).push(raw);
  }
  // Validate the finished document as well as the inputs before storage is touched.
  parseSavedPlanDocument(data);
  return data;
};
