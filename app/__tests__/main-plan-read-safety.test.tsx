import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";

import MainPage from "../main";
import BottomNavigation from "../components/BottomNavigation";
import PlanTab from "../components/PlanTab";
import AlertTab from "../components/AlertTab";
import { migrateTopicNames, resetEmergencyPlanData, clearAdditionalLegalHelp } from "../utils/storage-utils";
import { registerDevicePushToken } from "../utils/notifications";
import { ALL_TOPICS } from "../types/all-topics";

const mockLoadPlan = jest.fn();
const mockMutatePlan = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockRouter = { push: mockPush, replace: mockReplace };
let mockParams: Record<string, string> = {};
let mockAuth = { isLoggedIn: true, user: { userId: "synthetic-user" }, signOut: jest.fn() };

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(), removeItem: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({
  SecurityLevel: { NONE: 0 },
  getEnrolledLevelAsync: jest.fn(async () => 1),
}));
jest.mock("../utils/use-auth", () => ({
  useAuth: () => mockAuth,
}));
jest.mock("../utils/auth-service", () => ({ STORAGE_KEYS: { INTENDED_TAB: "intended_tab" } }));
jest.mock("../utils/app-settings", () => ({
  useAppSettings: () => ({ settings: { language: "en" }, updateSetting: jest.fn() }),
}));
jest.mock("../utils/storage-utils", () => ({
  EmergencyPlanReadError: class EmergencyPlanReadError extends Error {},
  loadEmergencyPlanData: () => mockLoadPlan(),
  mutateEmergencyPlanData: (updater: unknown) => mockMutatePlan(updater),
  migrateTopicNames: jest.fn(async () => undefined),
  clearAdditionalLegalHelp: jest.fn(async () => true),
  resetEmergencyPlanData: jest.fn(async () => undefined),
}));
jest.mock("../utils/encryption-utils", () => ({ authenticateWithDeviceLock: jest.fn(async () => true) }));
jest.mock("../utils/notifications", () => ({
  registerDevicePushToken: jest.fn(), disableDevicePushToken: jest.fn(),
}));
jest.mock("../utils/crash-reporting", () => ({
  getCrashReportingConsent: () => "denied", setCrashReportingConsent: jest.fn(),
}));
jest.mock("../translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("../components/BottomNavigation", () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock("../components/PlanTab", () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock("../components/AlertTab", () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock("../components/FAQTab", () => ({ __esModule: true, default: () => null }));
jest.mock("../components/FeedbackTab", () => ({ __esModule: true, default: () => null }));
jest.mock("../components/SettingsTab", () => ({ __esModule: true, default: () => null }));
jest.mock("../components/CustomModal", () => ({ CustomModal: () => null }));
jest.mock("../components/Button", () => {
  const React = jest.requireActual("react");
  const { Text } = jest.requireActual("react-native");
  return { __esModule: true, default: ({ text, onPress }: any) => React.createElement(Text, { onPress }, text) };
});

describe("Main saved-plan read safety", () => {
  const savedMessage = { id: "one", topic: "Other", message: "Saved prose", contacts: [] };
  const nav = () => jest.mocked(BottomNavigation).mock.calls.at(-1)![0];
  const plan = () => jest.mocked(PlanTab).mock.calls.at(-1)![0];

  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockAuth = { isLoggedIn: true, user: { userId: "synthetic-user" }, signOut: jest.fn() };
    jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue(null);
    mockLoadPlan.mockReset().mockResolvedValue({ messages: [savedMessage] });
    mockMutatePlan.mockReset().mockResolvedValue(undefined);
  });

  it("fences retained editor callbacks after a failed reload, permits Alert access and unlocks only after retry succeeds", async () => {
    const log = jest.spyOn(console, "error").mockImplementation();
    const { getByText, queryByText } = render(<MainPage />);
    await act(async () => {}); // Resolve native device-lock availability.
    await act(async () => { await nav().onTabChange("plan"); });
    await waitFor(() => expect(plan()).toMatchObject({ loading: false, messages: [savedMessage] }));
    const previousEditor = plan();

    await act(async () => { await nav().onTabChange("alert"); });
    mockLoadPlan.mockRejectedValueOnce(new Error("Unreadable saved record"));
    await act(async () => { await nav().onTabChange("plan"); });
    await waitFor(() => expect(getByText("errorLoading")).toBeTruthy());

    await act(async () => {
      previousEditor.onUpdateMessage({ ...savedMessage, message: "Stale edit" });
      previousEditor.onDeleteMessage(savedMessage.id);
      await previousEditor.onAddMessage("Pet Care");
    });
    expect(mockMutatePlan).not.toHaveBeenCalled();
    expect(getByText("tryAgain")).toBeTruthy();

    await act(async () => { await nav().onTabChange("alert"); });
    expect(nav().activeTab).toBe("alert");
    expect(AlertTab).toHaveBeenCalled();
    expect(queryByText("errorLoading")).toBeNull();

    mockLoadPlan.mockRejectedValueOnce(new Error("Still unreadable"));
    await act(async () => { await nav().onTabChange("plan"); });
    await waitFor(() => expect(getByText("tryAgain")).toBeTruthy());
    mockLoadPlan.mockResolvedValueOnce({ messages: [savedMessage] });
    fireEvent.press(getByText("tryAgain"));
    await waitFor(() => {
      expect(queryByText("errorLoading")).toBeNull();
      expect(plan()).toMatchObject({ loading: false, messages: [savedMessage] });
    });
    await act(async () => { plan().onUpdateMessage({ ...savedMessage, message: "New edit" }); });
    expect(mockMutatePlan).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it.each(["faq", "settings", "feedback"])("opens public %s from Basic Plan without an Alert flash", async (tab) => {
    mockParams = { tab, fromBasicPlan: "true" };
    render(<MainPage />);
    expect(AlertTab).not.toHaveBeenCalled();
    await act(async () => {});
    expect(nav().activeTab).toBe(tab);
    expect(AlertTab).not.toHaveBeenCalled();
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
  });

  it("routes incomplete Basic Plan Alert requests back through the guarded route", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true" };
    render(<MainPage />);
    await act(async () => {});
    await act(async () => { await nav().onTabChange("alert"); });
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(nav().activeTab).toBe("faq");
    expect(AlertTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
  });

  it("permits completed legacy plans to return from Basic Plan public tabs to Alert", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => key === "emergency_plan_completed" ? "true" : null);
    render(<MainPage />);
    expect(AlertTab).not.toHaveBeenCalled();
    await act(async () => {});
    await act(async () => { await nav().onTabChange("alert"); });
    expect(nav().activeTab).toBe("alert");
    expect(AlertTab).toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("routes Basic Plan tab selection through the guard rather than opening the legacy editor", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true" };
    render(<MainPage />);
    await act(async () => {});
    await act(async () => { await nav().onTabChange("plan"); });
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
  });

  it("does not load protected Plan for a forged public tab query", async () => {
    mockParams = { tab: "plan" };
    render(<MainPage />);
    await act(async () => {});
    expect(nav().activeTab).toBe("faq");
    expect(PlanTab).not.toHaveBeenCalled();
    expect(AlertTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
  });

  it("waits for completed legacy evidence before mounting Alert from an explicit Basic Plan URL", async () => {
    mockParams = { tab: "alert", fromBasicPlan: "true" };
    let resolveCompletion!: (value: string | null) => void;
    const completion = new Promise<string | null>((resolve) => { resolveCompletion = resolve; });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => key === "emergency_plan_completed" ? completion : null);
    render(<MainPage />);
    await act(async () => {});
    expect(nav().activeTab).toBe("faq");
    expect(AlertTab).not.toHaveBeenCalled();
    await act(async () => { resolveCompletion("true"); });
    expect(nav().activeTab).toBe("alert");
    expect(AlertTab).toHaveBeenCalled();
  });

  it("keeps Alert unmounted if Basic Plan completion checking fails", async () => {
    mockParams = { tab: "alert", fromBasicPlan: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => {
      if (key === "emergency_plan_completed") throw new Error("native read failed");
      return null;
    });
    render(<MainPage />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic"));
    expect(AlertTab).not.toHaveBeenCalled();
    expect(nav().activeTab).toBe("faq");
  });

  it("mounts P7 practice as demo from its first Alert render and exits without mounting a real alert", async () => {
    jest.useFakeTimers();
    mockParams = { tab: "alert", fromBasicPlan: "true", practice: "true", planJustCompleted: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? "true" : key === "intended_tab" ? "plan" : null);
    const { getByText } = render(<MainPage />);
    expect(AlertTab).not.toHaveBeenCalled();
    await act(async () => {});
    expect(AlertTab).toHaveBeenCalled();
    expect(jest.mocked(AlertTab).mock.calls.every(([props]) => props.isDemoMode === true)).toBe(true);
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
    expect(migrateTopicNames).not.toHaveBeenCalled();
    expect(registerDevicePushToken).not.toHaveBeenCalled();
    await act(async () => {
      jest.mocked(AlertTab).mock.calls.at(-1)![0].onAlertPress();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(getByText("demoCompleteTitle")).toBeTruthy();
    fireEvent.press(getByText("gotIt"));
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(jest.mocked(AlertTab).mock.calls.every(([props]) => props.isDemoMode === true)).toBe(true);
    expect(resetEmergencyPlanData).not.toHaveBeenCalled();
    expect(clearAdditionalLegalHelp).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it("does not mount even the demo until completion is confirmed", async () => {
    mockParams = { tab: "alert", fromBasicPlan: "true", practice: "true" };
    let finish!: (value: string | null) => void;
    const completed = new Promise<string | null>(resolve => { finish = resolve; });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? completed : null);
    render(<MainPage />);
    await act(async () => {});
    expect(AlertTab).not.toHaveBeenCalled();
    await act(async () => { finish(null); });
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(AlertTab).not.toHaveBeenCalled();
    expect(registerDevicePushToken).not.toHaveBeenCalled();
  });

  it("keeps practice isolated when the router reuses an existing main screen", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? "true" : null);
    const view = render(<MainPage />);
    await act(async () => {});
    expect(AlertTab).not.toHaveBeenCalled();
    mockParams = { tab: "alert", fromBasicPlan: "true", practice: "true" };
    view.rerender(<MainPage />);
    await act(async () => {});
    expect(AlertTab).toHaveBeenCalled();
    expect(jest.mocked(AlertTab).mock.calls.every(([props]) => props.isDemoMode === true)).toBe(true);
    expect(mockLoadPlan).not.toHaveBeenCalled();
    expect(resetEmergencyPlanData).not.toHaveBeenCalled();
  });

  it("does not open protected Messages from its URL alone", async () => {
    mockParams = { tab: "plan", fromBasicPlan: "true", messages: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? "true" : null);
    render(<MainPage />);
    await act(async () => {});
    expect(nav().activeTab).toBe("faq");
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
  });

  it("opens the compatible all-topic editor through completed readiness plus protected intended tab", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true", messages: "true" };
    let finish!: (value: string | null) => void;
    const completed = new Promise<string | null>(resolve => { finish = resolve; });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? completed : key === "intended_tab" ? "plan" : null);
    render(<MainPage />);
    await act(async () => {});
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockLoadPlan).not.toHaveBeenCalled();
    await act(async () => { finish("true"); });
    await waitFor(() => expect(plan()).toMatchObject({ loading: false, messages: [savedMessage] }));
    expect(AlertTab).not.toHaveBeenCalled();
    // The existing editor accepts every production topic, including multiple
    // messages per topic. P7 does not filter or replace its saved contents.
    for (const topic of ALL_TOPICS) {
      await act(async () => { await plan().onAddMessage(topic); });
      const updater = mockMutatePlan.mock.calls.at(-1)![0];
      const old = [{ ...savedMessage, id: "first" }, { ...savedMessage, id: "second" }];
      expect(updater(old)).toEqual([...old, expect.objectContaining({ topic, contacts: [] })]);
    }
    await act(async () => { await nav().onTabChange("settings"); });
    await act(async () => { await nav().onTabChange("plan"); });
    expect(nav().activeTab).toBe("plan");
    expect(mockReplace).not.toHaveBeenCalledWith("/screens/emergency-plan/basic");
  });

  it("does not reveal a late completion result after account replacement", async () => {
    mockParams = { tab: "alert", fromBasicPlan: "true", practice: "true" };
    let finish!: (value: string | null) => void;
    const completed = new Promise<string | null>(resolve => { finish = resolve; });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? completed : null);
    const view = render(<MainPage />);
    await act(async () => {});
    mockAuth = { ...mockAuth, user: { userId: "another-user" } };
    view.rerender(<MainPage />);
    await act(async () => { finish("true"); });
    expect(AlertTab).not.toHaveBeenCalled();
    expect(PlanTab).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("fences captured More Messages editing and queued updates after account replacement", async () => {
    mockParams = { tab: "faq", fromBasicPlan: "true", messages: "true" };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === "emergency_plan_completed" ? "true" : key === "intended_tab" ? "plan" : null);
    const view = render(<MainPage />);
    await waitFor(() => expect(plan()).toMatchObject({ loading: false, messages: [savedMessage] }));
    const retained = plan();
    retained.onUpdateMessage({ ...savedMessage, message: "Queued prior edit" });
    const queued = mockMutatePlan.mock.calls.at(-1)![0];
    mockMutatePlan.mockClear();
    mockAuth = { ...mockAuth, user: { userId: "another-user" } };
    view.rerender(<MainPage />);
    await act(async () => {
      retained.onUpdateMessage({ ...savedMessage, message: "Stale" });
      retained.onDeleteMessage(savedMessage.id);
      await retained.onAddMessage("Pet Care");
      await nav().onTabChange("alert");
    });
    expect(mockMutatePlan).not.toHaveBeenCalled();
    expect(queued([savedMessage])).toEqual([savedMessage]);
    expect(AlertTab).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
