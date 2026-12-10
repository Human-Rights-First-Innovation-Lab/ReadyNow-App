import templates from "../../../app/translations/legal-message-template.json";
import type { BasicPlanDraft, BasicPlanMessageDraft, BasicPlanRecipientSnapshot } from "../../../types/basic-plan";
import { createEmptyBasicPlanDraft, getBasicPlanMessageText } from "../basic-plan-draft";
import {
  generateLegalMessage,
  getBasicPlanLegalErrors,
  getBasicPlanLegalResumeStep,
  getLegalLawyerRecipient,
  initializeLegalMessage,
  isBasicPlanLegalFormStep,
  LegalMessageValidationError,
  prepareBasicPlanLegalSave,
  regenerateLegalMessage,
  updateLegalLawyerRecipient,
  validateLegalMessage,
} from "../basic-plan-legal";

function sharedContact(): BasicPlanRecipientSnapshot {
  return { contactId: "contact-one", name: "Synthetic Shared Contact", phoneNumber: "+12025550102", relationship: "Friend" };
}

function legalDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("synthetic legal:/会", 9);
  draft.values.owner = {
    firstName: " Synthetic ", middleName: " Middle ", lastName: " Owner ",
    hasANumber: "yes", aNumber: "234567890", documents: "  Original documents\nوثائق  ",
  };
  draft.values.medical.medications = "Medical value must not be copied";
  draft.values.medical.takesMedications = "yes";
  draft.values.legal = {
    hasLawyer: "yes",
    lawyer: { firstName: " Synthetic ", lastName: " Lawyer ", phoneNumber: "(202) 555-0101", practice: " Optional practice " },
    sharedContact: sharedContact(), supportDecision: "accepted",
    intake: {
      countryOfBirth: "Retained country", dateOfBirth: "2000-02-02", email: "synthetic@example.invalid",
      emergencyContact: { ...sharedContact(), contactId: "intake-contact", name: "Retained intake person" }, locationPermission: "yes",
    },
  };
  for (const step of ["owner", "a-number", "documents", "medications", "doctor", "medical-needs", "personal-message", "legal-choice", "lawyer-details", "share-contact"] as const) {
    draft.stepStatus[step] = "answered";
  }
  draft.values.medical.medications = "Medical value must not be copied";
  draft.values.medical.hasDoctor = "no";
  draft.values.medical.otherNeeds = "Other medical value must not be copied";
  draft.currentStep = "legal-message";
  return draft;
}

function reviewedMessage(draft: BasicPlanDraft): BasicPlanMessageDraft {
  return {
    generatedText: "Previous reviewed baseline", customText: "  Exact legal prose\nرسالة  ",
    recipients: [getLegalLawyerRecipient(draft)],
  };
}

