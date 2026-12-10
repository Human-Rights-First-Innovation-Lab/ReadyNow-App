import React from "react";
import { render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import Index from "../index";
import { beginBasicPlanAccessTransition } from "../../lib/plan/basic-plan-access-fence";
import { getCurrentBasicPlanAccess } from "../../lib/plan/basic-plan-access";
import { loadOwnedBasicPlanDraft } from "../../lib/plan/owned-basic-plan-store";
import { createEmptyBasicPlanDraft, createEmptyBasicPlanRecord } from "../../lib/plan/basic-plan-draft";

const mockReplace = jest.fn();
const mockCheckAuthStatus = jest.fn();
let values: Map<string, string>;

jest.mock("../../global.css", () => ({}));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace }) }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock("../utils/use-auth", () => ({ useAuth: () => ({ isLoading: false, isLoggedIn: false, checkAuthStatus: mockCheckAuthStatus }) }));
jest.mock("../utils/auth-service", () => ({ STORAGE_KEYS: { ONBOARDING_COMPLETED: "hasCompletedOnboarding", INTENDED_TAB: "intended_tab" } }));
jest.mock("../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../lib/plan/basic-plan-access", () => ({ getCurrentBasicPlanAccess: jest.fn() }));
jest.mock("../../lib/plan/owned-basic-plan-store", () => ({ loadOwnedBasicPlanDraft: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  values = new Map();
  mockCheckAuthStatus.mockResolvedValue(true);
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => values.get(key) ?? null);
  jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue({ accountId: "auth0|account-a", assertCurrent: jest.fn() });
  jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "empty" });
});

describe("cold start with the stored shared entry policy", () => {
  it("routes signed-out users to Welcome without inspecting stored plans", async () => {
    mockCheckAuthStatus.mockResolvedValue(false);
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/welcome/welcome"));
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each([null, "false", "unexpected"])("routes unfinished onboarding %s through How it Works before preparation", async flag => {
    if (flag) values.set("hasCompletedOnboarding", flag);
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan"));
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each([null, "false", "true"])("keeps completed legacy plans accessible with onboarding %s", async flag => {
    if (flag) values.set("hasCompletedOnboarding", flag);
    values.set("emergency_plan_completed", "true");
    jest.mocked(getCurrentBasicPlanAccess).mockRejectedValue(new Error("new-schema auth unavailable"));
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("main"));
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
  });

  it("uses the existing import/create choice after preparation when there is no draft", async () => {
    values.set("hasCompletedOnboarding", "true");
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/welcome/plan-import-option"));
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("resumes an owned draft through the protected Basic Plan route", async () => {
    values.set("hasCompletedOnboarding", "true");
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "ready", record: { ...createEmptyBasicPlanRecord(), draft: createEmptyBasicPlanDraft("session-a") } });
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic"));
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("sends an unreadable owned record to protected recovery instead of replacing it", async () => {
    values.set("hasCompletedOnboarding", "true");
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "unreadable", reason: "storage" });
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic"));
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not navigate a stale authenticated snapshot after a late logout/account switch", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return "true";
    });
    render(<Index />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps legacy sessions without subject IDs on the existing path", async () => {
    values.set("hasCompletedOnboarding", "true");
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(null);
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/welcome/plan-import-option"));
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });
});
