import * as SecureStore from "expo-secure-store";

import {
  beginBasicPlanDraft,
  BasicPlanDraftConflictError,
  BasicPlanDraftReadError,
  discardBasicPlanDraft,
  loadBasicPlanDraft,
  saveBasicPlanDraft,
} from "../basic-plan-draft-store";
import { createEmptyBasicPlanRecord, getBasicPlanMessageText } from "../basic-plan-draft";
import { writeBasicPlanRecord } from "../recoverable-plan-record";
import { clearAdditionalLegalHelp, loadEmergencyPlanData, saveEmergencyPlanData } from "../../../app/utils/storage-utils";
import type { BasicPlanRecord } from "../../../types/basic-plan";

// Real repository, record transactions and authenticated encryption; only
// native storage/randomness boundaries are replaced with controlled adapters.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) =>
    new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

describe("Basic Plan draft repository", () => {
  const store = new Map<string, string>();
  const writeNative = async (key: string, value: string) => { store.set(key, value); };

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  });

  const readyRecord = async (): Promise<BasicPlanRecord> => {
    const result = await loadBasicPlanDraft();
    if (result.status !== "ready") throw new Error("Expected a readable draft record.");
    return result.record;
  };

  it("loads an empty store without writing or manufacturing plan answers", async () => {
    await expect(loadBasicPlanDraft()).resolves.toEqual({ status: "empty" });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("starts an explicit empty session and resumes it without replacing work", async () => {
    const first = await beginBasicPlanDraft("session-one");
    expect(first.revision).toBe(1);
    expect(first.draft?.values.owner.firstName).toBe("");
    expect(first.draft?.values.legal.supportDecision).toBe("unanswered");
    expect(first.draft?.stepStatus.owner).toBe("unanswered");
    jest.mocked(SecureStore.setItemAsync).mockClear();
    await expect(beginBasicPlanDraft("another-session")).resolves.toEqual(first);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("persists step values and exact custom prose without promoting it to a saved message", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    const draft = initial.draft!;
    draft.currentStep = "personal-message";
    draft.values.owner.firstName = "Synthetic";
    draft.values.owner.documents = "Original instructions\n柜子";
    draft.stepStatus.documents = "skipped";
    draft.messageDrafts.personal = {
      generatedText: "Generated draft", customText: " Keep my exact wording.\nأحتاج مساعدة ",
      recipients: [{ contactId: "c1", name: "Synthetic contact", phoneNumber: "2025550101", relationship: "Friend" }],
    };
    const saved = await saveBasicPlanDraft(draft, initial.revision);
    expect(saved.revision).toBe(2);
    expect((await readyRecord()).draft).toEqual(draft);
    expect(getBasicPlanMessageText(saved.draft!.messageDrafts.personal!)).toBe(draft.messageDrafts.personal.customText);
    expect(store.has("emergency_plan_data")).toBe(false);
    expect(store.has("emergency_plan_completed")).toBe(false);
    expect(store.has("additionalLegalHelp")).toBe(false);
    expect([...store.values()].join("")).not.toContain("Synthetic contact");
    expect([...store.values()].join("")).not.toContain("Original instructions");
  });

  it("captures a submitted draft before later keystrokes mutate the caller's object", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    const draft = initial.draft!;
    draft.values.owner.firstName = "First edit";
    const save = saveBasicPlanDraft(draft, initial.revision);
    draft.values.owner.firstName = "Later edit";
    await save;
    expect((await readyRecord()).draft?.values.owner.firstName).toBe("First edit");
  });

  it("returns detached records so callers cannot mutate persisted or queued state", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    initial.draft!.values.owner.firstName = "Not saved";
    expect((await readyRecord()).draft?.values.owner.firstName).toBe("");
  });

  it("rejects a stale concurrent save rather than silently losing a newer edit", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    const left = JSON.parse(JSON.stringify(initial.draft!));
    const right = JSON.parse(JSON.stringify(initial.draft!));
    left.values.owner.firstName = "Left";
    right.values.owner.firstName = "Right";
    const results = await Promise.allSettled([
      saveBasicPlanDraft(left, initial.revision), saveBasicPlanDraft(right, initial.revision),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    if (results[1].status === "rejected") expect(results[1].reason).toBeInstanceOf(BasicPlanDraftConflictError);
    expect((await readyRecord()).draft?.values.owner.firstName).toBe("Left");
    expect((await readyRecord()).revision).toBe(2);
  });

  it("rejects a different editing session or source revision", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    await expect(saveBasicPlanDraft({ ...initial.draft!, sessionId: "wrong-session" }, initial.revision))
      .rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    await expect(saveBasicPlanDraft({ ...initial.draft!, sourceRevision: 1 }, initial.revision))
      .rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect((await readyRecord()).revision).toBe(1);
  });

  it("discards with a tombstone and prevents stale autosaves from resurrecting the session", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    const discarded = await discardBasicPlanDraft("session-one", initial.revision);
    expect(discarded).toEqual({ schemaVersion: 1, revision: 2, draft: null });
    await expect(saveBasicPlanDraft(initial.draft!, initial.revision))
      .rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    const restarted = await beginBasicPlanDraft("new-session");
    expect(restarted.revision).toBe(3);
    expect(restarted.draft?.sourceRevision).toBe(2);
    await expect(saveBasicPlanDraft(initial.draft!, restarted.revision))
      .rejects.toBeInstanceOf(BasicPlanDraftConflictError);
  });

  it("does not initialize the store from an autosave without an explicit session", async () => {
    const initial = await beginBasicPlanDraft("old-session");
    store.clear(); // Equivalent to a completed storage wipe before a late autosave.
    await expect(saveBasicPlanDraft(initial.draft!, initial.revision))
      .rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    await expect(loadBasicPlanDraft()).resolves.toEqual({ status: "empty" });
  });

  it.each([NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])("rejects an invalid expected revision %s before any write", async revision => {
    const initial = await beginBasicPlanDraft("session-one");
    jest.mocked(SecureStore.setItemAsync).mockClear();
    await expect(saveBasicPlanDraft(initial.draft!, revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("preserves unknown additive object metadata through a known-schema edit", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    await writeBasicPlanRecord({
      ...initial, futureRoot: { untouched: true }, draft: {
        ...initial.draft, futureDraft: "retain", values: {
          ...initial.draft!.values,
          owner: { ...initial.draft!.values.owner, futureOwner: { retain: "原样" } },
        },
      },
    });
    initial.draft!.values.owner.firstName = "Edited";
    const result = await saveBasicPlanDraft(initial.draft!, initial.revision);
    expect(result).toMatchObject({ futureRoot: { untouched: true }, draft: {
      futureDraft: "retain", values: { owner: { firstName: "Edited", futureOwner: { retain: "原样" } } },
    } });
  });

  it("preserves metadata on retained contact identities while respecting deliberate removals", async () => {
    const initial = await beginBasicPlanDraft("session-one");
    const contact = { id: "c1", displayName: "Original Display Name", firstName: "", lastName: "", phoneNumber: "2025550101", relationship: "Friend" };
    const recipient = { contactId: "c1", name: "Original Display Name", phoneNumber: "2025550101", relationship: "Friend" };
    initial.draft!.values.contacts = [contact];
    initial.draft!.messageDrafts.personal = { generatedText: "Draft", customText: null, recipients: [recipient] };
    await writeBasicPlanRecord({ ...initial, draft: {
      ...initial.draft, values: { ...initial.draft!.values, contacts: [
        { ...contact, futureContact: { keep: true } },
        { ...contact, id: "removed-contact", futureContact: "remove with identity" },
      ] },
      messageDrafts: { ...initial.draft!.messageDrafts, personal: {
        ...initial.draft!.messageDrafts.personal, recipients: [{ ...recipient, futureRecipient: "retain" }],
      } },
    } });
    const result = await saveBasicPlanDraft(initial.draft!, initial.revision);
    expect(result.draft?.values.contacts).toEqual([{ ...contact, futureContact: { keep: true } }]);
    expect(result.draft?.messageDrafts.personal?.recipients).toEqual([{ ...recipient, futureRecipient: "retain" }]);
  });

  it("clears both legacy legal-intake copies even when the saved copy fails deletion", async () => {
    store.set("additionalLegalHelp", "saved intake");
    store.set("additionalLegalHelp_draft", "draft intake");
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => {
      if (key === "additionalLegalHelp") throw new Error("Synthetic deletion failure");
      store.delete(key);
    });
    try {
      await expect(clearAdditionalLegalHelp()).resolves.toBe(false);
      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("additionalLegalHelp_draft");
      expect(store.has("additionalLegalHelp_draft")).toBe(false);
    } finally {
      errorLog.mockRestore();
    }
  });

  it.each([
    { value: { schemaVersion: 2, revision: 1, draft: null }, reason: "unsupported-schema" },
    { value: { schemaVersion: 1, revision: 1, draft: {} }, reason: "invalid-record" },
  ])("leaves $reason records intact instead of treating them as empty", async ({ value, reason }) => {
    await writeBasicPlanRecord(value);
    const snapshot = new Map(store);
    await expect(loadBasicPlanDraft()).resolves.toEqual({ status: "unreadable", reason });
    await expect(beginBasicPlanDraft("replacement")).rejects.toBeInstanceOf(BasicPlanDraftReadError);
    expect(store).toEqual(snapshot);
  });

  it("does not overflow revisions", async () => {
    await writeBasicPlanRecord({ ...createEmptyBasicPlanRecord(), revision: Number.MAX_SAFE_INTEGER });
    await expect(beginBasicPlanDraft("session-one")).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    expect((await readyRecord()).revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("keeps existing saved message bodies, recipients and flags byte-for-byte through draft work", async () => {
    const existing = [
      { id: "personal-1", topic: "Personal Emergency", message: "Keep this custom text.\n도와주세요", contacts: [{ id: "c1", name: "Original Display Name", phoneNumber: "+12025550101" }] },
      { id: "personal-2", topic: "Personal Emergency", message: "Second Personal message", contacts: [{ id: "c2", name: "أمل", phoneNumber: "2025550102" }] },
      { id: "other-1", topic: "Other", message: "Untouched other topic", contacts: [] },
    ];
    store.set("user_phone_number", "+12025550100");
    store.set("emergency_plan_completed", "true");
    store.set("additionalLegalHelp", JSON.stringify({ firstName: "Existing intake" }));
    await saveEmergencyPlanData(existing);
    const savedKeys = new Map(store);
    const started = await beginBasicPlanDraft("new-flow");
    started.draft!.values.owner.firstName = "Different draft name";
    started.draft!.messageDrafts.personal = { generatedText: "Unsaved", customText: "Never send this", recipients: [] };
    const savedDraft = await saveBasicPlanDraft(started.draft!, started.revision);
    await discardBasicPlanDraft("new-flow", savedDraft.revision);
    for (const [key, value] of savedKeys) expect(store.get(key)).toBe(value);
    await expect(loadEmergencyPlanData()).resolves.toEqual({ messages: existing });
    expect(store.get("emergency_plan_completed")).toBe("true");
  });
});
