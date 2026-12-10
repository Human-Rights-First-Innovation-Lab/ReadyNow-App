import {
  createEmptyBasicPlanDraft,
  createEmptyBasicPlanRecord,
  getBasicPlanMessageText,
  isBasicPlanDraft,
  isBasicPlanRecord,
  updateBasicPlanStep,
} from "../basic-plan-draft";
import { BASIC_PLAN_STEPS, type BasicPlanRecord } from "../../../types/basic-plan";

const draftRecord = (): BasicPlanRecord => ({
  ...createEmptyBasicPlanRecord(),
  revision: 4,
  draft: createEmptyBasicPlanDraft("test-session", 3),
});

describe("Basic Plan draft domain", () => {
  it("creates independent, empty sessions without sample information or completion", () => {
    const first = createEmptyBasicPlanDraft("first-session", 2);
    const second = createEmptyBasicPlanDraft("second-session", 2);

    expect(createEmptyBasicPlanRecord()).toEqual({ schemaVersion: 1, revision: 0, draft: null });
    expect(first.currentStep).toBe("owner");
    expect(Object.keys(first.stepStatus)).toEqual([...BASIC_PLAN_STEPS]);
    expect(Object.values(first.stepStatus).every((status) => status === "unanswered")).toBe(true);
    expect(first.values.owner).toEqual({
      firstName: "", middleName: "", lastName: "", hasANumber: "unanswered", aNumber: "", documents: "",
    });
    expect(first.values.medical).toEqual({
      takesMedications: "unanswered", medications: "", hasDoctor: "unanswered",
      doctor: { firstName: "", lastName: "", phoneNumber: "" }, otherNeeds: "",
    });
    expect(first.values.contacts).toEqual([]);
    expect(first.values.legal.supportDecision).toBe("unanswered");
    expect(first.values.legal.intake.locationPermission).toBe("unanswered");
    expect(first.messageDrafts).toEqual({ personal: null, legal: null });
    expect(first).not.toHaveProperty("complete");
    expect(first).not.toHaveProperty("savedMessages");

    first.values.owner.firstName = "Synthetic";
    first.stepStatus.owner = "answered";
    expect(second.values.owner.firstName).toBe("");
    expect(second.stepStatus.owner).toBe("unanswered");
  });

  it.each([
    ["", 0], ["   ", 0], ["session", -1], ["session", 0.5],
    ["session", Number.NaN], ["session", Number.MAX_SAFE_INTEGER + 1],
  ])("refuses an invalid session identity or revision (%p, %p)", (sessionId, revision) => {
    expect(() => createEmptyBasicPlanDraft(sessionId as string, revision as number)).toThrow();
  });

  it("validates empty records and in-progress drafts without requiring new answers", () => {
    expect(isBasicPlanRecord(createEmptyBasicPlanRecord())).toBe(true);
    expect(isBasicPlanRecord(draftRecord())).toBe(true);
    expect(isBasicPlanDraft(createEmptyBasicPlanDraft("session"))).toBe(true);
  });

  it.each([null, [], {}, { schemaVersion: 1, revision: 0 }])("rejects malformed record %p", (value) => {
    expect(isBasicPlanRecord(value)).toBe(false);
  });

  it.each([0, 2, 5, "1", undefined])("rejects unknown or invalid business schema version %p", (schemaVersion) => {
    expect(isBasicPlanRecord({ ...draftRecord(), schemaVersion })).toBe(false);
  });

  it.each([-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, "4"])(
    "rejects invalid record revision %p", (revision) => {
      expect(isBasicPlanRecord({ ...draftRecord(), revision })).toBe(false);
    }
  );

  it("rejects a draft sourced from a future revision", () => {
    const record = draftRecord();
    record.draft!.sourceRevision = 5;
    expect(isBasicPlanRecord(record)).toBe(false);
  });

  it("rejects an unknown current step or missing/invalid known step status", () => {
    const record = draftRecord();
    expect(isBasicPlanRecord({
      ...record, draft: { ...record.draft, currentStep: "future-step" },
    })).toBe(false);
    expect(isBasicPlanRecord({
      ...record, draft: { ...record.draft, stepStatus: { owner: "answered" } },
    })).toBe(false);
    expect(isBasicPlanRecord({
      ...record, draft: { ...record.draft, stepStatus: { ...record.draft!.stepStatus, owner: "complete" } },
    })).toBe(false);
  });

  it.each([
    ["owner", null], ["medical", {}], ["contacts", {}], ["legal", {}],
  ])("rejects malformed known values in %s", (field, value) => {
    const record = draftRecord();
    expect(isBasicPlanRecord({
      ...record,
      draft: { ...record.draft, values: { ...record.draft!.values, [field as string]: value } },
    })).toBe(false);
  });

  it("rejects non-explicit legal decisions and invalid conditional answer values", () => {
    const record = draftRecord();
    record.draft!.values.legal.supportDecision = true as never;
    expect(isBasicPlanRecord(record)).toBe(false);
    record.draft!.values.legal.supportDecision = "unanswered";
    record.draft!.values.medical.hasDoctor = "maybe" as never;
    expect(isBasicPlanRecord(record)).toBe(false);
  });

  it("retains inactive details and exact custom prose while a step is skipped", () => {
    const draft = createEmptyBasicPlanDraft("session");
    draft.values.medical.takesMedications = "no";
    draft.values.medical.medications = "Prior draft details\nلا تحذف";
    draft.messageDrafts.personal = {
      generatedText: "Generated draft",
      customText: "  Keep my exact text.\n新しい行\n",
      recipients: [{ contactId: "contact-1", name: "Test contact", phoneNumber: "2025550101", relationship: "Friend" }],
    };

    const updated = updateBasicPlanStep(draft, "medications", "skipped");
    expect(updated).not.toBe(draft);
    expect(updated.stepStatus.medications).toBe("skipped");
    expect(draft.stepStatus.medications).toBe("unanswered");
    expect(updated.values.medical.medications).toBe("Prior draft details\nلا تحذف");
    expect(getBasicPlanMessageText(updated.messageDrafts.personal!)).toBe("  Keep my exact text.\n新しい行\n");
    expect(isBasicPlanDraft(updated)).toBe(true);
    expect(updated).not.toHaveProperty("ready");
    expect(updated).not.toHaveProperty("complete");
  });

  it("never substitutes generated text for an intentionally empty custom edit", () => {
    expect(getBasicPlanMessageText({ generatedText: "Generated", customText: "", recipients: [] })).toBe("");
    expect(getBasicPlanMessageText({ generatedText: "Generated", customText: null, recipients: [] })).toBe("Generated");
  });

  it("allows separate identities sharing a phone, but rejects duplicate contact identities", () => {
    const record = draftRecord();
    const contact = { id: "contact-1", displayName: "A single display name", firstName: "", lastName: "", phoneNumber: "2025550101", relationship: "" };
    record.draft!.values.contacts = [contact, { ...contact, id: "contact-2" }];
    expect(isBasicPlanRecord(record)).toBe(true);
    record.draft!.values.contacts[1].id = "contact-1";
    expect(isBasicPlanRecord(record)).toBe(false);
  });

  it("rejects malformed message or recipient snapshots", () => {
    const record = draftRecord();
    record.draft!.messageDrafts.personal = {
      generatedText: "", customText: null, recipients: [{ name: "No identity" } as never],
    };
    expect(isBasicPlanRecord(record)).toBe(false);
    record.draft!.messageDrafts.personal = { generatedText: "", customText: false as never, recipients: [] };
    expect(isBasicPlanRecord(record)).toBe(false);
  });

  it("allows and preserves additive metadata instead of normalizing the record", () => {
    const record = draftRecord();
    const additive = {
      ...record, migrationMetadata: { importedLanguage: "ar", unknownFlag: true },
      draft: {
        ...record.draft!, branchMetadata: { retained: "yes" },
        values: { ...record.draft!.values, owner: { ...record.draft!.values.owner, extension: "retained" } },
      },
    };
    const before = JSON.stringify(additive);
    expect(isBasicPlanRecord(additive)).toBe(true);
    expect(JSON.stringify(additive)).toBe(before);
    const moved = updateBasicPlanStep(additive.draft, "heads-up", "answered");
    expect(moved).toHaveProperty("branchMetadata.retained", "yes");
    expect(moved.values.owner).toHaveProperty("extension", "retained");
    expect(moved).not.toHaveProperty("complete");
  });
});
