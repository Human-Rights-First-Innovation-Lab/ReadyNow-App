import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { I18nManager, Modal, StyleSheet } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import type { ReactTestInstance } from "react-test-renderer";

import * as AlertApi from "../../../app/services/alert-api";
import * as AuthService from "../../../app/utils/auth-service";
import * as AppSettings from "../../../app/utils/app-settings";
import * as PlanStorage from "../../../app/utils/storage-utils";
import * as AuthState from "../../../app/utils/use-auth";
import { AccountPreview } from "../AccountPreview";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("@expo/vector-icons/Ionicons", () => () => null);
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));

// Fail closed at each protected boundary. Rendering and operating a synthetic
// journey must never reach real authentication, persistence, or delivery APIs.
jest.mock("../../../app/services/alert-api", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached alert delivery"); });
  return { prepareAlert: fail(), stageAlert: fail(), fireAlert: fail(), cancelAlert: fail() };
});
jest.mock("../../../app/utils/auth-service", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached authentication"); });
  return { requestSmsCode: fail(), verifyOtpCode: fail(), logout: fail(), getStoredAuthToken: fail() };
});
jest.mock("../../../app/utils/use-auth", () => ({ useAuth: jest.fn(() => { throw new Error("Preview reached auth state"); }) }));
jest.mock("../../../app/utils/app-settings", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached saved settings"); });
  return { useAppSettings: fail(), saveSetting: fail(), saveAllSettings: fail() };
});
jest.mock("../../../app/utils/storage-utils", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached saved plan"); });
  return { loadEmergencyPlanData: fail(), saveEmergencyPlanData: fail(), resetEmergencyPlanData: fail() };
});
jest.mock("expo-secure-store", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached secure storage"); });
  return { getItemAsync: fail(), setItemAsync: fail(), deleteItemAsync: fail() };
});
jest.mock("@react-native-async-storage/async-storage", () => {
  const fail = () => jest.fn(() => { throw new Error("Preview reached async storage"); });
  return { getItem: fail(), setItem: fail(), removeItem: fail(), clear: fail(), multiGet: fail(), multiSet: fail(), multiRemove: fail(), getAllKeys: fail() };
});
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(() => { throw new Error("Preview opened an external URL unexpectedly"); }) }));

function expectProtectedBoundariesUntouched() {
  for (const boundary of [AlertApi, AuthService, AuthState, AppSettings, PlanStorage, SecureStore, AsyncStorage, WebBrowser]) {
    for (const operation of Object.values(boundary)) {
      if (typeof operation === "function") expect(operation).not.toHaveBeenCalled();
    }
  }
}

function inheritedDirection(element: ReactTestInstance | null): ViewStyle["direction"] {
  for (let ancestor = element; ancestor; ancestor = ancestor.parent) {
    const style = StyleSheet.flatten(ancestor.props.style as StyleProp<ViewStyle>);
    if (style?.direction) return style.direction;
  }
  return undefined;
}

describe("Isolated account preview", () => {
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected account preview network request"));
  });
  afterEach(() => {
    expectProtectedBoundariesUntouched();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    jest.useRealTimers();
  });

  it("completes the shared Welcome, Safety, Create Account, six-digit code, and How It Works journey using only synthetic state", () => {
    render(<AccountPreview />);
    expect(screen.getByText("Sample screens. Your saved plan is unchanged.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("header", { name: "How ReadyNow! helps you stay safe" })).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "See an example message" }));
    expect(screen.getByText(/Hello\. This is Victoria Reyes/)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/Hello\. This is Victoria Reyes/)).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByRole("header", { name: "Create Account" })).toBeTruthy();
    expect(screen.getByTestId("phone-submit")).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText("Phone number"), "(212) 555-0123");
    fireEvent.press(screen.getByTestId("phone-submit"));
    expect(screen.getByRole("header", { name: "Enter your access code" })).toBeTruthy();
    expect(screen.getByText("We sent a 6-digit code to (212) 555-0123.")).toBeTruthy();
    expect(screen.getByTestId("verify-button")).toBeDisabled();
    expect(screen.getByTestId("resend-button")).toBeDisabled();

    fireEvent.changeText(screen.getByTestId("otp-code-input"), "12a3456");
    expect(screen.getByTestId("otp-code-input").props.value).toBe("123456");
    for (let index = 0; index < 6; index += 1) expect(screen.getByTestId(`otp-digit-${index}`, { includeHiddenElements: true }).props.children).toBe(String(index + 1));
    fireEvent.press(screen.getByTestId("verify-button"));
    expect(screen.getByRole("header", { name: "How it works" })).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Start My Basic Plan" }));
    expect(screen.getByText("Preview complete. No information was saved.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Close" }));
    fireEvent.press(screen.getByRole("button", { name: "Go To Main Menu" }));
    expect(screen.getByRole("button", { name: "Language: English" })).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("Phone number").props.value).toBe("");
  });

  it("keeps Login and Privacy inside the synthetic journey and preserves the entered phone on code Back", () => {
    render(<AccountPreview initialPage="create" presentation />);
    fireEvent.press(screen.getByRole("button", { name: "Your privacy matters. Here's how we protect your data." }));
    expect(screen.getByRole("header", { name: "How ReadyNow protects your privacy" })).toBeTruthy();
    fireEvent(screen.UNSAFE_getAllByType(Modal).find(modal => modal.props.visible)!, "requestClose");
    expect(screen.queryByRole("header", { name: "How ReadyNow protects your privacy" })).toBeNull();

    fireEvent.press(screen.getByRole("button", { name: "Login" }));
    expect(screen.getByRole("header", { name: "Login" })).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText("Phone number"), "2125550123");
    fireEvent.press(screen.getByTestId("phone-submit"));
    fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Phone number").props.value).toBe("(212) 555-0123");
  });

  it("changes language and RTL locally without modifying saved settings or the device", () => {
    const initialRTL = I18nManager.isRTL;
    const forceRTL = jest.spyOn(I18nManager, "forceRTL");
    const allowRTL = jest.spyOn(I18nManager, "allowRTL");
    try {
      render(<AccountPreview />);
      fireEvent.press(screen.getByRole("button", { name: "Language: English" }));
      fireEvent.press(screen.getByRole("radio", { name: "Arabic" }));
      const languageButton = screen.getByRole("button", { name: "اللغة: العربية" });
      expect(inheritedDirection(languageButton)).toBe("rtl");
      fireEvent.press(languageButton);
      expect(screen.getByRole("radio", { name: "العربية" }).props.accessibilityState.checked).toBe(true);
      fireEvent(screen.UNSAFE_getAllByType(Modal).find(modal => modal.props.visible)!, "requestClose");
      expect(screen.queryByRole("radio", { name: "العربية" })).toBeNull();
      expect(I18nManager.isRTL).toBe(initialRTL);
      expect(forceRTL).not.toHaveBeenCalled();
      expect(allowRTL).not.toHaveBeenCalled();
    } finally {
      forceRTL.mockRestore();
      allowRTL.mockRestore();
    }
  });
});
