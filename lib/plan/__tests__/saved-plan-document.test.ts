import type { MessageData } from "../../../app/components/MessageSetup";
import {
  normalizeSavedPlanTopic,
  parseSavedPlanDocument,
  readSavedPlanMessages,
  replaceSavedPlanMessages,
  selectSavedPlanPartition,
} from "../saved-plan-document";

const PHONE = "2025550100";
const OTHER_PHONE = "+12025550199";
const message = (id = "m-1", topic = "Personal Emergency"): MessageData => ({
  id,
  topic,
  message: "Custom prose — 김지원 🚨\nKeep this exact.",
  contacts: [{ id: "c-1", name: "José / أمل", phoneNumber: "+1 (202) 555-0101" }],
});
const storedMessage = (id: string | undefined = "m-1") => ({
  ...(id === undefined ? {} : { id }),
  message: "Original prose",
  contacts: [{ id: "c-1", contactName: "José", contactNumber: "2025550101" }],
});

describe("saved-plan compatibility document", () => {
  it("round-trips all seven topics and multiple messages without changing their data", () => {
    const topics = ["Legal Support", "Personal Emergency", "Child / Family Care", "Elderly Dependent Care", "Pet Care", "Work Absences", "Other"];
    const messages = topics.flatMap((topic, index) => [message(`${index}-1`, topic), message(`${index}-2`, topic)]);
    const result = replaceSavedPlanMessages(parseSavedPlanDocument({}), messages, PHONE);
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual(messages);
    expect((result[PHONE] as { language: string }).language).toBe("en");
  });

  it("preserves locale and metadata at root, partition, category, message and contact levels", () => {
    const original = {
      exportVersion: 12,
      origin: { source: "legacy", flags: [true, null, 7] },
      [PHONE]: {
        language: "ar",
        ownerNote: { preserve: true },
        basicEmergencyInfo: {
          instruction: "Keep category metadata",
          messages: [{
            ...storedMessage(),
            custom: { writtenBy: "owner" },
            contacts: [{ ...storedMessage().contacts[0], relationship: "neighbor", future: { retained: true } }],
          }],
        },
      },
      [OTHER_PHONE]: { language: "ko", lawyerInfo: { messages: [storedMessage("other-account")] }, future: [1, 2] },
    };
    const snapshot = JSON.parse(JSON.stringify(original));
    const doc = parseSavedPlanDocument(original);
    const changed = message();
    changed.contacts[0].name = "Updated name";
    const result = replaceSavedPlanMessages(doc, [changed], PHONE) as typeof original;
    expect(original).toEqual(snapshot);
    expect(result.exportVersion).toBe(12);
    expect(result.origin).toEqual(original.origin);
    expect(result[OTHER_PHONE]).toEqual(original[OTHER_PHONE]);
    expect(result[PHONE].language).toBe("ar");
    expect(result[PHONE].ownerNote).toEqual(original[PHONE].ownerNote);
    expect(result[PHONE].basicEmergencyInfo.instruction).toBe("Keep category metadata");
    expect(result[PHONE].basicEmergencyInfo.messages[0].custom).toEqual({ writtenBy: "owner" });
    expect(result[PHONE].basicEmergencyInfo.messages[0].contacts[0]).toMatchObject({
      id: "c-1", contactName: "Updated name", relationship: "neighbor", future: { retained: true },
    });
  });

  it("preserves flat root metadata and non-English language during migration", () => {
    const source = { messages: [message()], language: "es", installation: { retained: true } };
    const doc = parseSavedPlanDocument(source);
    const result = replaceSavedPlanMessages(doc, readSavedPlanMessages(doc), PHONE);
    expect(result).toMatchObject({ language: "es", installation: { retained: true }, [PHONE]: { language: "es" } });
    expect(result).not.toHaveProperty("messages");
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual([message()]);
  });

  it("retains metadata on flat messages and contacts through migration", () => {
    const source = { messages: [{ ...message(), future: { value: 1 }, contacts: [{ ...message().contacts[0], role: "friend" }] }] };
    const result = replaceSavedPlanMessages(parseSavedPlanDocument(source), [message()], PHONE);
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)[0]).toMatchObject({ future: { value: 1 }, contacts: [{ role: "friend" }] });
  });

  it("clears only the target message lists when given an explicit empty replacement", () => {
    const source = {
      metadata: { version: 8 },
      [PHONE]: {
        language: "zh",
        lawyerInfo: { note: "keep", messages: [storedMessage("legal")] },
        basicEmergencyInfo: { note: "keep personal", messages: [storedMessage("personal")] },
        topics: [{ "  Custom Topic  ": { note: "keep custom", messages: [storedMessage("custom")] } }],
      },
      [OTHER_PHONE]: { language: "fr", lawyerInfo: { messages: [storedMessage("other")] } },
    };
    const result = replaceSavedPlanMessages(parseSavedPlanDocument(source), [], PHONE) as typeof source;
    expect(result.metadata).toEqual(source.metadata);
    expect(result[OTHER_PHONE]).toEqual(source[OTHER_PHONE]);
    expect(result[PHONE]).toEqual({
      language: "zh", lawyerInfo: { note: "keep", messages: [] }, basicEmergencyInfo: { note: "keep personal", messages: [] },
      topics: [{ "  Custom Topic  ": { note: "keep custom", messages: [] } }],
    });
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual([]);
  });

  it("preserves existing language absence rather than inventing a preference on edit", () => {
    const result = replaceSavedPlanMessages(parseSavedPlanDocument({ [PHONE]: { basicEmergencyInfo: { messages: [storedMessage()] } } }), [message()], PHONE);
    expect(result[PHONE]).not.toHaveProperty("language");
  });

  it("creates a separate new partition without replacing another user's data", () => {
    const source = { [OTHER_PHONE]: { language: "es", lawyerInfo: { messages: [storedMessage()] } }, rootMetadata: "retain" };
    const result = replaceSavedPlanMessages(parseSavedPlanDocument(source), [], PHONE);
    expect(result).toEqual({ ...source, [PHONE]: { language: "en" } });
  });

  it("supports the non-dialable unassigned partition", () => {
    const result = replaceSavedPlanMessages(parseSavedPlanDocument({}), [message()], "__unassigned__");
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), "__unassigned__")).toEqual([message()]);
  });

  it.each(["+1 (202) 555-0100", "(202) 555-0100", "202.555.0100", "202 555 0100"])("preserves formatted legacy partition %s as its exact identity", (formattedPhone) => {
    const source = {
      metadata: { retained: true },
      [formattedPhone]: { language: "es", basicEmergencyInfo: { note: "retain", messages: [storedMessage("formatted")] } },
      [PHONE]: { language: "ko", lawyerInfo: { messages: [storedMessage("digits-only")] } },
    };
    const doc = parseSavedPlanDocument(source);
    const loaded = readSavedPlanMessages(doc, formattedPhone);
    expect(loaded.map((value) => value.id)).toEqual(["formatted"]);
    expect(readSavedPlanMessages(doc, PHONE).map((value) => value.id)).toEqual(["digits-only"]);
    const edited = loaded.map((value) => ({ ...value, message: "Edited formatted account" }));
    const result = replaceSavedPlanMessages(doc, edited, formattedPhone);
    expect(result[PHONE]).toEqual(source[PHONE]);
    expect(result.metadata).toEqual(source.metadata);
    expect(result[formattedPhone]).toMatchObject({ language: "es", basicEmergencyInfo: { note: "retain", messages: [{ id: "formatted", message: "Edited formatted account" }] } });
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), formattedPhone)).toEqual(edited);
  });

  it("does not fall back to another account when a stored/explicit phone is absent", () => {
    const doc = parseSavedPlanDocument({ [OTHER_PHONE]: { language: "ko", lawyerInfo: { messages: [storedMessage()] } } });
    expect(selectSavedPlanPartition(doc, PHONE)).toBeUndefined();
    expect(readSavedPlanMessages(doc, PHONE)).toEqual([]);
    expect(selectSavedPlanPartition(doc)).toBe(OTHER_PHONE);
    expect(readSavedPlanMessages(doc)).toHaveLength(1);
  });

  it("selects the first actual partition instead of preceding root metadata", () => {
    const doc = parseSavedPlanDocument({ metadata: { installation: "old" }, [OTHER_PHONE]: { language: "fr" }, [PHONE]: { language: "en" } });
    // JavaScript places integer-like phone keys before other keys. Assert against
    // the parsed partition order, without assuming metadata is the first key.
    expect(selectSavedPlanPartition(doc)).toBe(doc.partitionKeys[0]);
    expect(doc.partitionKeys).not.toContain("metadata");
  });

  it.each(["Custom Topic Name", "  Custom Topic  ", "LEGAL Something Custom", "legal-notice", "My Other"])("preserves unknown topic %p exactly", (topic) => {
    const source = { [PHONE]: { language: "es", topics: [{ [topic]: { note: "keep", messages: [storedMessage()] } }] } };
    const doc = parseSavedPlanDocument(source);
    expect(readSavedPlanMessages(doc, PHONE)[0].topic).toBe(topic);
    const result = replaceSavedPlanMessages(doc, readSavedPlanMessages(doc, PHONE), PHONE) as typeof source;
    expect(result[PHONE].topics[0]).toHaveProperty(topic);
    expect(result[PHONE].topics[0][topic].note).toBe("keep");
  });

  it.each(["법적지원", "Apoyo Legal", "Legal support", "legal support"])("normalizes only known legal alias %s", (topic) => {
    const doc = parseSavedPlanDocument({ messages: [message("legacy", topic)] });
    expect(readSavedPlanMessages(doc)[0]).toEqual({ ...message("legacy", topic), topic: "Legal Support" });
  });

  it("supports lowercase historical other while preserving the stored topic key and its metadata", () => {
    const source = { [PHONE]: { language: "es", topics: [{ other: { note: "keep", messages: [storedMessage()] } }] } };
    const doc = parseSavedPlanDocument(source);
    const messages = readSavedPlanMessages(doc, PHONE);
    expect(messages[0].topic).toBe("Other");
    expect(replaceSavedPlanMessages(doc, messages, PHONE)).toEqual(source);
    expect(normalizeSavedPlanTopic(" OTHER ")).toBe(" OTHER ");
  });

  it("preserves separate category metadata when the same topic occurs in multiple groups", () => {
    const source = { [PHONE]: { topics: [
      { "Pet Care": { label: "first", messages: [storedMessage("pet-1")] } },
      { "Pet Care": { label: "second", messages: [storedMessage("pet-2")] } },
    ] } };
    const doc = parseSavedPlanDocument(source);
    const messages = readSavedPlanMessages(doc, PHONE).map((value) => ({ ...value, message: "edited" }));
    const result = replaceSavedPlanMessages(doc, messages, PHONE) as typeof source;
    expect(result[PHONE].topics[0]["Pet Care"]).toMatchObject({ label: "first", messages: [{ id: "pet-1", message: "edited" }] });
    expect(result[PHONE].topics[1]["Pet Care"]).toMatchObject({ label: "second", messages: [{ id: "pet-2", message: "edited" }] });
  });

  it("retains identity and message/contact metadata when a message changes topic", () => {
    const source = { [PHONE]: { language: "en", basicEmergencyInfo: { note: "keep", messages: [{ ...storedMessage(), future: "retained" }] } } };
    const doc = parseSavedPlanDocument(source);
    const incoming = readSavedPlanMessages(doc, PHONE).map((value) => ({ ...value, topic: "Pet Care" }));
    const result = replaceSavedPlanMessages(doc, incoming, PHONE);
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual(incoming);
    expect(result[PHONE]).toMatchObject({ basicEmergencyInfo: { note: "keep", messages: [] }, topics: [{ "Pet Care": { messages: [{ id: "m-1", future: "retained" }] } }] });
  });

  it("removes deleted messages and contacts without restoring them from preserved metadata", () => {
    const source = { [PHONE]: { language: "en", basicEmergencyInfo: { messages: [storedMessage("keep"), storedMessage("delete")] } } };
    const doc = parseSavedPlanDocument(source);
    const retained = { ...readSavedPlanMessages(doc, PHONE)[0], contacts: [] };
    const result = replaceSavedPlanMessages(doc, [retained], PHONE);
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual([retained]);
  });

  it("generates stable unique IDs for missing legacy messages and contacts, including duplicate prose", () => {
    const missing = { message: "identical", contacts: [{ contactName: "Same", contactNumber: "2025550101" }, { contactName: "Same", contactNumber: "2025550101" }] };
    const source = { [PHONE]: { language: "en", lawyerInfo: { messages: [missing] }, basicEmergencyInfo: { messages: [missing, missing] } } };
    const doc = parseSavedPlanDocument(source);
    const first = readSavedPlanMessages(doc, PHONE);
    const second = readSavedPlanMessages(parseSavedPlanDocument(JSON.parse(JSON.stringify(source))), PHONE);
    expect(second).toEqual(first);
    expect(new Set(first.map((value) => value.id)).size).toBe(3);
    expect(new Set(first.flatMap((value) => value.contacts.map((contact) => contact.id))).size).toBe(6);
    const result = replaceSavedPlanMessages(doc, first, PHONE);
    expect(readSavedPlanMessages(parseSavedPlanDocument(result), PHONE)).toEqual(first);
  });

  it("reserves supplied IDs before allocating missing IDs, including hash collisions with user IDs", () => {
    const missing = { message: "no ID", contacts: [{ contactName: "No ID", contactNumber: "" }] };
    const baseline = { [PHONE]: { basicEmergencyInfo: { messages: [missing] } } };
    const generated = readSavedPlanMessages(parseSavedPlanDocument(baseline), PHONE)[0];
    const source = { [PHONE]: { basicEmergencyInfo: { messages: [missing, { id: generated.id, message: "provided ID", contacts: [{ id: generated.contacts[0].id, contactName: "Provided", contactNumber: "" }] }] } } };
    const result = readSavedPlanMessages(parseSavedPlanDocument(source), PHONE);
    expect(result[0].id).not.toBe(generated.id);
    expect(result[1].id).toBe(generated.id);
    expect(result[0].contacts[0].id).not.toBe(generated.contacts[0].id);
    expect(result[1].contacts[0].id).toBe(generated.contacts[0].id);
  });

  it("allows shared contact identity across different messages without merging phone numbers", () => {
    const first = message("one");
    const second = message("two");
    second.contacts[0].name = "A different display name";
    const doc = parseSavedPlanDocument({ messages: [first, second] });
    expect(readSavedPlanMessages(doc)).toEqual([first, second]);
  });

  it.each([
    null,
    [],
    "bad",
    { unexpected: { unknownMessages: [] } },
    { messages: null },
    { messages: {}, [PHONE]: { language: "en" } },
    { messages: [], [PHONE]: { language: "en" } },
    { messages: [{ ...message(), message: 1 }] },
    { messages: [{ ...message(), topic: "" }] },
    { messages: [{ ...message(), contacts: [{}] }] },
    { messages: [{ ...message(), id: 1 }] },
    { messages: [message(), message()] },
    { messages: [{ ...message(), contacts: [message().contacts[0], message().contacts[0]] }] },
    { [PHONE]: null },
    { [PHONE]: {} },
    { [PHONE]: { futureMessages: { data: [] } } },
    { [PHONE]: { language: "en", messages: [message()] } },
    { [PHONE]: { language: 7 } },
    { [PHONE]: { lawyerInfo: {} } },
    { [PHONE]: { basicEmergencyInfo: { messages: [{ message: "x", contacts: [{ name: "wrong shape", phoneNumber: "" }] }] } } },
    { [PHONE]: { topics: {} } },
    { [PHONE]: { topics: [null] } },
    { [PHONE]: { topics: [{ "Pet Care": { messages: "bad" } }] } },
    { [PHONE]: { lawyerInfo: { messages: [storedMessage()] }, basicEmergencyInfo: { messages: [storedMessage()] } } },
    { [PHONE]: { language: "en" }, [OTHER_PHONE]: { lawyerInfo: {} } },
    { messages: [], metadata: new Date() },
    { messages: [], metadata: Number.NaN },
    { messages: [], metadata: undefined },
    JSON.parse('{"messages":[],"__proto__":{"polluted":true}}'),
  ])("fails closed on unsupported/malformed source %#", (source) => {
    expect(() => parseSavedPlanDocument(source)).toThrow("Unsupported or malformed saved plan document");
  });

  it("rejects cyclic metadata", () => {
    const source: Record<string, unknown> = { messages: [] };
    source.metadata = source;
    expect(() => parseSavedPlanDocument(source)).toThrow();
  });

  it("rejects malformed incoming messages and unsafe target keys without changing the source", () => {
    const source = { [PHONE]: { language: "ar", lawyerInfo: { messages: [storedMessage()] } } };
    const doc = parseSavedPlanDocument(source);
    const snapshot = JSON.stringify(source);
    expect(() => replaceSavedPlanMessages(doc, { messages: [] } as unknown as MessageData[], PHONE)).toThrow();
    expect(() => replaceSavedPlanMessages(doc, [{ ...message(), contacts: null }] as unknown as MessageData[], PHONE)).toThrow();
    expect(() => replaceSavedPlanMessages(doc, [], "__proto__")).toThrow();
    expect(JSON.stringify(source)).toBe(snapshot);
  });
});