describe("conditional legal source forms", () => {
  it.each(["legal-choice", "lawyer-details", "share-contact"])("recognizes %s", (step) => expect(isBasicPlanLegalFormStep(step)).toBe(true));
  it.each([null, undefined, "legal-message", "legal-offer", "owner", "constructor", {}, 0])("does not accept an unknown form step %j", (step) => expect(isBasicPlanLegalFormStep(step)).toBe(false));

  it.each(["legal-choice", "lawyer-details"] as const)("validates the merged choice and Yes fields through %s", (step) => {
    const draft = legalDraft();
    draft.values.legal.lawyer = { firstName: " ", lastName: "\n", phoneNumber: "", practice: "" };
    expect(getBasicPlanLegalErrors(step, draft.values)).toEqual({
      lawyerFirstName: "legalRequired", lawyerLastName: "legalRequired", lawyerPhoneNumber: "legalRequired",
    });
    draft.values.legal.hasLawyer = "unanswered";
    expect(getBasicPlanLegalErrors(step, draft.values)).toEqual({ hasLawyer: "legalRequired" });
  });

  it.each(["no", "unknown"] as const)("does not require or erase inactive malformed lawyer details for %s", (choice) => {
    const draft = legalDraft();
    draft.values.legal.hasLawyer = choice;
    draft.values.legal.lawyer = { firstName: "", lastName: "", phoneNumber: "extension", practice: "" };
    draft.values.legal.sharedContact!.phoneNumber = "malformed retained number";
    expect(getBasicPlanLegalErrors("legal-choice", draft.values)).toEqual({});
    const saved = prepareBasicPlanLegalSave(draft, "legal-choice", draft.values, "continue");
    expect(saved.currentStep).toBe("legal-offer");
    expect(saved.values).toEqual(draft.values);
    expect(saved.stepStatus["legal-choice"]).toBe("answered");
  });

  it.each(["2025550101", "(202) 555-0101", "+1 202-555-0101"])("allows optional practice with whole valid phone %j", (phoneNumber) => {
    const draft = legalDraft();
    draft.values.legal.lawyer = { ...draft.values.legal.lawyer, phoneNumber, practice: "" };
    expect(getBasicPlanLegalErrors("legal-choice", draft.values)).toEqual({});
  });
  it.each(["2025550101ext4", "20255501012", "12025550101", "+442055550101", "+1+2025550101", "202/555/0101", "２０２５５５０１０１"])("never truncates or strips malformed phone %j", (phoneNumber) => {
    const draft = legalDraft();
    draft.values.legal.lawyer.phoneNumber = phoneNumber;
    expect(getBasicPlanLegalErrors("lawyer-details", draft.values)).toEqual({ lawyerPhoneNumber: "legalInvalidPhone" });
  });

  it.each(["legal-choice", "lawyer-details"] as const)("completes both conditional statuses from %s and advances directly to sharing", (step) => {
    const draft = legalDraft();
    draft.stepStatus["legal-choice"] = "unanswered";
    draft.stepStatus["lawyer-details"] = "unanswered";
    const before = JSON.stringify(draft);
    const saved = prepareBasicPlanLegalSave(draft, step, draft.values, "continue");
    expect(saved.currentStep).toBe("share-contact");
    expect(saved.stepStatus["legal-choice"]).toBe("answered");
    expect(saved.stepStatus["lawyer-details"]).toBe("answered");
    expect(saved.values.legal.lawyer).toEqual(draft.values.legal.lawyer);
    expect(JSON.stringify(draft)).toBe(before);
  });

  it("requires an explicit complete Yes form before Continue without exposing entered values", () => {
    const draft = legalDraft();
    draft.values.legal.lawyer.phoneNumber = "Sensitive phone extension";
    expect(() => prepareBasicPlanLegalSave(draft, "legal-choice", draft.values, "continue")).toThrow(LegalMessageValidationError);
    try { prepareBasicPlanLegalSave(draft, "legal-choice", draft.values, "continue"); }
    catch (error) {
      expect((error as Error).message).not.toContain("Sensitive");
      expect((error as LegalMessageValidationError).errors).toEqual({ lawyerPhoneNumber: "legalInvalidPhone" });
    }
  });

  it.each(["legal-choice", "lawyer-details"] as const)("Back from %s preserves raw values and returns to Personal", (step) => {
    const draft = legalDraft();
    const values = { legal: { ...draft.values.legal, lawyer: { ...draft.values.legal.lawyer, firstName: "", phoneNumber: "partial" } } };
    const saved = prepareBasicPlanLegalSave(draft, step, values, "back");
    expect(saved.currentStep).toBe("personal-message");
    expect(saved.values.legal.lawyer.phoneNumber).toBe("partial");
    expect(saved.stepStatus["lawyer-details"]).toBe("unanswered");
    expect(saved.stepStatus["legal-choice"]).toBe("answered");
  });

  it("Leave keeps the exact active alias and invalid raw work without upgrading a status", () => {
    const draft = legalDraft();
    draft.stepStatus["legal-choice"] = "unanswered";
    draft.stepStatus["lawyer-details"] = "unanswered";
    draft.values.legal.hasLawyer = "unanswered";
    const saved = prepareBasicPlanLegalSave(draft, "lawyer-details", draft.values, "leave");
    expect(saved.currentStep).toBe("lawyer-details");
    expect(saved.stepStatus["legal-choice"]).toBe("unanswered");
    expect(saved.stepStatus["lawyer-details"]).toBe("unanswered");
  });

  it("edits only source form fields, preserving drafts, contacts, intake, status peers and additive metadata", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.messageDrafts.personal = { generatedText: "Personal text", customText: "Personal edit", recipients: [sharedContact()] };
    const lawyerMetadata = { futurePracticeId: "kept" };
    Object.assign(draft.values.legal.lawyer, lawyerMetadata);
    const values = JSON.parse(JSON.stringify(draft.values)) as BasicPlanDraft["values"];
    values.legal.lawyer = { firstName: "Changed", lastName: "Lawyer", phoneNumber: "2025550109", practice: "" };
    values.legal.sharedContact = null;
    values.legal.supportDecision = "declined";
    values.legal.intake.email = "stale@example.invalid";
    values.owner.firstName = "Stale owner";
    const saved = prepareBasicPlanLegalSave(draft, "legal-choice", values, "continue");
    expect(saved.values.owner).toEqual(draft.values.owner);
    expect(saved.values.legal.sharedContact).toEqual(draft.values.legal.sharedContact);
    expect(saved.values.legal.supportDecision).toBe("accepted");
    expect(saved.values.legal.intake).toEqual(draft.values.legal.intake);
    expect(saved.values.legal.lawyer).toMatchObject(lawyerMetadata);
    expect(saved.messageDrafts).toEqual(draft.messageDrafts);
    expect(saved.values.contacts).toEqual(draft.values.contacts);
  });

  it.each([null, sharedContact()])("allows optional sharing %j and advances to message without assigning a recipient", (contact) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    const saved = prepareBasicPlanLegalSave(draft, "share-contact", { legal: { ...draft.values.legal, sharedContact: contact } }, "continue");
    expect(saved.currentStep).toBe("legal-message");
    expect(saved.stepStatus["share-contact"]).toBe("answered");
    expect(saved.values.legal.sharedContact).toEqual(contact);
    expect(saved.messageDrafts.legal).toEqual(draft.messageDrafts.legal);
  });

  it.each(["contactId", "name", "phoneNumber"] as const)("rejects malformed nonempty sharing %s", (field) => {
    const draft = legalDraft();
    draft.values.legal.sharedContact![field] = "";
    expect(getBasicPlanLegalErrors("share-contact", draft.values)).toEqual({ sharedContact: "legalSharedContactInvalid" });
    expect(() => prepareBasicPlanLegalSave(draft, "share-contact", draft.values, "continue")).toThrow(LegalMessageValidationError);
  });

  it("sharing Back copies only one detached snapshot and follows the displayed legal form", () => {
    const draft = legalDraft();
    const values = { legal: { ...draft.values.legal, hasLawyer: "no" as const, sharedContact: sharedContact() } };
    const saved = prepareBasicPlanLegalSave(draft, "share-contact", values, "back");
    values.legal.sharedContact.name = "Later mutation";
    expect(saved.currentStep).toBe("lawyer-details");
    expect(saved.values.legal.hasLawyer).toBe("yes");
    expect(saved.values.legal.sharedContact?.name).toBe("Synthetic Shared Contact");
  });
});

