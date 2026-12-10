import { createEmptyBasicPlanDraft, isBasicPlanDraft } from "../basic-plan-draft";
import {
  BASIC_PLAN_SOURCE_STEPS,
  BasicPlanSourceValidationError,
  getBasicPlanSourceErrors,
  getBasicPlanSourceResumeStep,
  isBasicPlanSourceStep,
  prepareBasicPlanSourceSave,
  type BasicPlanSourceStep,
} from "../basic-plan-source";
import type { BasicPlanDraft, BasicPlanValues } from "../../../types/basic-plan";

function completeValues(): BasicPlanValues {
  const values = createEmptyBasicPlanDraft("synthetic-source").values;
  values.owner = {
    firstName: "  Synthetic first  ", middleName: "Optional middle", lastName: "Synthetic last",
    hasANumber: "yes", aNumber: "234567890", documents: "  Directions\n原本  ",
  };
  values.medical = {
    takesMedications: "yes", medications: "  Exact instructions\nدواء  ", hasDoctor: "yes",
    doctor: { firstName: "Synthetic", lastName: "Doctor", phoneNumber: "(202) 555-0102" },
    otherNeeds: "  Keep this text exactly.\n보조 기구  ",
  };
  return values;
}

function populatedDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("source-session", 7);
  draft.values = completeValues();
  draft.values.contacts = [{
    id: "contact-id", displayName: "Unsplit original", firstName: "", lastName: "",
    phoneNumber: "+12025550101", relationship: "Friend",
  }];
  const recipient = { contactId: "contact-id", name: "Reviewed snapshot", phoneNumber: "2025550101", relationship: "Friend" };
  draft.values.legal.hasLawyer = "yes";
  draft.values.legal.sharedContact = { ...recipient };
  draft.values.legal.intake.emergencyContact = { ...recipient };
  draft.values.legal.intake.email = "synthetic@example.test";
  draft.messageDrafts = {
    personal: { generatedText: "Original generated", customText: "  My exact custom prose\n  ", recipients: [{ ...recipient }] },
    legal: { generatedText: "Original legal", customText: "", recipients: [{ ...recipient }] },
  };
  draft.stepStatus["personal-message"] = "answered";
  draft.stepStatus["legal-choice"] = "answered";
  draft.stepStatus["legal-message"] = "answered";
  return draft;
}

