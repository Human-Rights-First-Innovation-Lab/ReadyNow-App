import * as SecureStore from "expo-secure-store";
import { loadOwnedBasicPlanDraft } from "../owned-basic-plan-store";
import { getCurrentBasicPlanAccess } from "../basic-plan-access";
import { BasicPlanSessionError, beginBasicPlanAccessTransition, invalidateBasicPlanAccess } from "../basic-plan-access-fence";
import { resolveStoredPlanEntry } from "../plan-entry-store";
import { createEmptyBasicPlanRecord, createEmptyBasicPlanDraft } from "../basic-plan-draft";
import { peekBasicPlanRecord } from "../recoverable-plan-record";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock("../../../app/utils/auth-service", () => ({ STORAGE_KEYS: { ONBOARDING_COMPLETED: "hasCompletedOnboarding", INTENDED_TAB: "intended_tab" } }));
jest.mock("../owned-basic-plan-store", () => ({ loadOwnedBasicPlanDraft: jest.fn() }));
jest.mock("../basic-plan-access", () => ({ getCurrentBasicPlanAccess: jest.fn() }));
jest.mock("../recoverable-plan-record", () => ({ peekBasicPlanRecord: jest.fn() }));

const access = { accountId: "auth0|account-a", assertCurrent: jest.fn() };
let values: Map<string, string>;

beforeEach(() => {
  jest.clearAllMocks();
  values = new Map([["hasCompletedOnboarding", "true"]]);
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => values.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(access);
  jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "empty" });
  jest.mocked(peekBasicPlanRecord).mockResolvedValue({ status: "empty" });
  access.assertCurrent.mockImplementation(() => {});
});

