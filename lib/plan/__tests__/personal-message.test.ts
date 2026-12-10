import { createEmptyBasicPlanDraft, getBasicPlanMessageText } from "../basic-plan-draft";
import {
  contactToRecipient,
  createPersonalContact,
  findDuplicatePersonalContact,
  generatePersonalMessage,
  initializePersonalMessage,
  normalizeUSContactPhone,
  PersonalMessageValidationError,
  regeneratePersonalMessage,
  validatePersonalContact,
  validatePersonalMessage,
  type PersonalContactFields,
} from "../personal-message";
import templates from "../../../app/translations/personal-message-template.json";
import type { BasicPlanContact, BasicPlanDraft, BasicPlanMessageDraft, BasicPlanStep } from "../../../types/basic-plan";

function sourceDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("synthetic-personal-session", 7);
  draft.values.owner = {
    firstName: "  Synthetic ", middleName: " Middle ", lastName: " Owner  ",
    hasANumber: "yes", aNumber: "234567890", documents: "  Exact documents\nوثائق  ",
  };
  draft.values.medical = {
    takesMedications: "yes", medications: "  Exact medication details\n藥  ", hasDoctor: "yes",
    doctor: { firstName: "  Synthetic ", lastName: " Doctor ", phoneNumber: "(202) 555-0102" },
    otherNeeds: "  Exact other needs\n보조 기구  ",
  };
  for (const step of ["owner", "a-number", "documents", "medications", "doctor", "medical-needs"] as const) {
    draft.stepStatus[step] = "answered";
  }
  draft.currentStep = "personal-message";
  return draft;
}

function contactFields(): PersonalContactFields {
  return { firstName: " Synthetic ", lastName: " Contact ", phoneNumber: "(202) 555-0101", relationship: " Friend " };
}

function personalMessage(): BasicPlanMessageDraft {
  return {
    generatedText: "Generated baseline",
    customText: "  Exact custom text\nرسالة  ",
    recipients: [contactToRecipient(createPersonalContact("contact-a", contactFields()))],
  };
}