describe("active legal resume prerequisites", () => {
  it("resumes the actual message without requiring new publication metadata on an answered Personal step", () => {
    expect(getBasicPlanLegalResumeStep(legalDraft())).toBe("legal-message");
  });
  it("honors requested earlier source steps", () => expect(getBasicPlanLegalResumeStep(legalDraft(), "owner")).toBe("owner"));
  it("repairs an invalid answered owner before legal work", () => {
    const draft = legalDraft();
    draft.values.owner.lastName = " ";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("owner");
  });
  it("repairs unanswered source prerequisites", () => {
    const draft = legalDraft();
    draft.stepStatus.documents = "unanswered";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("documents");
  });
  it("respects an optional source skip without copying its retained values", () => {
    const draft = legalDraft();
    draft.stepStatus.documents = "skipped";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("legal-message");
  });
  it.each(["unanswered", "skipped"] as const)("never trusts a %s legal choice as a completed decision", (status) => {
    const draft = legalDraft();
    draft.stepStatus["legal-choice"] = status;
    expect(getBasicPlanLegalResumeStep(draft)).toBe("legal-choice");
  });
  it("repairs invalid active lawyer details even when their saved status says answered", () => {
    const draft = legalDraft();
    draft.values.legal.lawyer.phoneNumber = "partial";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("lawyer-details");
  });
  it("does not require an optional shared contact", () => {
    const draft = legalDraft();
    draft.values.legal.sharedContact = null;
    expect(getBasicPlanLegalResumeStep(draft)).toBe("legal-message");
  });
  it("repairs an invalid active answered sharing snapshot", () => {
    const draft = legalDraft();
    draft.values.legal.sharedContact!.phoneNumber = "partial";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("share-contact");
  });
  it.each(["no", "unknown"] as const)("does not validate inactive retained lawyer/sharing for %s", (choice) => {
    const draft = legalDraft();
    draft.values.legal.hasLawyer = choice;
    draft.values.legal.lawyer.phoneNumber = "partial";
    draft.values.legal.sharedContact!.phoneNumber = "partial";
    draft.currentStep = "legal-offer";
    expect(getBasicPlanLegalResumeStep(draft)).toBe("legal-offer");
  });
  it.each(["personal", "legal"] as const)("keeps pending %s recovery reachable before invalid source data, without publishing", (kind) => {
    const draft = legalDraft();
    const pending = {
      messageId: "stable-id", partitionPhone: "+12025550100", lastSavedSnapshot: null,
      pending: { before: null, after: { id: "stable-id", topic: kind === "legal" ? "Legal Support" : "Personal Emergency", message: "reviewed", contacts: [] } },
    };
    draft.messageDrafts[kind] = { generatedText: "reviewed", customText: null, recipients: [], publication: pending };
    draft.values.owner.firstName = "";
    draft.values.legal.hasLawyer = "unanswered";
    const before = JSON.stringify(draft);
    expect(getBasicPlanLegalResumeStep(draft, "owner")).toBe(`${kind === "legal" ? "legal" : "personal"}-message`);
    expect(JSON.stringify(draft)).toBe(before);
  });
});