describe("stored Plan entry", () => {
  it("does not read any plan, profile or flags when unauthenticated", async () => {
    await expect(resolveStoredPlanEntry({ authenticated: false })).resolves.toBe("/screens/welcome/welcome");
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("retains reauthentication to the Plan tab without depending on profile/flags/credential refresh", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error("unreadable"));
    jest.mocked(getCurrentBasicPlanAccess).mockRejectedValue(new Error("credentials unavailable"));
    await expect(resolveStoredPlanEntry({ authenticated: true, returnToPlan: true })).resolves.toBe("main");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("intended_tab", "plan");
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  it("routes an explicit Basic Plan auth return to the protected route without treating its parameter as ownership", async () => {
    await expect(resolveStoredPlanEntry({ authenticated: true, returnToBasicPlan: true })).resolves.toBe("/screens/emergency-plan/basic");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it.each(["true", "false", undefined])("retains completed legacy access with onboarding %s", async onboarding => {
    if (onboarding) values.set("hasCompletedOnboarding", onboarding);
    else values.delete("hasCompletedOnboarding");
    values.set("emergency_plan_completed", "true");
    jest.mocked(getCurrentBasicPlanAccess).mockRejectedValue(new Error("credentials unavailable"));
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("main");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not read preparation storage for an already completed legacy plan", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (key === "emergency_plan_completed") return "true";
      throw new Error("unreadable preparation flag");
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("main");
    expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(1);
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  const pendingCompletionRecord = () => ({
    schemaVersion: 1 as const, revision: 2, ownerAccountId: access.accountId,
    draft: { ...createEmptyBasicPlanDraft("new-completion"), currentStep: "heads-up" as const },
    completion: {
      version: 1 as const, sessionId: "new-completion", partitionPhone: "+12025550100",
      state: "pending-projection" as const, acknowledged: false, legacyAlreadyCompleted: false,
      messages: [], permissionReview: { sessionId: "new-completion", messages: [] },
    },
  });

  it("returns a newly projected unfinished completion to the protected retry view without refreshing credentials", async () => {
    values.set("emergency_plan_completed", "true");
    values.set("user_info", JSON.stringify({ userId: access.accountId, isAuthenticated: true }));
    jest.mocked(peekBasicPlanRecord).mockResolvedValue({ status: "ready", value: pendingCompletionRecord() });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/emergency-plan/basic");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it.each(["old-completed", "unknown-history", "complete", "invalidated", "foreign-profile", "unauthenticated-profile", "missing-profile", "malformed-profile", "foreign-session", "absent-owner", "unreadable", "malformed-record"])("preserves legacy main access for optional recovery %s", async scenario => {
    values.set("emergency_plan_completed", "true");
    values.set("user_info", JSON.stringify({ userId: access.accountId, isAuthenticated: true }));
    const record = pendingCompletionRecord();
    const completion = record.completion as Record<string, unknown>;
    if (scenario === "old-completed") completion.legacyAlreadyCompleted = true;
    if (scenario === "unknown-history") delete completion.legacyAlreadyCompleted;
    if (scenario === "complete") completion.state = "complete";
    if (scenario === "invalidated") completion.state = "invalidated";
    if (scenario === "foreign-profile") values.set("user_info", JSON.stringify({ userId: "auth0|other", isAuthenticated: true }));
    if (scenario === "unauthenticated-profile") values.set("user_info", JSON.stringify({ userId: access.accountId, isAuthenticated: false }));
    if (scenario === "missing-profile") values.delete("user_info");
    if (scenario === "malformed-profile") values.set("user_info", "not-json");
    if (scenario === "foreign-session") completion.sessionId = "other-session";
    if (scenario === "absent-owner") delete (record as { ownerAccountId?: string }).ownerAccountId;
    jest.mocked(peekBasicPlanRecord).mockResolvedValue(scenario === "unreadable" ? { status: "unreadable", reason: "decryption-failed" }
      : { status: "ready", value: scenario === "malformed-record" ? { unsafe: true } : record });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("main");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("bounds unavailable optional completion recovery so it cannot hold legacy delivery indefinitely", async () => {
    jest.useFakeTimers();
    try {
      values.set("emergency_plan_completed", "true");
      jest.mocked(peekBasicPlanRecord).mockReturnValue(new Promise(() => {}));
      const entry = resolveStoredPlanEntry({ authenticated: true });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(entry).resolves.toBe("main");
      expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it("rejects optional completion recovery across logout instead of showing another session's hint", async () => {
    values.set("emergency_plan_completed", "true");
    jest.mocked(peekBasicPlanRecord).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return { status: "empty" };
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it.each([null, "false", "unexpected"])("routes incomplete preparation status %s to the introduction without claiming a draft", async onboarding => {
    if (onboarding === null) values.delete("hasCompletedOnboarding");
    else values.set("hasCompletedOnboarding", onboarding);
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/emergency-plan");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("keeps legacy sessions without a stable account ID on the existing import/create path", async () => {
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(null);
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/welcome/plan-import-option");
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("resumes only an owned durable draft", async () => {
    const record = { ...createEmptyBasicPlanRecord(), draft: createEmptyBasicPlanDraft("session-a") };
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "ready", record });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/emergency-plan/basic");
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledWith(access);
    expect(access.assertCurrent).toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("treats a revisioned discarded draft as absent", async () => {
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "ready", record: createEmptyBasicPlanRecord() });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/welcome/plan-import-option");
  });

  it.each([
    { status: "blocked", reason: "different-account" },
    { status: "blocked", reason: "unowned" },
    { status: "unreadable", reason: "storage" },
  ] as const)("protects draft recovery for %j", async result => {
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue(result);
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/emergency-plan/basic");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not turn a flag read failure into a new user or modify the record", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error("storage unavailable"));
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toThrow("storage unavailable");
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it.each([
    { authenticated: false },
    { authenticated: true, returnToPlan: true },
    { authenticated: true, returnToBasicPlan: true },
    { authenticated: true },
  ])("rejects admission while an authentication transition is pending: %j", async options => {
    const end = beginBasicPlanAccessTransition();
    try {
      await expect(resolveStoredPlanEntry(options)).rejects.toBeInstanceOf(BasicPlanSessionError);
      expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    } finally { end(); }
  });

  it("rejects a completed-plan snapshot read across a logout/account switch", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return "true";
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("rejects a preparation snapshot read across an authentication transition", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => {
      if (key === "emergency_plan_completed") return null;
      const end = beginBasicPlanAccessTransition();
      end();
      return "true";
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  it("rejects a Plan-tab return if the session changes during its navigation preference write", async () => {
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
    });
    await expect(resolveStoredPlanEntry({ authenticated: true, returnToPlan: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  it("does not confuse ordinary private-view invalidation with an authentication transition", async () => {
    jest.mocked(getCurrentBasicPlanAccess).mockImplementation(async () => {
      invalidateBasicPlanAccess();
      return null;
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).resolves.toBe("/screens/welcome/plan-import-option");
  });

  it("rejects an owned access lookup that crosses an authentication transition", async () => {
    jest.mocked(getCurrentBasicPlanAccess).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return access;
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("rejects an owned record read that crosses an authentication transition", async () => {
    jest.mocked(loadOwnedBasicPlanDraft).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return { status: "empty" };
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toBeInstanceOf(BasicPlanSessionError);
  });

  it.each([false, true])("accepts an auth transition completed before the caller begins (Plan return %s)", async returnToPlan => {
    const end = beginBasicPlanAccessTransition();
    end();
    values.set("emergency_plan_completed", "true");
    jest.mocked(getCurrentBasicPlanAccess).mockRejectedValue(new Error("fresh credentials unavailable"));
    await expect(resolveStoredPlanEntry({ authenticated: true, returnToPlan })).resolves.toBe("main");
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  it("rejects an invalidated owned read before navigation", async () => {
    jest.mocked(loadOwnedBasicPlanDraft).mockImplementation(async () => {
      access.assertCurrent.mockImplementation(() => { throw new Error("session changed"); });
      return { status: "empty" };
    });
    await expect(resolveStoredPlanEntry({ authenticated: true })).rejects.toThrow("session changed");
  });
});
