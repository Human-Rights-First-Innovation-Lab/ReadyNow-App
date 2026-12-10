import type { BasicPlanDraft, BasicPlanSupportPayload } from "../../../types/basic-plan";
import { createEmptyBasicPlanDraft, isBasicPlanDraft, isBasicPlanRecord } from "../basic-plan-draft";
import {
  acknowledgeBasicPlanSupport,
  BasicPlanSupportValidationError,
  getBasicPlanLocationAuthorization,
  getBasicPlanSupportErrors,
  getBasicPlanSupportPayload,
  getBasicPlanSupportResumeStep,
  isBasicPlanSupportPayload,
  isBasicPlanSupportStep,
  prepareBasicPlanSupportSave,
  supportDateOfBirthFromInput,
  supportDateOfBirthToInput,
} from "../basic-plan-support";

const today = new Date(2026, 11, 9, 12);

function supportDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("synthetic-support", 8);
  draft.currentStep = "legal-intake";
  for (const step of ["owner", "a-number", "documents", "medications", "doctor", "medical-needs", "personal-message", "legal-choice", "legal-offer", "legal-intake"] as const) draft.stepStatus[step] = "answered";
  draft.values.owner = { firstName: " Synthetic ", middleName: " Middle ", lastName: " Owner ", hasANumber: "yes", aNumber: "234567890", documents: "Synthetic documents" };
  draft.values.medical = { takesMedications: "no", medications: "Retained medication", hasDoctor: "no", doctor: { firstName: "", lastName: "", phoneNumber: "" }, otherNeeds: "None" };
  draft.values.legal.hasLawyer = "no";
  draft.values.legal.supportDecision = "accepted";
  draft.values.legal.intake = {
    countryOfBirth: " Synthetic country ", dateOfBirth: "2000-02-29", email: " synthetic@example.invalid ",
    emergencyContact: { contactId: "support-contact", name: " Synthetic Contact ", phoneNumber: "(202) 555-0101", relationship: " Friend " },
    locationPermission: "yes", locationAuthorization: "granted",
  };
  draft.messageDrafts.personal = { generatedText: "Original", customText: "  Exact personal\nرسالة  ", recipients: [{ contactId: "saved", name: "Saved Contact", phoneNumber: "2025550109", relationship: "" }] };
  draft.messageDrafts.legal = { generatedText: "Retained inactive Legal", customText: "Exact lawyer message", recipients: [] };
  return draft;
}

describe("P6 calendar conversion", () => {
  it.each([ ["02/29/2000", "2000-02-29"], ["12/09/2021", "2021-12-09"], ["01/01/0099", "0099-01-01"] ])("converts only a real complete DOB %s", (input, iso) => {
    expect(supportDateOfBirthFromInput(input)).toBe(iso);
    expect(supportDateOfBirthToInput(iso)).toBe(input);
  });
  it.each(["", "0", "02/", "2/29/2000", "02/29/1900", "04/31/2000", "13/01/2000", "01/00/2000", "01/01/0000", " 02/29/2000 ", "not a birthday"]) ("keeps malformed or partial input verbatim %j", input => {
    expect(supportDateOfBirthFromInput(input)).toBe(input);
    expect(supportDateOfBirthToInput(input)).toBe(input);
  });
  it.each(["2021-12-09", "2000-02-29", "0099-01-01"]) ("accepts a real ISO birthday %s without a locale conversion", value => {
    const draft = supportDraft(); draft.values.legal.intake.dateOfBirth = value;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today).dateOfBirth).toBeUndefined();
  });
  it.each([ ["", "supportRequired"], ["2026-12-10", "supportInvalidDate"], ["2021-12-10", "supportTooYoung"], ["2024-02-30", "supportInvalidDate"], ["1900-02-29", "supportInvalidDate"], ["2000-02-29T00:00:00Z", "supportInvalidDate"], ["12/09/2021", "supportInvalidDate"] ])("validates deployed age/date policy %s", (value, error) => {
    const draft = supportDraft(); draft.values.legal.intake.dateOfBirth = value;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today).dateOfBirth).toBe(error);
  });
  it("retains the deployed leap-day five-year threshold", () => {
    const draft = supportDraft(); draft.values.legal.intake.dateOfBirth = "2019-03-01";
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, new Date(2024, 1, 29)).dateOfBirth).toBeUndefined();
  });
});

