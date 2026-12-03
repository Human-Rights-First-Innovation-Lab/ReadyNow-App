import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { I18nManager, Modal, StyleSheet } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import type { ReactTestInstance } from "react-test-renderer";

import * as AlertApi from "../../../app/services/alert-api";
import * as AppSettings from "../../../app/utils/app-settings";
import * as PlanStorage from "../../../app/utils/storage-utils";
import * as AuthState from "../../../app/utils/use-auth";
import DesignPreview from "../DesignPreview";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("react-native-safe-area-context/jest/mock").default
);

// These are protected boundaries: the preview must never read or mutate a real
// account/plan or invoke the delivery path while exercising synthetic screens.
jest.mock("../../../app/services/alert-api", () => ({
  prepareAlert: jest.fn(),
  stageAlert: jest.fn(),
  fireAlert: jest.fn(),
  cancelAlert: jest.fn(),
}));
jest.mock("../../../app/utils/storage-utils", () => ({
  loadEmergencyPlanData: jest.fn(),
  saveEmergencyPlanData: jest.fn(),
  resetEmergencyPlanData: jest.fn(),
}));
jest.mock("../../../app/utils/app-settings", () => ({
  useAppSettings: jest.fn(),
  saveSetting: jest.fn(),
  saveAllSettings: jest.fn(),
}));
jest.mock("../../../app/utils/use-auth", () => ({ useAuth: jest.fn() }));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

function openForm() {
  fireEvent.press(screen.getByRole("tab", { name: "Basic plan" }));
}

function inheritedDirection(element: ReactTestInstance | null): ViewStyle["direction"] {
  for (let ancestor = element; ancestor; ancestor = ancestor.parent) {
    const style = StyleSheet.flatten(ancestor.props.style as StyleProp<ViewStyle>);
    if (style?.direction) return style.direction;
  }
  return undefined;
}

function expectProtectedBoundariesUntouched() {
  for (const boundary of [AlertApi, AppSettings, PlanStorage, AuthState]) {
    for (const operation of Object.values(boundary)) {
      if (typeof operation === "function") expect(operation).not.toHaveBeenCalled();
    }
  }
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
}

describe("Isolated native design preview", () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected preview network request"));
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("requires non-whitespace names before completing and resets only its temporary form", () => {
    render(<DesignPreview />);
    openForm();

    const firstName = screen.getByTestId("preview-first-name");
    const lastName = screen.getByTestId("preview-last-name");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    fireEvent.changeText(firstName, "   ");
    fireEvent.changeText(lastName, "Sample");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    fireEvent.changeText(firstName, "Sample");
    fireEvent.changeText(lastName, "\t ");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    fireEvent.changeText(lastName, "Person");
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getAllByText("Preview complete. No information was saved.").length).toBeGreaterThan(0);

    // Editing any name invalidates the completion presentation.
    fireEvent.changeText(screen.getByLabelText("Middle name"), "Example");
    expect(screen.queryByRole("button", { name: "Reset preview" })).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    fireEvent.press(screen.getByRole("button", { name: "Reset preview" }));
    expect(screen.getByRole("button", { name: "Get started" })).toBeEnabled();

    openForm();
    expect(screen.getByTestId("preview-first-name")).toHaveDisplayValue("");
    expect(screen.getByLabelText("Middle name")).toHaveDisplayValue("");
    expect(screen.getByTestId("preview-last-name")).toHaveDisplayValue("");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expectProtectedBoundariesUntouched();
  });

  it("switches local Arabic direction in the form and sheet without changing device or saved settings", () => {
    const initialDeviceRTL = I18nManager.isRTL;
    const forceRTL = jest.spyOn(I18nManager, "forceRTL");
    const allowRTL = jest.spyOn(I18nManager, "allowRTL");

    try {
      render(<DesignPreview />);
      fireEvent.press(screen.getAllByRole("button", { name: "Language: English" })[0]);
      fireEvent.press(screen.getByRole("radio", { name: "Arabic" }));
      fireEvent.press(screen.getByRole("tab", { name: "الخطة الأساسية" }));

      const progress = screen.getByRole("progressbar");
      expect(inheritedDirection(progress)).toBe("rtl");
      expect(progress.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 8 });
      expect(screen.getByTestId("preview-first-name").props.textAlign).toBe("right");

      fireEvent.press(screen.getByRole("button", { name: "اللغة: العربية" }));
      const sheet = screen.UNSAFE_getByProps({ accessibilityViewIsModal: true });
      expect(inheritedDirection(sheet)).toBe("rtl");
      expect(screen.getByRole("radio", { name: "العربية" }).props.accessibilityState).toMatchObject({ checked: true });

      // Android's hardware Back uses this same native modal callback.
      fireEvent(screen.UNSAFE_getByType(Modal), "requestClose");
      expect(screen.queryByRole("radio", { name: "العربية" })).toBeNull();
      expect(screen.getByRole("button", { name: "اللغة: العربية" }).props.accessibilityState).toMatchObject({ expanded: false });
      expect(I18nManager.isRTL).toBe(initialDeviceRTL);
      expect(forceRTL).not.toHaveBeenCalled();
      expect(allowRTL).not.toHaveBeenCalled();
      expectProtectedBoundariesUntouched();
    } finally {
      forceRTL.mockRestore();
      allowRTL.mockRestore();
    }
  });

  it("keeps login and control interactions inside the preview", () => {
    render(<DesignPreview />);
    fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByText("Preview complete. No information was saved.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    fireEvent.press(screen.getByRole("tab", { name: "Controls" }));
    fireEvent.press(screen.getByRole("radio", { name: "Not sure" }));
    expect(screen.getByRole("radio", { name: "Not sure" }).props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole("checkbox", { name: "Select contact, Sample contact, Example recipient" }));
    expect(screen.getByRole("checkbox").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole("button", { name: "Loading" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Unavailable" })).toBeDisabled();
    fireEvent.press(screen.getByRole("button", { name: "About your privacy" }));
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expectProtectedBoundariesUntouched();
  });
});
