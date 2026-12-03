import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";

import * as AlertApi from "../../../services/alert-api";
import * as AppSettings from "../../../utils/app-settings";
import * as PlanStorage from "../../../utils/storage-utils";
import * as AuthState from "../../../utils/use-auth";
import WelcomePage from "../welcome";

const mockPush = jest.fn();
const mockUpdateSetting = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  Stack: { Screen: () => null },
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("react-native-safe-area-context/jest/mock").default
);
jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
jest.mock("../../../utils/app-settings", () => ({
  useAppSettings: () => ({
    settings: { language: "en" },
    updateSetting: mockUpdateSetting,
  }),
  logAppSettings: jest.fn(),
  saveSetting: jest.fn(),
  saveAllSettings: jest.fn(),
}));
// Language selection is a preference change. These boundaries protect saved
// plans, credentials, and delivery from the previous destructive reset behavior.
jest.mock("../../../utils/storage-utils", () => ({
  clearUserData: jest.fn(),
  loadEmergencyPlanData: jest.fn(),
  saveEmergencyPlanData: jest.fn(),
  resetEmergencyPlanData: jest.fn(),
}));
jest.mock("../../../utils/use-auth", () => ({ useAuth: jest.fn() }));
jest.mock("../../../services/alert-api", () => ({
  prepareAlert: jest.fn(),
  stageAlert: jest.fn(),
  fireAlert: jest.fn(),
  cancelAlert: jest.fn(),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const developmentGlobal = globalThis as typeof globalThis & { __DEV__: boolean };
const originalDevelopmentMode = developmentGlobal.__DEV__;

function openLanguageChoices() {
  fireEvent.press(screen.getByRole("button", { name: "Language: English" }));
}

function expectPlanAndAccountUntouched() {
  for (const boundary of [PlanStorage, AuthState, AlertApi, SecureStore]) {
    for (const operation of Object.values(boundary)) {
      if (typeof operation === "function") expect(operation).not.toHaveBeenCalled();
    }
  }
  expect(AppSettings.logAppSettings).not.toHaveBeenCalled();
  expect(AppSettings.saveSetting).not.toHaveBeenCalled();
  expect(AppSettings.saveAllSettings).not.toHaveBeenCalled();
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  expect(AsyncStorage.clear).not.toHaveBeenCalled();
}

function deferredSave() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("Account welcome entry", () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    developmentGlobal.__DEV__ = true;
    mockUpdateSetting.mockReset().mockResolvedValue(undefined);
    fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected welcome network request"));
  });

  afterEach(() => {
    expectPlanAndAccountUntouched();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    developmentGlobal.__DEV__ = originalDevelopmentMode;
  });

  it("opens a translated language sheet with all nine choices and the current choice selected", () => {
    render(<WelcomePage />);
    expect(screen.getByText(/The secure.*emergency alert system for people at risk of detention/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    openLanguageChoices();

    for (const name of ["English", "Spanish", "Korean", "French", "Creole", "Chinese", "Arabic", "Dari", "Pashto"]) {
      expect(screen.getByRole("radio", { name })).toBeEnabled();
    }
    expect(screen.getByRole("radio", { name: "English" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Spanish" })).not.toBeChecked();
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(mockUpdateSetting).not.toHaveBeenCalled();
  });

  it("saves only the language preference when Spanish is selected", async () => {
    render(<WelcomePage />);
    openLanguageChoices();
    fireEvent.press(screen.getByRole("radio", { name: "Spanish" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    expect(mockUpdateSetting).toHaveBeenCalledTimes(1);
      expect(mockUpdateSetting).toHaveBeenCalledWith("language", "es", { requirePersistence: true });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("leaves settings untouched when the current language is selected", () => {
    render(<WelcomePage />);
    openLanguageChoices();
    fireEvent.press(screen.getByRole("radio", { name: "English" }));
    expect(mockUpdateSetting).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("blocks duplicate changes and Continue until an in-flight language save completes", async () => {
    const save = deferredSave();
    mockUpdateSetting.mockReturnValueOnce(save.promise);
    render(<WelcomePage />);
    openLanguageChoices();
    const spanish = screen.getByRole("radio", { name: "Spanish" });
    const french = screen.getByRole("radio", { name: "French" });
    const continueButton = screen.getByRole("button", { name: "Continue" });

    // Batch rapid taps before the disabled presentation has committed. The
    // synchronous guard must prevent a second write or early navigation.
    act(() => {
      fireEvent.press(spanish);
      fireEvent.press(french);
      fireEvent.press(continueButton);
    });
    expect(mockUpdateSetting).toHaveBeenCalledTimes(1);
    expect(mockUpdateSetting).toHaveBeenCalledWith("language", "es", { requirePersistence: true });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Language: English" })).toBeDisabled();

    await act(async () => { save.resolve(); await save.promise; });
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockPush).toHaveBeenCalledWith("/screens/welcome/about");
  });

  it("shows an inline save error and allows a successful retry", async () => {
    mockUpdateSetting.mockRejectedValueOnce(new Error("Preference save failed"));
    render(<WelcomePage />);
    openLanguageChoices();
    fireEvent.press(screen.getByRole("radio", { name: "Spanish" }));

    expect(await screen.findByText("Your language could not be saved. Please try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    openLanguageChoices();
    fireEvent.press(screen.getByRole("radio", { name: "Spanish" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    expect(screen.queryByText("Your language could not be saved. Please try again.")).toBeNull();
    expect(mockUpdateSetting).toHaveBeenCalledTimes(2);
    expect(mockUpdateSetting).toHaveBeenNthCalledWith(2, "language", "es", { requirePersistence: true });
  });

  it("continues to the existing onboarding about route without a settings write", () => {
    render(<WelcomePage />);
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/screens/welcome/about");
    expect(mockUpdateSetting).not.toHaveBeenCalled();
  });

  it.each([true, false])("uses the new account flow without a design switch when __DEV__ is %s", development => {
    developmentGlobal.__DEV__ = development;
    render(<WelcomePage />);
    expect(screen.getByText(/The secure.*emergency alert system for people at risk of detention/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Design preview" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/screens/welcome/about");
    expect(mockUpdateSetting).not.toHaveBeenCalled();
  });
});