describe("P6 full intake rules", () => {
  it.each(["legal-offer", "legal-intake"])("recognizes the actual support step %s", step => expect(isBasicPlanSupportStep(step)).toBe(true));
  it.each([null, undefined, "legal-choice", "legal-message", "heads-up", "constructor", 1])("rejects a non-support step %j", step => expect(isBasicPlanSupportStep(step)).toBe(false));
  it.each(["no", "unknown"] as const)("validates full accepted intake for %s without messages or contacts becoming prerequisites", choice => {
    const draft = supportDraft(); draft.values.legal.hasLawyer = choice;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({});
    expect(getBasicPlanSupportPayload(draft, today).hasImmigrationAttorney).toBe(choice === "no" ? "No" : "Unknown");
  });
  it("returns every required field, including the retained production emergency-contact contract", () => {
    const draft = supportDraft(); draft.values.owner.firstName = " "; draft.values.owner.lastName = "";
    draft.values.legal.intake = { countryOfBirth: " ", dateOfBirth: "", email: "", emergencyContact: null, locationPermission: "unanswered" };
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({
      firstName: "supportRequired", lastName: "supportRequired", countryOfBirth: "supportRequired", dateOfBirth: "supportRequired", email: "supportRequired",
      emergencyContactName: "supportRequired", emergencyContactPhone: "supportRequired", locationPermission: "supportLocationConsent", locationAuthorization: "supportLocationPermission",
    });
  });
  it.each(["not-requested", "denied", "unavailable", "error"] as const)("does not equate consent with observed permission %s", status => {
    const draft = supportDraft(); draft.values.legal.intake.locationAuthorization = status;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({ locationAuthorization: "supportLocationPermission" });
  });
  it.each(["no", "unanswered"] as const)("does not equate OS permission with user consent %s", consent => {
    const draft = supportDraft(); draft.values.legal.intake.locationPermission = consent;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({ locationPermission: "supportLocationConsent" });
  });
  it("reads a missing old permission observation truthfully and retains schema one", () => {
    const draft = supportDraft(); delete draft.values.legal.intake.locationAuthorization;
    expect(isBasicPlanDraft(draft)).toBe(true);
    expect(getBasicPlanLocationAuthorization(draft.values)).toBe("not-requested");
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today).locationAuthorization).toBe("supportLocationPermission");
    for (const invalid of [true, "yes", null, undefined]) {
      expect(isBasicPlanDraft({ ...draft, values: { ...draft.values, legal: { ...draft.values.legal, intake: { ...draft.values.legal.intake, locationAuthorization: invalid } } } })).toBe(false);
    }
  });
  it.each(["2025550101ext5", "20255501012", "12025550101", "+442055550101", "202/555/0101"])("rejects whole invalid contact phone %s", phone => {
    const draft = supportDraft(); draft.values.legal.intake.emergencyContact!.phoneNumber = phone;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({ emergencyContactPhone: "supportInvalidPhone" });
  });
  it.each(["Synthetic", "  Person  "])("requires both contact names without guessing from %s", name => {
    const draft = supportDraft(); draft.values.legal.intake.emergencyContact!.name = name;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({ emergencyContactName: "supportContactFullName" });
  });
  it.each(["bad email@example.invalid", "name@host", "a@@host.test", "@host.test"])("validates emergency-contact email %s", email => {
    const draft = supportDraft(); draft.values.legal.intake.email = email;
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today)).toEqual({ email: "supportInvalidEmail" });
  });
  it.each(["yes", "unanswered"] as const)("blocks a support branch for inactive lawyer answer %s", answer => {
    const draft = supportDraft(); draft.values.legal.hasLawyer = answer;
    expect(getBasicPlanSupportErrors("legal-offer", draft.values, today)).toEqual({ supportDecision: "supportInactive" });
    expect(() => getBasicPlanSupportPayload(draft, today)).toThrow(BasicPlanSupportValidationError);
  });
  it("requires an explicit offer choice without validating retained intake on decline", () => {
    const draft = supportDraft(); draft.values.legal.supportDecision = "unanswered"; draft.values.legal.intake.dateOfBirth = "partial";
    expect(getBasicPlanSupportErrors("legal-offer", draft.values, today)).toEqual({ supportDecision: "supportRequired" });
    draft.values.legal.supportDecision = "declined";
    expect(getBasicPlanSupportErrors("legal-offer", draft.values, today)).toEqual({});
    expect(getBasicPlanSupportErrors("legal-intake", draft.values, today).supportDecision).toBe("supportInactive");
  });
});

