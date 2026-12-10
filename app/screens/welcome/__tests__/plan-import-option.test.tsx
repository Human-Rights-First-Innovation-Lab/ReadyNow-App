import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { beginOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../../../../lib/plan/owned-basic-plan-store";
import { saveEmergencyPlanData } from "../../../utils/storage-utils";
import PlanImportOptionPage from "../plan-import-option";

const mockPush = jest.fn();
const mockShowError = jest.fn();

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), Stack: { Screen: () => null } }));
jest.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock("@expo/vector-icons/Feather", () => () => null);
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../../translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("../../../context/ModalContext", () => ({ useModal: () => ({ showError: mockShowError }) }));
jest.mock("../../../utils/storage-utils", () => ({ saveEmergencyPlanData: jest.fn() }));
jest.mock("expo-secure-store", () => ({ setItemAsync: jest.fn() }));
jest.mock("../../../../lib/plan/owned-basic-plan-store", () => ({ beginOwnedBasicPlanDraft: jest.fn(), saveOwnedBasicPlanDraft: jest.fn() }));

const exportedPlan = [
  "Message 1: Personal Safety",
  "Message Content:",
  "Please contact my family — Estoy bien.",
  "Keep this second line exactly.",
  "Emergency Contacts:",
  "1. Ana Reyes - +1 (202) 555-0134",
].join("\n");

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(saveEmergencyPlanData).mockReset().mockResolvedValue(undefined);
  jest.mocked(SecureStore.setItemAsync).mockReset().mockResolvedValue(undefined);
});

describe("Plan import or questionnaire entry", () => {
  it("opens the guarded questionnaire only after Create New Plan, without creating a draft or changing saved readiness", () => {
    render(<PlanImportOptionPage />);
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText("createNewPlan"));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveEmergencyPlanData).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("preserves the existing import path, exact prose, recipients and completion flags", async () => {
    render(<PlanImportOptionPage />);
    fireEvent.changeText(screen.getByPlaceholderText("importPlaceholder"), exportedPlan);
    fireEvent.press(screen.getByText("importPlan"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/screens/emergency-plan/review"));
    expect(saveEmergencyPlanData).toHaveBeenCalledWith([
      expect.objectContaining({
        id: expect.any(String),
        topic: "Personal Safety",
        message: "Please contact my family — Estoy bien.\nKeep this second line exactly.",
        contacts: [expect.objectContaining({ id: expect.any(String), name: "Ana Reyes", phoneNumber: "2025550134" })],
      }),
    ]);
    expect(jest.mocked(SecureStore.setItemAsync).mock.calls).toEqual([
      ["hasCompletedOnboarding", "true"],
      ["emergency_plan_completed", "true"],
    ]);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("waits for the saved import before marking readiness or navigating and blocks another import while pending", async () => {
    let completeSave!: () => void;
    jest.mocked(saveEmergencyPlanData).mockReturnValue(new Promise<void>((resolve) => { completeSave = resolve; }));
    render(<PlanImportOptionPage />);
    fireEvent.changeText(screen.getByPlaceholderText("importPlaceholder"), exportedPlan);
    fireEvent.press(screen.getByText("importPlan"));
    expect(saveEmergencyPlanData).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText("importingPlan"));
    expect(saveEmergencyPlanData).toHaveBeenCalledTimes(1);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => { completeSave(); });
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/screens/emergency-plan/review");
  });

  it.each([
    ["", "emptyPlanError"],
    ["This is not an exported emergency plan.", "invalidPlanError"],
    ["Message 1: Personal Safety\nMessage Content:\nA private message without any recipients.", "invalidPlanError"],
  ])("rejects an invalid import without saved or questionnaire writes: %s", async (input, error) => {
    render(<PlanImportOptionPage />);
    if (input) fireEvent.changeText(screen.getByPlaceholderText("importPlaceholder"), input);
    await act(async () => { fireEvent.press(screen.getByText("importPlan")); });
    expect(mockShowError).toHaveBeenCalledWith(error);
    expect(saveEmergencyPlanData).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it.each([
    ["navFeedback", "/screens/feedback"],
    ["navSettings", "/screens/settings"],
  ])("keeps the existing %s menu destination", (label, pathname) => {
    render(<PlanImportOptionPage />);
    fireEvent.press(screen.getByText(label));
    expect(mockPush).toHaveBeenCalledWith({ pathname, params: { fromEmergencyPlan: "true" } });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(saveEmergencyPlanData).not.toHaveBeenCalled();
  });
});