describe("Basic Plan source validation", () => {
  it("recognizes only the six known source steps", () => {
    expect(BASIC_PLAN_SOURCE_STEPS).toEqual(["owner", "a-number", "documents", "medications", "doctor", "medical-needs"]);
    for (const step of BASIC_PLAN_SOURCE_STEPS) expect(isBasicPlanSourceStep(step)).toBe(true);
    for (const value of ["personal-message", "heads-up", "Owner", null, undefined, ["owner"], {}]) {
      expect(isBasicPlanSourceStep(value)).toBe(false);
    }
  });

  it.each(BASIC_PLAN_SOURCE_STEPS)("fresh %s needs an explicit answer and never receives sample defaults", (step) => {
    const draft = createEmptyBasicPlanDraft("empty-source");
    const before = JSON.stringify(draft);
    expect(Object.keys(getBasicPlanSourceErrors(step, draft.values)).length).toBeGreaterThan(0);
    expect(JSON.stringify(draft)).toBe(before);
    expect(draft.values.owner.firstName).toBe("");
    expect(draft.values.medical.medications).toBe("");
    expect(draft.messageDrafts).toEqual({ personal: null, legal: null });
  });

  it("requires first and last names independently, with an optional middle name", () => {
    const values = completeValues();
    values.owner.firstName = " \n ";
    values.owner.lastName = "\t";
    expect(getBasicPlanSourceErrors("owner", values)).toEqual({ firstName: "sourceRequired", lastName: "sourceRequired" });
    values.owner.firstName = "Single first";
    values.owner.lastName = "Single last";
    values.owner.middleName = "";
    expect(getBasicPlanSourceErrors("owner", values)).toEqual({});
  });

  it.each(["", "   "])("distinguishes missing A-number from malformed A-number: %j", (number) => {
    const values = completeValues();
    values.owner.aNumber = number;
    expect(getBasicPlanSourceErrors("a-number", values)).toEqual({ aNumber: "sourceRequired" });
  });

  it.each(["23456789", "2345678901", "A23456789", " 234567890", "234567890 ", "２３４５６７８９０", "000000000", "123456789", "123123123"])(
    "preserves the existing A-number rejection policy: %s", (number) => {
      const values = completeValues();
      values.owner.aNumber = number;
      expect(getBasicPlanSourceErrors("a-number", values)).toEqual({ aNumber: "sourceInvalidANumber" });
      expect(values.owner.aNumber).toBe(number);
    },
  );

  it.each(["234567890", "001234567", "987654321"])("accepts an actual nine-digit A-number: %s", (number) => {
    const values = completeValues();
    values.owner.aNumber = number;
    expect(getBasicPlanSourceErrors("a-number", values)).toEqual({});
  });

  it.each([
    ["a-number", "hasANumber"], ["medications", "takesMedications"], ["doctor", "hasDoctor"],
  ] as const)("requires an explicit %s choice", (step, field) => {
    const values = completeValues();
    if (field === "hasANumber") values.owner.hasANumber = "unanswered";
    else values.medical[field] = "unanswered";
    expect(getBasicPlanSourceErrors(step, values)).toEqual({ [field]: "sourceRequired" });
  });

  it("treats No as an answer without validating retained inactive details", () => {
    const values = completeValues();
    values.owner.hasANumber = "no";
    values.owner.aNumber = "retained invalid number";
    values.medical.takesMedications = "no";
    values.medical.medications = "";
    values.medical.hasDoctor = "no";
    values.medical.doctor = { firstName: "", lastName: "", phoneNumber: "not a phone" };
    for (const step of ["a-number", "medications", "doctor"] as const) {
      expect(getBasicPlanSourceErrors(step, values)).toEqual({});
    }
  });

  it.each([
    ["documents", "documents"], ["medications", "medications"], ["medical-needs", "otherNeeds"],
  ] as const)("requires nonblank %s details only on Continue", (step, field) => {
    const values = completeValues();
    if (field === "documents") values.owner.documents = " \n ";
    else values.medical[field] = " \n ";
    expect(getBasicPlanSourceErrors(step, values)).toEqual({ [field]: "sourceRequired" });
  });

  it("requires the doctor's three visible fields independently", () => {
    const values = completeValues();
    values.medical.doctor = { firstName: " ", lastName: "", phoneNumber: "" };
    expect(getBasicPlanSourceErrors("doctor", values)).toEqual({
      doctorFirstName: "sourceRequired", doctorLastName: "sourceRequired", doctorPhoneNumber: "sourceRequired",
    });
  });

  it.each(["2025550102", "(202) 555-0102", "202.555.0102", "+1 202-555-0102", " +1 (202) 555-0102 "])(
    "accepts US phone formatting without altering the raw value: %s", (number) => {
      const values = completeValues();
      values.medical.doctor.phoneNumber = number;
      expect(getBasicPlanSourceErrors("doctor", values)).toEqual({});
      expect(values.medical.doctor.phoneNumber).toBe(number);
    },
  );

  it.each(["202555010", "20255501022", "+44 20 5555 0102", "12025550102", "2025550102 ext 4", "202abc5550102", "+2 2025550102", "202+5550102"])(
    "rejects invalid phones instead of truncating into a different number: %s", (number) => {
      const values = completeValues();
      values.medical.doctor.phoneNumber = number;
      expect(getBasicPlanSourceErrors("doctor", values)).toEqual({ doctorPhoneNumber: "sourceInvalidPhone" });
      expect(values.medical.doctor.phoneNumber).toBe(number);
    },
  );
});