describe("reviewed Personal Message generation", () => {
  it("contains entered values only once and highlights precisely those source values", () => {
    const draft = sourceDraft();
    const before = JSON.stringify(draft);
    const result = generatePersonalMessage(draft, "en");
    expect(result.text).toBe(
      "Hello, this is Synthetic Middle Owner. I am interacting with law enforcement and may be detained. " +
      "This is an automated alert message from the ReadyNow app.\n\n" +
      "My A-number: 234567890\n\nMy important documents:   Exact documents\nوثائق  \n\n" +
      "My medications:   Exact medication details\n藥  \n\nMy doctor: Synthetic Doctor\nPhone: (202) 555-0102\n\n" +
      "My other medical needs:   Exact other needs\n보조 기구  ",
    );
    expect(result.segments.map((part) => part.text).join("")).toBe(result.text);
    expect(result.segments.filter((part) => part.source).map((part) => part.text)).toEqual([
      "Synthetic Middle Owner", "234567890", draft.values.owner.documents,
      draft.values.medical.medications, "Synthetic Doctor", "(202) 555-0102", draft.values.medical.otherNeeds,
    ]);
    expect(JSON.stringify(draft)).toBe(before);
  });

  it.each(Object.keys(templates))("generates complete localized copy without placeholder tokens in %s", (language) => {
    const result = generatePersonalMessage(sourceDraft(), language);
    expect(result.text).toContain("Synthetic Middle Owner");
    expect(result.text).toContain("ReadyNow");
    expect(result.text).toContain("234567890");
    expect(result.text).not.toMatch(/\{(?:name|number|documents|medications|doctor|phone|needs)\}/);
    expect(result.segments.filter((segment) => segment.source)).toHaveLength(7);
    if (language !== "en") expect(result.text).not.toContain("Hello, this is");
  });

  it.each(["", "EN", "xx", "toString", "constructor", "__proto__"])("uses English for an unknown language %j", (language) => {
    expect(generatePersonalMessage(sourceDraft(), language)).toEqual(generatePersonalMessage(sourceDraft(), "en"));
  });

  it.each(["unanswered", "skipped"] as const)("requires an active answered owner rather than retained %s values", (status) => {
    const draft = sourceDraft();
    draft.stepStatus.owner = status;
    expect(() => generatePersonalMessage(draft, "en")).toThrow(PersonalMessageValidationError);
  });

  it.each(["firstName", "lastName"] as const)("rejects an invalid answered owner %s without disclosing values", (field) => {
    const draft = sourceDraft();
    draft.values.owner[field] = "  ";
    try {
      generatePersonalMessage(draft, "en");
      throw new Error("Expected validation error");
    } catch (error) {
      expect(error).toBeInstanceOf(PersonalMessageValidationError);
      expect((error as Error).message).not.toContain("Synthetic");
    }
  });

  const optionalSteps: [BasicPlanStep, string[]][] = [
    ["a-number", ["234567890"]],
    ["documents", ["Exact documents", "وثائق"]],
    ["medications", ["Exact medication details", "藥"]],
    ["doctor", ["Synthetic Doctor", "(202) 555-0102"]],
    ["medical-needs", ["Exact other needs", "보조 기구"]],
  ];
  it.each(optionalSteps)("never copies skipped %s details", (step, secrets) => {
    const draft = sourceDraft();
    draft.stepStatus[step] = "skipped";
    const result = generatePersonalMessage(draft, "en");
    for (const secret of secrets) expect(result.text).not.toContain(secret);
    expect(draft.stepStatus[step]).toBe("skipped");
  });
  it.each(optionalSteps)("never copies unanswered %s details", (step, secrets) => {
    const draft = sourceDraft();
    draft.stepStatus[step] = "unanswered";
    const result = generatePersonalMessage(draft, "en");
    for (const secret of secrets) expect(result.text).not.toContain(secret);
  });

  it.each(["no", "unanswered"] as const)("omits retained conditional details for %s choices", (choice) => {
    const draft = sourceDraft();
    draft.values.owner.hasANumber = choice;
    draft.values.medical.takesMedications = choice;
    draft.values.medical.hasDoctor = choice;
    const result = generatePersonalMessage(draft, "en");
    for (const secret of ["234567890", "Exact medication details", "Synthetic Doctor", "(202) 555-0102"]) {
      expect(result.text).not.toContain(secret);
    }
  });

  it("omits malformed answered optional values rather than upgrading retained data to instructions", () => {
    const draft = sourceDraft();
    draft.values.owner.aNumber = "123456789";
    draft.values.owner.documents = " \n ";
    draft.values.medical.medications = "\t";
    draft.values.medical.doctor.phoneNumber = "2025550102 ext 4";
    draft.values.medical.otherNeeds = " ";
    const result = generatePersonalMessage(draft, "en");
    expect(result.segments.filter((segment) => segment.source).map((segment) => segment.text)).toEqual(["Synthetic Middle Owner"]);
    expect(result.text).toBe(templates.en.introduction.replace("{name}", "Synthetic Middle Owner"));
    expect(result.text).not.toContain("123456789");
  });

  it("does not manufacture optional content, contacts, an example regimen, or medical promises", () => {
    const draft = createEmptyBasicPlanDraft("blank-optionals");
    draft.values.owner.firstName = "One";
    draft.values.owner.lastName = "Owner";
    draft.stepStatus.owner = "answered";
    const result = generatePersonalMessage(draft, "en");
    expect(result.text).toBe(templates.en.introduction.replace("{name}", "One Owner"));
    expect(result.text).not.toMatch(/insulin|metformin|three times|attorney|please contact/i);
    expect(draft.messageDrafts.personal).toBeNull();
    expect(draft.values.contacts).toEqual([]);
  });

  it("treats source strings literally instead of interpolating entered placeholder-looking text", () => {
    const draft = sourceDraft();
    draft.values.owner.documents = "{name} <script> literally\n{phone}";
    const result = generatePersonalMessage(draft, "en");
    expect(result.text).toContain(draft.values.owner.documents);
    expect(result.segments.find((segment) => segment.text === draft.values.owner.documents)?.source).toBe(true);
  });
});