describe("P6 scoped transitions and durable acknowledgement", () => {
  it("accepted offer requires fresh intake review and preserves inactive lawyer/custom records", () => {
    const draft = supportDraft(); draft.values.legal.lawyer.firstName = "Retained lawyer";
    const before = JSON.stringify(draft);
    const next = prepareBasicPlanSupportSave(draft, "legal-offer", draft.values, "continue", today);
    expect(next.currentStep).toBe("legal-intake"); expect(next.stepStatus["legal-intake"]).toBe("unanswered");
    expect(next.values).toEqual(draft.values); expect(next.messageDrafts).toEqual(draft.messageDrafts);
    expect(JSON.stringify(draft)).toBe(before);
  });
  it("decline goes to Heads Up without clearing saved intake, notes, messages or consent answers", () => {
    const draft = supportDraft(); const values = structuredClone(draft.values); values.legal.supportDecision = "declined";
    values.legal.intake.dateOfBirth = "stale"; values.legal.lawyer.firstName = "stale"; values.owner.firstName = "stale";
    const next = prepareBasicPlanSupportSave(draft, "legal-offer", values, "continue", today);
    expect(next.currentStep).toBe("heads-up"); expect(next.stepStatus["legal-offer"]).toBe("answered");
    expect(next.values.legal.supportDecision).toBe("declined"); expect(next.values.legal.intake).toEqual(draft.values.legal.intake);
    expect(next.values.legal.lawyer).toEqual(draft.values.legal.lawyer); expect(next.values.owner).toEqual(draft.values.owner);
    expect(next.messageDrafts).toEqual(draft.messageDrafts);
  });
  it.each(["legal-offer", "legal-intake"] as const)("Back retains exact raw %s values and goes to its branch parent", step => {
    const draft = supportDraft(); const values = structuredClone(draft.values);
    if (step === "legal-offer") values.legal.supportDecision = "unanswered";
    else values.legal.intake.dateOfBirth = "02/";
    const next = prepareBasicPlanSupportSave(draft, step, values, "back", today);
    expect(next.currentStep).toBe(step === "legal-offer" ? "legal-choice" : "legal-offer");
    expect(next.stepStatus[step]).toBe("unanswered");
    expect(step === "legal-offer" ? next.values.legal.supportDecision : next.values.legal.intake.dateOfBirth).toBe(step === "legal-offer" ? "unanswered" : "02/");
  });
  it("intake updates only its own known fields and retains additive metadata at every nesting level", () => {
    const draft = supportDraft(); Object.assign(draft.values.legal.intake, { extension: { private: "retained" } });
    Object.assign(draft.values.legal.intake.emergencyContact!, { contactMetadata: "retained" });
    const values = structuredClone(draft.values); values.legal.intake.email = "changed@example.invalid";
    values.owner.firstName = "Stale"; values.legal.hasLawyer = "yes"; values.legal.supportDecision = "declined"; values.legal.sharedContact = values.legal.intake.emergencyContact;
    const next = prepareBasicPlanSupportSave(draft, "legal-intake", values, "continue", today);
    expect(next.values.legal.intake.email).toBe("changed@example.invalid");
    expect(next.values.owner).toEqual(draft.values.owner); expect(next.values.legal.hasLawyer).toBe("no"); expect(next.values.legal.supportDecision).toBe("accepted");
    expect(next.values.legal.sharedContact).toBeNull(); expect(next.messageDrafts).toEqual(draft.messageDrafts);
    expect(next.values.legal.intake).toHaveProperty("extension.private", "retained");
    expect(next.values.legal.intake.emergencyContact).toHaveProperty("contactMetadata", "retained");
    values.legal.intake.emergencyContact!.phoneNumber = "subsequent mutation";
    expect(next.values.legal.intake.emergencyContact!.phoneNumber).toBe("(202) 555-0101");
  });
  it("valid edited intake leaves a draft awaiting an explicit commit rather than a saved modal", () => {
    const draft = supportDraft(); const values = structuredClone(draft.values); values.legal.intake.email = "changed@example.invalid";
    const next = prepareBasicPlanSupportSave(draft, "legal-intake", values, "leave", today);
    expect(next.currentStep).toBe("legal-intake"); expect(next.stepStatus["legal-intake"]).toBe("unanswered");
    expect(() => acknowledgeBasicPlanSupport(next, today)).toThrow(BasicPlanSupportValidationError);
  });
  it("intake confirmation can only acknowledge an answered valid saved review", () => {
    const draft = supportDraft(); const next = prepareBasicPlanSupportSave(draft, "legal-intake", draft.values, "continue", today);
    expect(next.currentStep).toBe("legal-intake"); expect(next.stepStatus["legal-intake"]).toBe("answered");
    expect(acknowledgeBasicPlanSupport(next, today).currentStep).toBe("heads-up");
    next.values.legal.intake.locationPermission = "no";
    expect(() => acknowledgeBasicPlanSupport(next, today)).toThrow(BasicPlanSupportValidationError);
  });
  it("validation errors contain safe keys without sensitive input", () => {
    const draft = supportDraft(); draft.values.legal.intake.email = "Sensitive private bad email";
    try { prepareBasicPlanSupportSave(draft, "legal-intake", draft.values, "continue", today); throw new Error("Expected validation"); }
    catch (error) { expect(error).toBeInstanceOf(BasicPlanSupportValidationError); expect((error as Error).message).not.toContain("Sensitive"); expect((error as BasicPlanSupportValidationError).errors).toEqual({ email: "supportInvalidEmail" }); }
  });
  it.each(["legal-choice", "heads-up"])("rejects a foreign form save %s", step => expect(() => prepareBasicPlanSupportSave(supportDraft(), step as never, supportDraft().values, "continue", today)).toThrow("Unknown Basic Plan support step"));
  it("rejects an unknown action", () => expect(() => prepareBasicPlanSupportSave(supportDraft(), "legal-offer", supportDraft().values, "skip" as never, today)).toThrow("Unknown Basic Plan save action"));
});