describe("Basic Plan explicit source transitions", () => {
  it("continues the six source forms in order and stops at the P4 message boundary", () => {
    let draft = createEmptyBasicPlanDraft("complete-source", 12);
    const values = completeValues();
    for (let index = 0; index < BASIC_PLAN_SOURCE_STEPS.length; index += 1) {
      const step = BASIC_PLAN_SOURCE_STEPS[index];
      draft = prepareBasicPlanSourceSave(draft, step, values, "continue");
      expect(draft.stepStatus[step]).toBe("answered");
      expect(draft.currentStep).toBe(BASIC_PLAN_SOURCE_STEPS[index + 1] ?? "personal-message");
      expect(isBasicPlanDraft(draft)).toBe(true);
    }
    expect(draft.values.owner).toEqual(values.owner);
    expect(draft.values.medical).toEqual(values.medical);
    expect(draft.sourceRevision).toBe(12);
    expect(draft.stepStatus["personal-message"]).toBe("unanswered");
    expect(draft.messageDrafts).toEqual({ personal: null, legal: null });
  });

  it.each(BASIC_PLAN_SOURCE_STEPS)("invalid %s Continue cannot change input or establish completion", (step) => {
    const draft = populatedDraft();
    const values = createEmptyBasicPlanDraft("empty-values").values;
    const before = JSON.stringify(draft);
    let failure: unknown;
    try { prepareBasicPlanSourceSave(draft, step, values, "continue"); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(BasicPlanSourceValidationError);
    expect((failure as BasicPlanSourceValidationError).code).toBe("invalid-source-values");
    expect((failure as BasicPlanSourceValidationError).errors).toEqual(getBasicPlanSourceErrors(step, values));
    expect((failure as Error).message).not.toContain("Synthetic");
    expect(JSON.stringify(draft)).toBe(before);
  });

  it("prohibits skipping owner information", () => {
    const draft = populatedDraft();
    expect(() => prepareBasicPlanSourceSave(draft, "owner", draft.values, "skip")).toThrow("cannot be skipped");
    expect(draft.stepStatus.owner).toBe("unanswered");
  });

  it.each(BASIC_PLAN_SOURCE_STEPS.slice(1))("Skip on %s retains raw work and advances despite incomplete input", (step) => {
    const draft = populatedDraft();
    const values = createEmptyBasicPlanDraft("empty-values").values;
    values.owner.aNumber = "incomplete 12";
    values.medical.medications = " Exact unfinished medication instructions\n ";
    values.medical.doctor.phoneNumber = "partial +1";
    const next = prepareBasicPlanSourceSave(draft, step, values, "skip");
    expect(next.stepStatus[step]).toBe("skipped");
    expect(next.currentStep).toBe(BASIC_PLAN_SOURCE_STEPS[BASIC_PLAN_SOURCE_STEPS.indexOf(step) + 1] ?? "personal-message");
    if (step === "a-number") expect(next.values.owner.aNumber).toBe("incomplete 12");
    if (step === "medications") expect(next.values.medical.medications).toBe(values.medical.medications);
    if (step === "doctor") expect(next.values.medical.doctor.phoneNumber).toBe("partial +1");
    expect(next.messageDrafts).toEqual(draft.messageDrafts);
    expect(next.values.contacts).toEqual(draft.values.contacts);
    expect(next.values.legal).toEqual(draft.values.legal);
  });

  it("switches Yes to No without erasing retained source details or any reviewed prose", () => {
    let draft = populatedDraft();
    const original = JSON.parse(JSON.stringify(draft)) as BasicPlanDraft;
    const values = completeValues();
    values.owner.hasANumber = "no";
    values.medical.takesMedications = "no";
    values.medical.hasDoctor = "no";
    for (const step of ["a-number", "medications", "doctor"] as const) {
      draft = prepareBasicPlanSourceSave(draft, step, values, "continue");
    }
    expect(draft.values.owner.aNumber).toBe(original.values.owner.aNumber);
    expect(draft.values.medical.medications).toBe(original.values.medical.medications);
    expect(draft.values.medical.doctor).toEqual(original.values.medical.doctor);
    expect(draft.messageDrafts).toEqual(original.messageDrafts);
    expect(draft.stepStatus["personal-message"]).toBe("answered");
    values.medical.hasDoctor = "yes";
    draft = prepareBasicPlanSourceSave(draft, "doctor", values, "continue");
    expect(draft.values.medical.doctor).toEqual(original.values.medical.doctor);
  });

  it.each(["back", "leave"] as const)("%s saves unfinished raw changes without answering an unanswered step", (intent) => {
    const draft = createEmptyBasicPlanDraft("unfinished");
    const values = completeValues();
    values.medical.medications = " unfinished\n  ";
    const next = prepareBasicPlanSourceSave(draft, "medications", values, intent);
    expect(next.values.medical.medications).toBe(values.medical.medications);
    expect(next.stepStatus.medications).toBe("unanswered");
    expect(next.currentStep).toBe(intent === "back" ? "documents" : "medications");
  });

  it.each(["back", "leave"] as const)("%s invalidates an edited answer but preserves unrelated statuses", (intent) => {
    const draft = populatedDraft();
    draft.stepStatus.doctor = "answered";
    draft.stepStatus.documents = "answered";
    draft.stepStatus.medications = "skipped";
    const values = completeValues();
    values.medical.doctor.phoneNumber = "unfinished";
    const next = prepareBasicPlanSourceSave(draft, "doctor", values, intent);
    expect(next.values.medical.doctor.phoneNumber).toBe("unfinished");
    expect(next.stepStatus.doctor).toBe("unanswered");
    expect(next.stepStatus).toEqual({ ...draft.stepStatus, doctor: "unanswered" });
    expect(next.currentStep).toBe(intent === "back" ? "medications" : "doctor");
  });

  it.each(["back", "leave"] as const)("%s preserves skipped intent until the user explicitly continues", (intent) => {
    const draft = populatedDraft();
    draft.stepStatus.doctor = "skipped";
    const values = completeValues();
    values.medical.doctor.phoneNumber = "unfinished";
    const next = prepareBasicPlanSourceSave(draft, "doctor", values, intent);
    expect(next.stepStatus.doctor).toBe("skipped");
    values.medical.doctor.phoneNumber = "2025550102";
    expect(prepareBasicPlanSourceSave(next, "doctor", values, "continue").stepStatus.doctor).toBe("answered");
  });

  it("retains a valid answered state on Back and allows owner Back without skipping or advancing", () => {
    const draft = populatedDraft();
    draft.stepStatus.owner = "answered";
    const values = completeValues();
    values.owner.firstName = "Different first";
    const next = prepareBasicPlanSourceSave(draft, "owner", values, "back");
    expect(next.currentStep).toBe("owner");
    expect(next.stepStatus.owner).toBe("answered");
    expect(next.values.owner.firstName).toBe("Different first");
  });

  it.each(BASIC_PLAN_SOURCE_STEPS)("only %s fields change, even when given a stale full-form snapshot", (step) => {
    const draft = createEmptyBasicPlanDraft("stale-form");
    draft.values.contacts = populatedDraft().values.contacts;
    const original = JSON.parse(JSON.stringify(draft)) as BasicPlanDraft;
    const values = completeValues();
    const next = prepareBasicPlanSourceSave(draft, step, values, "leave");
    const copy = JSON.parse(JSON.stringify(next)) as BasicPlanDraft;
    switch (step) {
      case "owner":
        expect(copy.values.owner.firstName).toBe(values.owner.firstName);
        copy.values.owner.firstName = original.values.owner.firstName;
        copy.values.owner.middleName = original.values.owner.middleName;
        copy.values.owner.lastName = original.values.owner.lastName;
        break;
      case "a-number":
        expect(copy.values.owner.aNumber).toBe(values.owner.aNumber);
        copy.values.owner.hasANumber = original.values.owner.hasANumber;
        copy.values.owner.aNumber = original.values.owner.aNumber;
        break;
      case "documents":
        expect(copy.values.owner.documents).toBe(values.owner.documents);
        copy.values.owner.documents = original.values.owner.documents;
        break;
      case "medications":
        expect(copy.values.medical.medications).toBe(values.medical.medications);
        copy.values.medical.takesMedications = original.values.medical.takesMedications;
        copy.values.medical.medications = original.values.medical.medications;
        break;
      case "doctor":
        expect(copy.values.medical.doctor).toEqual(values.medical.doctor);
        copy.values.medical.hasDoctor = original.values.medical.hasDoctor;
        copy.values.medical.doctor = original.values.medical.doctor;
        break;
      case "medical-needs":
        expect(copy.values.medical.otherNeeds).toBe(values.medical.otherNeeds);
        copy.values.medical.otherNeeds = original.values.medical.otherNeeds;
        break;
    }
    expect(copy.values).toEqual(original.values);
    expect(next.messageDrafts).toEqual(original.messageDrafts);
    expect(next.stepStatus).toEqual(original.stepStatus);
  });

  it("returns a detached snapshot, including inactive legal/contact/message records and additive metadata", () => {
    const draft = populatedDraft();
    const withMetadata = draft as BasicPlanDraft & { metadata: { nested: string[] } };
    withMetadata.metadata = { nested: ["keep"] };
    const values = completeValues();
    const before = JSON.stringify(draft);
    const next = prepareBasicPlanSourceSave(withMetadata, "doctor", values, "continue") as typeof withMetadata;
    values.medical.doctor.firstName = "Later form edit";
    next.values.owner.firstName = "Later output edit";
    next.values.medical.doctor.firstName = "Later output doctor";
    next.values.contacts[0].displayName = "Later output contact";
    next.values.legal.lawyer.firstName = "Later output lawyer";
    next.values.legal.sharedContact!.name = "Later output shared";
    next.values.legal.intake.emergencyContact!.name = "Later output emergency";
    next.messageDrafts.personal!.recipients[0].name = "Later output personal";
    next.messageDrafts.legal!.recipients[0].name = "Later output legal";
    next.metadata.nested.push("later");
    expect(JSON.stringify(draft)).toBe(before);
    expect(values.medical.doctor.firstName).toBe("Later form edit");
  });

  it("keeps large multilingual raw text and intentional empty custom prose intact", () => {
    const draft = populatedDraft();
    const values = completeValues();
    values.owner.documents = `  ${"문서\nالمستندات ".repeat(400)}  `;
    const next = prepareBasicPlanSourceSave(draft, "documents", values, "continue");
    expect(next.values.owner.documents).toBe(values.owner.documents);
    expect(next.messageDrafts.legal!.customText).toBe("");
    expect(next.messageDrafts.personal!.customText).toBe(draft.messageDrafts.personal!.customText);
    expect(next.sessionId).toBe(draft.sessionId);
    expect(next.sourceRevision).toBe(draft.sourceRevision);
  });

  it("rejects malformed runtime step/action values without mutating a valid draft", () => {
    const draft = populatedDraft();
    const before = JSON.stringify(draft);
    expect(() => prepareBasicPlanSourceSave(draft, "foreign" as BasicPlanSourceStep, draft.values, "leave")).toThrow("Unknown Basic Plan source step");
    expect(() => prepareBasicPlanSourceSave(draft, "owner", draft.values, "publish" as "leave")).toThrow("Unknown Basic Plan save action");
    expect(JSON.stringify(draft)).toBe(before);
  });
});

describe("Basic Plan source resume validation", () => {
  function messageReadySourceDraft(): BasicPlanDraft {
    const draft = populatedDraft();
    for (const step of BASIC_PLAN_SOURCE_STEPS) draft.stepStatus[step] = "answered";
    draft.currentStep = "personal-message";
    return draft;
  }

  it.each(BASIC_PLAN_SOURCE_STEPS)("cannot bypass business-invalid %s through a stored answered status", (invalidStep) => {
    const draft = messageReadySourceDraft();
    switch (invalidStep) {
      case "owner": draft.values.owner.firstName = ""; break;
      case "a-number": draft.values.owner.aNumber = ""; break;
      case "documents": draft.values.owner.documents = ""; break;
      case "medications": draft.values.medical.medications = ""; break;
      case "doctor": draft.values.medical.doctor.phoneNumber = ""; break;
      case "medical-needs": draft.values.medical.otherNeeds = ""; break;
    }
    const before = JSON.stringify(draft);
    expect(isBasicPlanDraft(draft)).toBe(true);
    expect(getBasicPlanSourceResumeStep(draft)).toBe(invalidStep);
    expect(getBasicPlanSourceResumeStep(draft, "personal-message")).toBe(invalidStep);
    expect(getBasicPlanSourceResumeStep(draft, "heads-up")).toBe(invalidStep);
    expect(JSON.stringify(draft)).toBe(before);
  });

  it("requires owner even when a persisted legacy status claims it was skipped", () => {
    const draft = messageReadySourceDraft();
    draft.stepStatus.owner = "skipped";
    expect(getBasicPlanSourceResumeStep(draft, "personal-message")).toBe("owner");
  });

  it("resumes the message after valid source answers or explicit optional skips", () => {
    const draft = messageReadySourceDraft();
    expect(getBasicPlanSourceResumeStep(draft)).toBe("personal-message");
    for (const step of BASIC_PLAN_SOURCE_STEPS.slice(1)) draft.stepStatus[step] = "skipped";
    draft.values.owner.aNumber = "unfinished";
    draft.values.owner.documents = "";
    draft.values.medical.medications = "";
    draft.values.medical.doctor.phoneNumber = "unfinished";
    draft.values.medical.otherNeeds = "";
    expect(getBasicPlanSourceResumeStep(draft, "personal-message")).toBe("personal-message");
  });

  it("honors an explicit earlier source request before a later invalid answer", () => {
    const draft = messageReadySourceDraft();
    draft.values.medical.doctor.phoneNumber = "unfinished";
    expect(getBasicPlanSourceResumeStep(draft, "a-number")).toBe("a-number");
    expect(getBasicPlanSourceResumeStep(draft, "doctor")).toBe("doctor");
  });

  it("returns the first broken prerequisite before an ordinary unanswered target", () => {
    const draft = messageReadySourceDraft();
    draft.values.owner.aNumber = "unfinished";
    draft.stepStatus.documents = "unanswered";
    draft.values.medical.doctor.phoneNumber = "unfinished";
    expect(getBasicPlanSourceResumeStep(draft, "personal-message")).toBe("a-number");
    draft.values.owner.aNumber = "234567890";
    expect(getBasicPlanSourceResumeStep(draft, "personal-message")).toBe("documents");
  });

  it("does not validate inactive No fields while repairing resume", () => {
    const draft = messageReadySourceDraft();
    draft.values.owner.hasANumber = "no";
    draft.values.owner.aNumber = "unfinished retained";
    draft.values.medical.takesMedications = "no";
    draft.values.medical.medications = "";
    draft.values.medical.hasDoctor = "no";
    draft.values.medical.doctor = { firstName: "", lastName: "", phoneNumber: "unfinished retained" };
    expect(getBasicPlanSourceResumeStep(draft)).toBe("personal-message");
  });
});