describe("explicit generated baseline and customized prose", () => {
  it("initializes only an absent Personal draft without assigning or saving recipients", () => {
    const draft = sourceDraft();
    const before = JSON.stringify(draft);
    expect(initializePersonalMessage(draft, "en")).toEqual({
      generatedText: generatePersonalMessage(draft, "en").text, customText: null, recipients: [],
    });
    expect(JSON.stringify(draft)).toBe(before);
  });

  it.each([null, "", "  Exact custom text\nرسالة  "])("never rewrites existing generated/custom text on initialization: %j", (customText) => {
    const draft = sourceDraft();
    draft.messageDrafts.personal = { ...personalMessage(), customText };
    draft.values.owner.firstName = "Changed source";
    const message = initializePersonalMessage(draft, "ar");
    expect(message).toBe(draft.messageDrafts.personal);
    expect(message.generatedText).toBe("Generated baseline");
    expect(message.customText).toBe(customText);
  });

  it.each([null, "", "  Exact custom text\nرسالة  "])("explicit regeneration preserves recipients, metadata and custom text %j", (customText) => {
    const draft = sourceDraft();
    const metadata = { unknownFutureMetadata: { original: true } };
    draft.messageDrafts.personal = { ...personalMessage(), customText, ...metadata };
    const before = JSON.stringify(draft);
    const result = regeneratePersonalMessage(draft, "ar");
    expect(result.generatedText).toBe(generatePersonalMessage(draft, "ar").text);
    expect(result.customText).toBe(customText);
    expect(result.recipients).toEqual(draft.messageDrafts.personal.recipients);
    expect(result).toMatchObject(metadata);
    expect(JSON.stringify(draft)).toBe(before);
    expect(getBasicPlanMessageText(result)).toBe(customText ?? result.generatedText);
  });
});

describe("US Personal contact validation", () => {
  it.each(["2025550101", "202-555-0101", "(202) 555-0101", "202.555.0101", "+12025550101", " +1 (202) 555-0101 "])(
    "normalizes the complete accepted phone %j", (value) => {
      expect(normalizeUSContactPhone(value)).toBe("+12025550101");
    },
  );
  it.each(["", " ", "202555010", "20255501012", "12025550101", "+44 20 5555 0101", "+2 2025550101", "+1+2025550101", "202+5550101", "202abc5550101", "2025550101 ext 4", "2025550101x", "２０２５５５０１０１", "202/555/0101", "202,555,0101"])(
    "rejects malformed phone %j without truncating or discarding suffixes", (value) => {
      expect(normalizeUSContactPhone(value)).toBeNull();
    },
  );

  it("requires only first name and a valid phone, with independently optional last name and relationship", () => {
    expect(validatePersonalContact({ firstName: " ", lastName: "", phoneNumber: "\n", relationship: "" })).toEqual({
      firstName: "personalContactRequired", phoneNumber: "personalContactRequired",
    });
    expect(validatePersonalContact({ firstName: "One", lastName: "", phoneNumber: "2025550101 extension", relationship: "" })).toEqual({
      phoneNumber: "personalContactInvalidPhone",
    });
    expect(validatePersonalContact({ firstName: "One", lastName: "", phoneNumber: "2025550101", relationship: "" })).toEqual({});
  });

  it("builds a stable reusable contact and a detached reviewed snapshot without splitting a name", () => {
    const fields = contactFields();
    fields.firstName = " Two first names ";
    const before = JSON.stringify(fields);
    const contact = createPersonalContact("supplied-contact-id", fields);
    expect(contact).toEqual({
      id: "supplied-contact-id", displayName: "Two first names Contact", firstName: "Two first names",
      lastName: "Contact", phoneNumber: "+12025550101", relationship: "Friend",
    });
    const snapshot = contactToRecipient(contact);
    contact.displayName = "Changed later";
    contact.phoneNumber = "+12025550109";
    contact.relationship = "Changed later";
    expect(snapshot).toEqual({ contactId: "supplied-contact-id", name: "Two first names Contact", phoneNumber: "+12025550101", relationship: "Friend" });
    expect(JSON.stringify(fields)).toBe(before);
  });

  it("keeps an existing unsplit display name when producing a snapshot", () => {
    const contact: BasicPlanContact = {
      id: "unsplit-id", displayName: "Original Unsplit Name", firstName: "", lastName: "",
      phoneNumber: "2025550101", relationship: "Original relationship",
    };
    expect(contactToRecipient(contact).name).toBe("Original Unsplit Name");
    expect(contact.firstName).toBe("");
  });

  it("can use explicit first and last names when a contact has no display label", () => {
    const contact = createPersonalContact("explicit-name", contactFields());
    contact.displayName = " ";
    expect(contactToRecipient(contact).name).toBe("Synthetic Contact");
  });

  it.each(["", " \n "])("rejects a missing caller-supplied ID %j", (id) => {
    expect(() => createPersonalContact(id, contactFields())).toThrow(PersonalMessageValidationError);
  });
  it("rejects an invalid contact rather than assigning a new identity or exposing its values", () => {
    const fields = { ...contactFields(), phoneNumber: "2025550101 ext secret" };
    expect(() => createPersonalContact("stable-id", fields)).toThrow("Please check the Personal Message information.");
    expect(() => contactToRecipient({ ...createPersonalContact("valid", contactFields()), phoneNumber: fields.phoneNumber })).toThrow(PersonalMessageValidationError);
  });

  it("reports same-number contacts for an explicit reuse choice without merging distinct identities", () => {
    const first = createPersonalContact("first-id", contactFields());
    const second = { ...createPersonalContact("second-id", contactFields()), firstName: "Other", displayName: "Other Person", relationship: "Other" };
    const invalid = { ...first, id: "invalid", phoneNumber: "bad 2025550101" };
    const contacts = [invalid, first, second];
    const before = JSON.stringify(contacts);
    expect(findDuplicatePersonalContact(contacts, "+1 202-555-0101")).toBe(first);
    expect(findDuplicatePersonalContact(contacts, "2025550101", "first-id")).toBe(second);
    expect(findDuplicatePersonalContact([first], "2025550101", "first-id")).toBeUndefined();
    expect(findDuplicatePersonalContact(contacts, "2025550109")).toBeUndefined();
    expect(findDuplicatePersonalContact(contacts, "2025550101 ext 3")).toBeUndefined();
    expect(JSON.stringify(contacts)).toBe(before);
  });
});

