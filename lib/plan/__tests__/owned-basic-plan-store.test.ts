import * as SecureStore from "expo-secure-store";
import {
  BasicPlanAccessError, BasicPlanOwnershipError,
  beginOwnedBasicPlanDraft, discardOwnedBasicPlanDraft, loadOwnedBasicPlanDraft, saveOwnedBasicPlanDraft,
} from "../owned-basic-plan-store";
import { BasicPlanDraftConflictError, BasicPlanDraftReadError } from "../basic-plan-draft-store";
import { createEmptyBasicPlanDraft, createEmptyBasicPlanRecord, isBasicPlanRecord } from "../basic-plan-draft";
import { writeBasicPlanRecord } from "../recoverable-plan-record";
import {
  BASIC_PLAN_RECORD_POINTER_KEY, runBasicPlanRecordTransaction, withBasicPlanRecordReset,
} from "../basic-plan-record-storage";
import type { BasicPlanAccess } from "../owned-basic-plan-store";

// Real AEAD encryption and serialized repositories; replace only native IO/randomness.
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("../../../app/utils/secureRandom", () => ({
  generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
}));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};

describe("Authenticated Basic Plan drafts", () => {
  const store = new Map<string, string>();
  const readNative = async (key: string) => store.get(key) ?? null;
  const writeNative = async (key: string, value: string) => { store.set(key, value); };
  const access = (accountId = "auth0|account-a"): BasicPlanAccess => ({ accountId, assertCurrent: () => undefined });

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(readNative);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
  });

  it("reads empty storage without acquiring an owner or writing", async () => {
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "empty" });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("binds an explicit new session to the stable subject and resumes only that account", async () => {
    const original = await beginOwnedBasicPlanDraft(access(), "session-a");
    expect(original).toMatchObject({ schemaVersion: 1, revision: 1, ownerAccountId: "auth0|account-a" });
    expect(original.draft?.values.owner.firstName).toBe("");
    const snapshot = new Map(store);
    await expect(beginOwnedBasicPlanDraft(access(), "unused-session")).resolves.toEqual(original);
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "ready", record: original });
    expect(store).toEqual(snapshot);
    expect([...store.values()].join("")).not.toContain("auth0|account-a");
    expect(store.has("emergency_plan_data")).toBe(false);
  });

  it("never returns foreign contents or writes for another account", async () => {
    const original = await beginOwnedBasicPlanDraft(access(), "session-a");
    original.draft!.values.owner.firstName = "Sensitive account A";
    const saved = await saveOwnedBasicPlanDraft(access(), original.draft!, original.revision);
    const snapshot = new Map(store);
    jest.mocked(SecureStore.setItemAsync).mockClear();
    await expect(loadOwnedBasicPlanDraft(access("auth0|account-b"))).resolves.toEqual({ status: "blocked", reason: "different-account" });
    await expect(beginOwnedBasicPlanDraft(access("auth0|account-b"), "session-b")).rejects.toEqual(new BasicPlanOwnershipError("different-account"));
    await expect(saveOwnedBasicPlanDraft(access("auth0|account-b"), saved.draft!, saved.revision)).rejects.toBeInstanceOf(BasicPlanOwnershipError);
    await expect(discardOwnedBasicPlanDraft(access("auth0|account-b"), "session-a", saved.revision)).rejects.toBeInstanceOf(BasicPlanOwnershipError);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(store).toEqual(snapshot);
  });

  it.each([false, true])("does not claim an existing unowned record (with draft: %s)", async hasDraft => {
    await writeBasicPlanRecord({ ...createEmptyBasicPlanRecord(), draft: hasDraft ? createEmptyBasicPlanDraft("legacy-unbound") : null });
    const snapshot = new Map(store);
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "blocked", reason: "unowned" });
    await expect(beginOwnedBasicPlanDraft(access(), "new-session")).rejects.toEqual(new BasicPlanOwnershipError("unowned"));
    expect(store).toEqual(snapshot);
  });

  it("checks ownership inside concurrent serialized begin operations", async () => {
    const outcomes = await Promise.allSettled([
      beginOwnedBasicPlanDraft(access(), "session-a"),
      beginOwnedBasicPlanDraft(access("auth0|account-b"), "session-b"),
    ]);
    expect(outcomes[0].status).toBe("fulfilled");
    expect(outcomes[1]).toMatchObject({ status: "rejected", reason: new BasicPlanOwnershipError("different-account") });
    await expect(loadOwnedBasicPlanDraft(access("auth0|account-b"))).resolves.toEqual({ status: "blocked", reason: "different-account" });
  });

  it("keeps ownership on a tombstone and prevents stale saves or account reassignment", async () => {
    const initial = await beginOwnedBasicPlanDraft(access(), "session-a");
    const discarded = await discardOwnedBasicPlanDraft(access(), "session-a", initial.revision);
    expect(discarded).toEqual({ schemaVersion: 1, revision: 2, ownerAccountId: "auth0|account-a", draft: null });
    await expect(beginOwnedBasicPlanDraft(access("auth0|account-b"), "session-b")).rejects.toBeInstanceOf(BasicPlanOwnershipError);
    await expect(saveOwnedBasicPlanDraft(access(), initial.draft!, discarded.revision)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    const restarted = await beginOwnedBasicPlanDraft(access(), "new-session");
    expect(restarted).toMatchObject({ ownerAccountId: "auth0|account-a", revision: 3, draft: { sessionId: "new-session", sourceRevision: 2 } });
  });

  it("captures submitted edits and preserves additive metadata", async () => {
    const initial = await beginOwnedBasicPlanDraft(access(), "session-a");
    await writeBasicPlanRecord({ ...initial, futureRoot: { retain: true }, draft: {
      ...initial.draft, values: { ...initial.draft!.values, owner: { ...initial.draft!.values.owner, futureOwner: "retain" } },
    } });
    initial.draft!.values.owner.firstName = "First edit";
    const saving = saveOwnedBasicPlanDraft(access(), initial.draft!, initial.revision);
    initial.draft!.values.owner.firstName = "Later keystroke";
    const saved = await saving;
    expect(saved).toMatchObject({ ownerAccountId: "auth0|account-a", futureRoot: { retain: true }, draft: {
      values: { owner: { firstName: "First edit", futureOwner: "retain" } },
    } });
    saved.draft!.values.owner.firstName = "Unsaved caller mutation";
    const loaded = await loadOwnedBasicPlanDraft(access());
    expect(loaded).toMatchObject({ status: "ready", record: { draft: { values: { owner: { firstName: "First edit" } } } } });
  });

  it("rejects stale concurrent edits and cannot initialize storage from autosave", async () => {
    await expect(saveOwnedBasicPlanDraft(access(), createEmptyBasicPlanDraft("absent"), 0)).rejects.toBeInstanceOf(BasicPlanDraftConflictError);
    const initial = await beginOwnedBasicPlanDraft(access(), "session-a");
    const outcomes = await Promise.allSettled([
      saveOwnedBasicPlanDraft(access(), initial.draft!, initial.revision),
      saveOwnedBasicPlanDraft(access(), initial.draft!, initial.revision),
    ]);
    expect(outcomes[0].status).toBe("fulfilled");
    expect(outcomes[1]).toMatchObject({ status: "rejected", reason: new BasicPlanDraftConflictError() });
  });

  it.each([null, 12, "", "  ", false])("rejects malformed supplied ownership %s", async ownerAccountId => {
    const value = { ...createEmptyBasicPlanRecord(), ownerAccountId };
    expect(isBasicPlanRecord(value)).toBe(false);
    await writeBasicPlanRecord(value);
    const snapshot = new Map(store);
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "unreadable", reason: "invalid-record" });
    await expect(beginOwnedBasicPlanDraft(access(), "session-a")).rejects.toBeInstanceOf(BasicPlanDraftReadError);
    expect(store).toEqual(snapshot);
  });

  it("preserves unsupported schemas and reports native failures without contents", async () => {
    await writeBasicPlanRecord({ schemaVersion: 2, ownerAccountId: "auth0|account-a", revision: 1, draft: null });
    const snapshot = new Map(store);
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "unreadable", reason: "unsupported-schema" });
    await expect(beginOwnedBasicPlanDraft(access(), "replacement")).rejects.toBeInstanceOf(BasicPlanDraftReadError);
    expect(store).toEqual(snapshot);
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error("Native failure with secret content"));
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toEqual({ status: "unreadable", reason: "storage" });
  });

  it("rejects invalid access before native IO", async () => {
    await expect(loadOwnedBasicPlanDraft(access(" "))).rejects.toBeInstanceOf(BasicPlanAccessError);
    await expect(beginOwnedBasicPlanDraft({ accountId: "subject", assertCurrent: () => { throw new Error("signed out"); } }, "session-a"))
      .rejects.toBeInstanceOf(BasicPlanAccessError);
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("fences queued operations when the authenticated session changes", async () => {
    const entered = deferred();
    const release = deferred();
    let current = true;
    const blocked = runBasicPlanRecordTransaction(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const starting = beginOwnedBasicPlanDraft({ accountId: "auth0|account-a", assertCurrent: () => { if (!current) throw new Error(); } }, "queued");
    current = false;
    release.resolve();
    await blocked;
    await expect(starting).rejects.toBeInstanceOf(BasicPlanAccessError);
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not return an in-flight read after identity changes", async () => {
    await beginOwnedBasicPlanDraft(access(), "session-a");
    const entered = deferred();
    const release = deferred();
    let current = true;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (key === BASIC_PLAN_RECORD_POINTER_KEY) { entered.resolve(); await release.promise; }
      return readNative(key);
    });
    const loading = loadOwnedBasicPlanDraft({ accountId: "auth0|account-a", assertCurrent: () => { if (!current) throw new Error(); } });
    await entered.promise;
    current = false;
    release.resolve();
    await expect(loading).rejects.toBeInstanceOf(BasicPlanAccessError);
  });

  it("stops an in-flight staged save before committing after an auth change", async () => {
    const initial = await beginOwnedBasicPlanDraft(access(), "session-a");
    const pointerBefore = store.get(BASIC_PLAN_RECORD_POINTER_KEY);
    const entered = deferred();
    const release = deferred();
    let current = true;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      await writeNative(key, value);
      if (key.includes("_b_chunk_")) { entered.resolve(); await release.promise; }
    });
    initial.draft!.values.owner.firstName = "Must remain uncommitted";
    const saving = saveOwnedBasicPlanDraft({ accountId: "auth0|account-a", assertCurrent: () => { if (!current) throw new Error(); } }, initial.draft!, initial.revision);
    await entered.promise;
    current = false;
    release.resolve();
    await expect(saving).rejects.toBeInstanceOf(BasicPlanAccessError);
    expect(store.get(BASIC_PLAN_RECORD_POINTER_KEY)).toBe(pointerBefore);
    await expect(loadOwnedBasicPlanDraft(access())).resolves.toMatchObject({ status: "ready", record: { revision: 1, draft: { values: { owner: { firstName: "" } } } } });
    await expect(loadOwnedBasicPlanDraft(access("auth0|account-b"))).resolves.toEqual({ status: "blocked", reason: "different-account" });
  });

  it("shares full-reset fencing so pending saves cannot recreate a wiped record", async () => {
    const initial = await beginOwnedBasicPlanDraft(access(), "session-a");
    const entered = deferred();
    const release = deferred();
    const blocking = runBasicPlanRecordTransaction(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const saving = saveOwnedBasicPlanDraft(access(), initial.draft!, initial.revision);
    const wiping = withBasicPlanRecordReset(async failed => { expect(failed).toBe(false); });
    release.resolve();
    await blocking;
    await expect(saving).rejects.toBeInstanceOf(BasicPlanAccessError);
    await wiping;
    await expect(loadOwnedBasicPlanDraft(access("auth0|account-b"))).resolves.toEqual({ status: "empty" });
  });
});