describe("reviewed Legal Message generation", () => {
  it("highlights only owner, A-number, documents and optional one shared contact values", () => {
    const draft = legalDraft();
    const before = JSON.stringify(draft);
    const result = generateLegalMessage(draft, "en");
    expect(result.text).toBe(
      "Hello, this is Synthetic Middle Owner. I am interacting with law enforcement and may be detained. This is an automated alert message from the ReadyNow app.\n\n" +
      "My A-number: 234567890\n\nMy important documents:   Original documents\nوثائق  \n\n" +
      "My emergency contact is Synthetic Shared Contact. Their phone number is +12025550102. They have the details of my important documents.",
    );
    expect(result.segments.filter((segment) => segment.source).map((segment) => segment.text)).toEqual([
      "Synthetic Middle Owner", "234567890", draft.values.owner.documents, "Synthetic Shared Contact", "+12025550102",
    ]);
    expect(result.segments.map((segment) => segment.text).join("")).toBe(result.text);
    expect(result.text).not.toMatch(/Synthetic Lawyer|Optional practice|Medical value|Other medical|Retained country|Retained intake|example.invalid/);
    expect(JSON.stringify(draft)).toBe(before);
  });
  it.each(Object.keys(templates))("uses complete source placeholders and localized prose in %s", (language) => {
    const result = generateLegalMessage(legalDraft(), language);
    expect(result.text).toContain("ReadyNow");
    expect(result.text).toContain("234567890");
    expect(result.text).toContain("Synthetic Shared Contact");
    expect(result.text).not.toMatch(/\{(?:name|number|documents|contact|phone)\}/);
    expect(result.segments.filter((segment) => segment.source)).toHaveLength(5);
    if (language !== "en") expect(result.text).not.toContain("Hello, this is");
  });
  it.each(["", "unknown", "EN", "toString", "constructor", "__proto__"])("uses safe English fallback for %j", (language) => {
    expect(generateLegalMessage(legalDraft(), language)).toEqual(generateLegalMessage(legalDraft(), "en"));
  });
  it.each(["unanswered", "skipped"] as const)("omits retained optional %s values", (status) => {
    const draft = legalDraft();
    draft.stepStatus["a-number"] = status;
    draft.stepStatus.documents = status;
    draft.stepStatus["share-contact"] = status;
    const result = generateLegalMessage(draft, "en");
    expect(result.segments.filter((segment) => segment.source).map((segment) => segment.text)).toEqual(["Synthetic Middle Owner"]);
    expect(result.text).not.toMatch(/234567890|Original documents|Synthetic Shared Contact|2025550102/);
  });
  it.each(["no", "unanswered"] as const)("omits retained A-number after %s answer", (hasANumber) => {
    const draft = legalDraft();
    draft.values.owner.hasANumber = hasANumber;
    expect(generateLegalMessage(draft, "en").text).not.toContain("234567890");
  });
  it("omits malformed optional source values and absent sharing without inventing a contact", () => {
    const draft = legalDraft();
    draft.values.owner.aNumber = "123456789";
    draft.values.owner.documents = " \n ";
    draft.values.legal.sharedContact = null;
    const result = generateLegalMessage(draft, "en");
    expect(result.segments.filter((segment) => segment.source).map((segment) => segment.text)).toEqual(["Synthetic Middle Owner"]);
    expect(result.text).not.toMatch(/123456789|emergency contact/);
  });
  it("omits malformed shared snapshots rather than guessing or using the intake contact", () => {
    const draft = legalDraft();
    draft.values.legal.sharedContact!.phoneNumber = "broken";
    expect(generateLegalMessage(draft, "en").text).not.toMatch(/Synthetic Shared Contact|Retained intake person|broken/);
  });
  it("treats placeholder-looking entered text literally", () => {
    const draft = legalDraft();
    draft.values.owner.documents = "{name} <script> literally\n{phone}";
    expect(generateLegalMessage(draft, "en").segments.find((segment) => segment.text === draft.values.owner.documents)?.source).toBe(true);
  });
  it.each(["owner", "legal-choice", "lawyer-details"] as const)("requires explicitly answered %s source", (step) => {
    const draft = legalDraft();
    draft.stepStatus[step] = "unanswered";
    expect(() => generateLegalMessage(draft, "en")).toThrow(LegalMessageValidationError);
  });
  it.each(["no", "unknown", "unanswered"] as const)("cannot generate a lawyer message on %s branch", (answer) => {
    const draft = legalDraft();
    draft.values.legal.hasLawyer = answer;
    expect(() => generateLegalMessage(draft, "en")).toThrow(LegalMessageValidationError);
  });
});