describe("P6 resume and legacy payload", () => {
  it("cannot skip a durable pending Next Steps acknowledgement with a query", () => expect(getBasicPlanSupportResumeStep(supportDraft(), "heads-up", today)).toBe("legal-intake"));
  it.each(["unanswered", "skipped"] as const)("repairs an unconfirmed intake %s", status => {
    const draft = supportDraft(); draft.currentStep = "heads-up"; draft.stepStatus["legal-intake"] = status;
    expect(getBasicPlanSupportResumeStep(draft, "heads-up", today)).toBe("legal-intake");
  });
  it("repairs absent OS observations and invalid retained fields on the active accepted branch", () => {
    const draft = supportDraft(); draft.currentStep = "heads-up"; delete draft.values.legal.intake.locationAuthorization;
    expect(getBasicPlanSupportResumeStep(draft, undefined, today)).toBe("legal-intake");
    draft.values.legal.supportDecision = "declined";
    expect(getBasicPlanSupportResumeStep(draft, undefined, today)).toBe("heads-up");
  });
  it("does not open an inactive support branch on the has-lawyer route", () => {
    const draft = supportDraft(); draft.values.legal.hasLawyer = "yes";
    expect(getBasicPlanSupportResumeStep(draft, "legal-intake", today)).toBe("lawyer-details");
  });
  it("preserves source repair and earlier Personal publication recovery", () => {
    const draft = supportDraft(); draft.values.owner.firstName = "";
    expect(getBasicPlanSupportResumeStep(draft, "heads-up", today)).toBe("owner");
    draft.messageDrafts.personal!.publication = { messageId: "saved", partitionPhone: "+12025550101", lastSavedSnapshot: null, pending: { before: null, after: { id: "saved", topic: "Personal", message: "Exact", contacts: [] } } };
    expect(getBasicPlanSupportResumeStep(draft, "heads-up", today)).toBe("personal-message");
  });
  it("projects full deployed fields from answered sources without coords, message drafts or contact-book writes", () => {
    const draft = supportDraft(); const before = JSON.stringify(draft);
    expect(getBasicPlanSupportPayload(draft, today)).toEqual({
      firstName: "Synthetic", middleName: "Middle", lastName: "Owner", aNumber: "234567890", countryOfBirth: "Synthetic country", dateOfBirth: "2000-02-29", hasImmigrationAttorney: "No", immigrationAttorneyNotes: "",
      emergencyContactName: "Synthetic Contact", emergencyContactRelationship: "Friend", emergencyContactEmail: "synthetic@example.invalid", emergencyContactPhone: "2025550101", canContactEmergencyContact: true, enableLocationSharing: true, canHRFContact: false,
    });
    expect(JSON.stringify(draft)).toBe(before);
    expect(isBasicPlanSupportPayload(getBasicPlanSupportPayload(draft, today), today)).toBe(true);
  });
  it("never submits a skipped optional A-number and rejects an invalid answered source", () => {
    const draft = supportDraft(); draft.values.owner.aNumber = "Retained invalid number"; draft.stepStatus["a-number"] = "skipped";
    expect(getBasicPlanSupportPayload(draft, today).aNumber).toBe("");
    draft.stepStatus["a-number"] = "answered";
    expect(() => getBasicPlanSupportPayload(draft, today)).toThrow(BasicPlanSupportValidationError);
  });
  it.each(["legal-choice", "legal-offer", "legal-intake"] as const)("requires explicit answered %s before projecting eligibility", step => {
    const draft = supportDraft(); draft.stepStatus[step] = "unanswered";
    expect(() => getBasicPlanSupportPayload(draft, today)).toThrow(BasicPlanSupportValidationError);
    expect(() => acknowledgeBasicPlanSupport(draft, today)).toThrow(BasicPlanSupportValidationError);
  });
  it.each([ ["canContactEmergencyContact", false], ["enableLocationSharing", false], ["canHRFContact", true], ["countryOfBirth", ""], ["dateOfBirth", "02/29/2000"], ["dateOfBirth", "2026-01-01"], ["hasImmigrationAttorney", "Yes"], ["emergencyContactPhone", "2025550101ext3"], ["emergencyContactName", "Synthetic"], ["emergencyContactEmail", "malformed"], ["aNumber", "000000000"], ["location", { latitude: 1, longitude: 2 }] ])("rejects an unusable committed eligibility snapshot %s=%j", (field, value) => {
    const payload = getBasicPlanSupportPayload(supportDraft(), today);
    expect(isBasicPlanSupportPayload({ ...payload, [field as string]: value }, today)).toBe(false);
  });
  it.each([null, {}, [], { firstName: "Missing rest" }])("rejects malformed payload %j", value => expect(isBasicPlanSupportPayload(value, today)).toBe(false));
  it("codec retains old absent eligibility, recognizes additive protected records, and rejects malformed ones", () => {
    const base = { schemaVersion: 1, revision: 8, draft: supportDraft() };
    expect(isBasicPlanRecord(base)).toBe(true);
    const intake: BasicPlanSupportPayload = getBasicPlanSupportPayload(base.draft, today);
    expect(isBasicPlanRecord({ ...base, legalSupportEligibility: { version: 1, sessionId: "synthetic-support", state: "enabled", intake } })).toBe(true);
    for (const reason of ["has-lawyer", "declined", "incomplete"]) expect(isBasicPlanRecord({ ...base, legalSupportEligibility: { version: 1, sessionId: "synthetic-support", state: "disabled", reason } })).toBe(true);
    for (const invalid of [null, {}, { version: 2, sessionId: "s", state: "disabled", reason: "declined" }, { version: 1, sessionId: "", state: "disabled", reason: "declined" }, { version: 1, sessionId: "s", state: "disabled", reason: "yes" }, { version: 1, sessionId: "s", state: "enabled", intake: { ...intake, location: null } }]) expect(isBasicPlanRecord({ ...base, legalSupportEligibility: invalid })).toBe(false);
  });
});