describe("explicit Personal Message save readiness", () => {
  it("requires actual nonblank prose and at least one explicit recipient", () => {
    expect(validatePersonalMessage(null)).toEqual({ text: "personalMessageRequired", recipients: "personalRecipientsRequired" });
    expect(validatePersonalMessage({ generatedText: "", customText: null, recipients: [] })).toEqual({ text: "personalMessageRequired", recipients: "personalRecipientsRequired" });
    const message = personalMessage();
    message.recipients = [];
    expect(validatePersonalMessage(message)).toEqual({ recipients: "personalRecipientsRequired" });
  });

  it.each(["", " \n "])("does not fall back to generated text after deliberate empty custom editing %j", (customText) => {
    const message = { ...personalMessage(), customText };
    expect(validatePersonalMessage(message)).toEqual({ text: "personalMessageRequired" });
  });

  it("accepts exact custom prose, without trimming or rewriting stored content", () => {
    const message = personalMessage();
    const before = JSON.stringify(message);
    expect(validatePersonalMessage(message)).toEqual({});
    message.customText = null;
    expect(validatePersonalMessage(message)).toEqual({});
    message.customText = personalMessage().customText;
    expect(JSON.stringify(message)).toBe(before);
  });

  it.each(["contactId", "name", "phoneNumber"] as const)("requires a valid explicit recipient %s", (field) => {
    const message = personalMessage();
    message.recipients[0][field] = " ";
    expect(validatePersonalMessage(message)).toEqual({ recipients: "personalRecipientsInvalid" });
  });

  it("rejects duplicate phone snapshots even for distinct contact identities", () => {
    const message = personalMessage();
    message.recipients.push({ contactId: "different-contact", name: "Another Name", phoneNumber: "202-555-0101", relationship: "Different" });
    expect(validatePersonalMessage(message)).toEqual({ recipients: "personalRecipientsDuplicate" });
  });

  it("rejects a repeated contact identity even if snapshots contain different phones", () => {
    const message = personalMessage();
    message.recipients.push({ ...message.recipients[0], phoneNumber: "+12025550102" });
    expect(validatePersonalMessage(message)).toEqual({ recipients: "personalRecipientsDuplicate" });
  });

  it("accepts multiple distinct explicit recipients without requiring unrelated contacts", () => {
    const message = personalMessage();
    message.recipients.push({ contactId: "second-id", name: "Another Name", phoneNumber: "+12025550102", relationship: "" });
    expect(validatePersonalMessage(message)).toEqual({});
    expect(message.recipients).toHaveLength(2);
  });
});