describe("fixed reviewed lawyer destination and exact custom prose", () => {
  it("initializes one deterministic current lawyer recipient, never the shared contact", () => {
    const draft = legalDraft();
    const result = initializeLegalMessage(draft, "en");
    expect(result).toEqual({ generatedText: generateLegalMessage(draft, "en").text, customText: null, recipients: [{
      contactId: "basic-lawyer:synthetic%20legal%3A%2F%E4%BC%9A", name: "Synthetic Lawyer", phoneNumber: "+12025550101", relationship: "",
    }] });
    expect(draft.messageDrafts.legal).toBeNull();
    expect(result.recipients).not.toContainEqual(sharedContact());
  });
  it.each([null, "", "  Exact legal prose\nرسالة  "])("reentry preserves existing baseline, exact custom %j and reviewed destination", (customText) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = { ...reviewedMessage(draft), customText };
    draft.values.legal.lawyer.phoneNumber = "2025550109";
    draft.values.owner.firstName = "Changed Owner";
    const result = initializeLegalMessage(draft, "ar");
    expect(result).toBe(draft.messageDrafts.legal);
    expect(result.generatedText).toBe("Previous reviewed baseline");
    expect(result.customText).toBe(customText);
    expect(result.recipients[0].phoneNumber).toBe("+12025550101");
  });
  it.each([null, "", "  Exact legal prose\nرسالة  "])("explicit regeneration preserves custom %j, old recipient and additive publication data", (customText) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = { ...reviewedMessage(draft), customText };
    Object.assign(draft.messageDrafts.legal, { futureMetadata: { preserved: true } });
    draft.values.legal.lawyer.phoneNumber = "2025550109";
    const before = JSON.stringify(draft);
    const result = regenerateLegalMessage(draft, "ar");
    expect(result.generatedText).toBe(generateLegalMessage(draft, "ar").text);
    expect(result.customText).toBe(customText);
    expect(result.recipients).toEqual(draft.messageDrafts.legal.recipients);
    expect(result).toMatchObject({ futureMetadata: { preserved: true } });
    expect(JSON.stringify(draft)).toBe(before);
  });
  it("explicit recipient review changes only the destination, preserving exact prose and metadata", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    Object.assign(draft.messageDrafts.legal, { futureMetadata: { preserved: true } });
    draft.values.legal.lawyer.firstName = "Changed";
    draft.values.legal.lawyer.phoneNumber = "2025550109";
    const before = JSON.stringify(draft);
    const result = updateLegalLawyerRecipient(draft);
    expect(result.recipients).toEqual([getLegalLawyerRecipient(draft)]);
    expect(result.generatedText).toBe(draft.messageDrafts.legal.generatedText);
    expect(getBasicPlanMessageText(result)).toBe("  Exact legal prose\nرسالة  ");
    expect(result).toMatchObject({ futureMetadata: { preserved: true } });
    expect(JSON.stringify(draft)).toBe(before);
    expect(result.recipients).not.toBe(draft.messageDrafts.legal.recipients);
  });
  it("validates only one current fixed lawyer destination with nonempty exact message text", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = initializeLegalMessage(draft, "en");
    expect(validateLegalMessage(draft)).toEqual({});
    draft.messageDrafts.legal.customText = "";
    expect(validateLegalMessage(draft)).toEqual({ text: "legalMessageRequired" });
    draft.messageDrafts.legal.customText = " \n ";
    expect(validateLegalMessage(draft)).toEqual({ text: "legalMessageRequired" });
  });
  it("does not consider an absent message sendable", () => {
    expect(validateLegalMessage(legalDraft())).toEqual({ text: "legalMessageRequired", recipients: "legalLawyerRecipientRequired" });
  });
  it.each(["name", "phoneNumber", "contactId", "relationship"] as const)("requires explicit review after the current recipient %s differs", (field) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.messageDrafts.legal.recipients[0][field] = field === "phoneNumber" ? "+12025550109" : "Changed field";
    expect(validateLegalMessage(draft)).toEqual({ recipients: "legalLawyerRecipientChanged" });
  });
  it("treats ordinary US formatting of the same full phone as the same destination", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.messageDrafts.legal.recipients[0].phoneNumber = "(202) 555-0101";
    expect(validateLegalMessage(draft)).toEqual({});
  });
  it("blocks a changed source lawyer until explicit destination review and preserves custom text", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.values.legal.lawyer.phoneNumber = "2025550109";
    expect(validateLegalMessage(draft)).toEqual({ recipients: "legalLawyerRecipientChanged" });
    draft.messageDrafts.legal = updateLegalLawyerRecipient(draft);
    expect(validateLegalMessage(draft)).toEqual({});
    expect(getBasicPlanMessageText(draft.messageDrafts.legal)).toBe("  Exact legal prose\nرسالة  ");
  });
  it.each([{ recipients: [] }, { recipients: [sharedContact()] }, { recipients: [sharedContact(), sharedContact()] }])("does not accept shared or multiple recipients %j", ({ recipients }) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = { ...reviewedMessage(draft), recipients };
    expect(validateLegalMessage(draft).recipients).toBeTruthy();
  });
  it.each(["contactId", "name", "phoneNumber"] as const)("rejects a malformed saved recipient %s", (field) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.messageDrafts.legal.recipients[0][field] = "";
    expect(validateLegalMessage(draft)).toEqual({ recipients: "legalLawyerRecipientInvalid" });
  });
  it.each(["no", "unknown", "unanswered"] as const)("retains but refuses to publish an old Legal draft on %s branch", (hasLawyer) => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.values.legal.hasLawyer = hasLawyer;
    const before = JSON.stringify(draft);
    expect(validateLegalMessage(draft).lawyer).toBe("legalLawyerRequired");
    expect(JSON.stringify(draft)).toBe(before);
  });
  it("refuses a malformed current lawyer even when the saved recipient is valid", () => {
    const draft = legalDraft();
    draft.messageDrafts.legal = reviewedMessage(draft);
    draft.values.legal.lawyer.phoneNumber = "partial";
    expect(validateLegalMessage(draft)).toEqual({ lawyer: "legalLawyerInvalid" });
  });
});
