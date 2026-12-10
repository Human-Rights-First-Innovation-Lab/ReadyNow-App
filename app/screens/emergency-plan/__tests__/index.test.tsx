import React from "react";
import { act, render } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import EmergencyPlanIntro from "../index";
import { AccountHowItWorks } from "../../../../components/account/AccountHowItWorks";
import { resolveStoredPlanEntry } from "../../../../lib/plan/plan-entry-store";
import { beginBasicPlanAccessTransition } from "../../../../lib/plan/basic-plan-access-fence";
import { getTranslation } from "../../../translations";
import type { AppLanguage } from "../../../utils/app-settings";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockRouter = { push: mockPush, replace: mockReplace };
const mockAuthCheck = jest.fn();
const mockShowError = jest.fn();
let mockLanguage: AppLanguage = "en";
let mockParams: { fromWipe?: string } = {};

jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams, Stack: { Screen: () => null } }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn() }));
jest.mock("../../../utils/use-auth", () => ({ useAuth: () => ({ checkAuthStatus: mockAuthCheck }) }));
jest.mock("../../../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: mockLanguage } }) }));
jest.mock("../../../context/ModalContext", () => ({ useModal: () => ({ showError: mockShowError }) }));
jest.mock("../../../../components/account/AccountHowItWorks", () => ({ AccountHowItWorks: jest.fn(() => null) }));
jest.mock("../../../../lib/plan/plan-entry-store", () => ({ resolveStoredPlanEntry: jest.fn() }));

const intro = () => jest.mocked(AccountHowItWorks).mock.calls.at(-1)![0];

describe("Shared introduction entry", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLanguage = "en";
    mockParams = {};
    mockAuthCheck.mockReset().mockResolvedValue(true);
    jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue(null);
    jest.mocked(resolveStoredPlanEntry).mockReset().mockResolvedValue("/screens/emergency-plan");
  });

  it("keeps preparation reachable for users who have not finished onboarding", async () => {
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onStart(); });
    expect(mockAuthCheck).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/screens/welcome/beforeyoustart1");
    expect(resolveStoredPlanEntry).toHaveBeenCalledWith({ authenticated: true });
  });

  it.each([
    "/screens/emergency-plan/basic", "/screens/welcome/plan-import-option", "main",
  ] as const)("uses the shared resolver for onboarded users: %s", async (destination) => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    jest.mocked(resolveStoredPlanEntry).mockResolvedValue(destination);
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onStart(); });
    expect(resolveStoredPlanEntry).toHaveBeenCalledWith({ authenticated: true });
    expect(mockReplace).toHaveBeenCalledWith(destination === "main" ? "/main" : destination);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("awaits authentication and rejects duplicate starts or competing menu actions", async () => {
    let resolveAuth!: (value: boolean) => void;
    mockAuthCheck.mockReturnValue(new Promise<boolean>((resolve) => { resolveAuth = resolve; }));
    render(<EmergencyPlanIntro />);
    let first: unknown;
    await act(async () => { first = intro().onStart(); intro().onStart(); intro().onMainMenu(); });
    expect(mockAuthCheck).toHaveBeenCalledTimes(1);
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => { resolveAuth(true); await first; });
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it.each(["onStart", "onMainMenu"] as const)("routes unauthenticated %s to safe Basic Plan authentication", async (action) => {
    mockAuthCheck.mockResolvedValue(false);
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro()[action](); });
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } });
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(resolveStoredPlanEntry).not.toHaveBeenCalled();
  });

  it.each(["en", "es", "kr", "fr", "ht", "zh", "ar", "dr", "ps"] as AppLanguage[])("shows localized entry read failures in %s and permits retry", async (language) => {
    mockLanguage = language;
    jest.mocked(resolveStoredPlanEntry).mockRejectedValueOnce(new Error("private native error"));
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onStart(); });
    expect(mockShowError).toHaveBeenCalledWith(getTranslation("review", language, "errorLoading"));
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => { await intro().onStart(); });
    expect(mockPush).toHaveBeenCalledWith("/screens/welcome/beforeyoustart1");
  });

  it("shows a resolver failure without falling through to a new plan", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    jest.mocked(resolveStoredPlanEntry).mockRejectedValue(new Error("private draft error"));
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onStart(); });
    expect(mockShowError).toHaveBeenCalledWith(getTranslation("review", "en", "errorLoading"));
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("honors shared legacy completion routing even when onboarding is absent", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => key === "emergency_plan_completed" ? "true" : null);
    jest.mocked(resolveStoredPlanEntry).mockResolvedValue("main");
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onStart(); });
    expect(resolveStoredPlanEntry).toHaveBeenCalledWith({ authenticated: true });
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/main");
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("does not route a completed result after logout changes the session during the menu read", async () => {
    let resolveCompletion!: (value: string | null) => void;
    jest.mocked(SecureStore.getItemAsync).mockReturnValue(new Promise((resolve) => { resolveCompletion = resolve; }));
    render(<EmergencyPlanIntro />);
    let completion: unknown;
    await act(async () => { completion = intro().onMainMenu(); });
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith("emergency_plan_completed");
    const endTransition = beginBasicPlanAccessTransition();
    endTransition();
    await act(async () => { resolveCompletion("true"); await completion; });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it("does not finish an auth check while an authentication transition is pending", async () => {
    let resolveAuth!: (value: boolean) => void;
    mockAuthCheck.mockReturnValue(new Promise((resolve) => { resolveAuth = resolve; }));
    render(<EmergencyPlanIntro />);
    let completion: unknown;
    await act(async () => { completion = intro().onStart(); });
    const endTransition = beginBasicPlanAccessTransition();
    try {
      await act(async () => { resolveAuth(true); await completion; });
      expect(resolveStoredPlanEntry).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    } finally { endTransition(); }
  });

  it.each([null, "false", "unexpected"])("opens public FAQ for an incomplete completion flag: %s", async (completion) => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(completion);
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onMainMenu(); });
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
  });

  it("opens the existing main Alert destination for completed legacy users", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onMainMenu(); });
    expect(mockReplace).toHaveBeenCalledWith("/main");
  });

  it("fails completion reads toward public FAQ with a localized error", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error("native error"));
    render(<EmergencyPlanIntro />);
    await act(async () => { await intro().onMainMenu(); });
    expect(mockShowError).toHaveBeenCalledWith(getTranslation("review", "en", "errorLoading"));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
  });

  it("does not navigate after an unmounted introduction finishes its check", async () => {
    let resolveAuth!: (value: boolean) => void;
    mockAuthCheck.mockReturnValue(new Promise<boolean>((resolve) => { resolveAuth = resolve; }));
    const { unmount } = render(<EmergencyPlanIntro />);
    await act(async () => { intro().onStart(); });
    unmount();
    await act(async () => { resolveAuth(true); });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });
});
