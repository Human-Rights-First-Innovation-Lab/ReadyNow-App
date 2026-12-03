import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import CreateAccountScreen from "../screens/welcome/createaccount";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockLogin = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  Stack: { Screen: () => null },
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../utils/use-auth", () => ({ useAuth: () => ({ login: mockLogin }) }));
jest.mock("../utils/auth-config", () => ({ formatPhoneNumberForAuth0: (phone: string) => `+1${phone}` }));
jest.mock("../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

const fillPhone = (view: ReturnType<typeof render>, value = "2125550123") => {
  const input = view.getByLabelText("Phone number");
  fireEvent.changeText(input, value);
  return input;
};

describe("CreateAccountScreen", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockLogin.mockResolvedValue(true);
  });

  afterEach(() => jest.useRealTimers());

  it("shows the Figma account form and exposes Login without starting authentication", () => {
    const view = render(<CreateAccountScreen />);
    expect(view.getByRole("header", { name: "Create Account" })).toBeTruthy();
    expect(view.getByTestId("phone-submit").props.accessibilityState.disabled).toBe(true);
    fireEvent.press(view.getByRole("button", { name: "Login" }));
    expect(mockPush).toHaveBeenCalledWith("/phone-auth");
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("reveals working policy and terms links only after the number is complete", () => {
    const view = render(<CreateAccountScreen />);
    expect(view.queryByText("Privacy Policy")).toBeNull();
    fillPhone(view);
    fireEvent.press(view.getByText("Privacy Policy"));
    fireEvent.press(view.getByText("Terms of Service"));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith("https://hrfinnovationlab.org/work/readynow/privacypolicy");
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith("https://www.hrfinnovationlab.org/work/readynow/termsofservice");
  });

  it("validates keyboard submission before contacting authentication", () => {
    const view = render(<CreateAccountScreen />);
    const input = fillPhone(view, "212");
    fireEvent(input, "submitEditing");
    expect(view.getByText("Please enter a valid 10-digit phone number")).toBeTruthy();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("uses existing login semantics and forwards the E.164 number to OTP", async () => {
    const view = render(<CreateAccountScreen />);
    fillPhone(view, "(212) 555-0123");
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: "/otp-verification", params: { phoneNumber: "+12125550123" } }));
    expect(mockLogin).toHaveBeenCalledWith("2125550123");
    expect(mockLogin).toHaveBeenCalledTimes(1);
  });

  it("blocks repeated submissions and freezes the submitted phone while sending", async () => {
    let resolveLogin!: (value: boolean) => void;
    mockLogin.mockImplementation(() => new Promise<boolean>((resolve) => { resolveLogin = resolve; }));
    const view = render(<CreateAccountScreen />);
    const input = fillPhone(view);
    act(() => {
      fireEvent(input, "submitEditing");
      fireEvent(input, "submitEditing");
    });
    fireEvent.changeText(input, "6465550100");
    fireEvent.press(view.getByRole("button", { name: "Login" }));
    expect(input.props.value).toBe("(212) 555-0123");
    expect(input.props.editable).toBe(false);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => resolveLogin(true));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/otp-verification", params: { phoneNumber: "+12125550123" } });
  });

  it.each([false, "reject"])("shows the existing send error and permits retry when login returns %s", async (result) => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    if (result === "reject") mockLogin.mockRejectedValueOnce(new Error("offline"));
    else mockLogin.mockResolvedValueOnce(false);
    const view = render(<CreateAccountScreen />);
    fillPhone(view);
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(view.getByText("Failed to send verification code. Please try again.")).toBeTruthy());
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.press(view.getByText("OK"));
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    consoleError.mockRestore();
  });

  it("keeps the existing reviewer bypass without requesting an SMS", async () => {
    const view = render(<CreateAccountScreen />);
    fillPhone(view, "5555551234");
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: "/otp-verification", params: { phoneNumber: "+15555551234", reviewerMode: "true" } }));
    expect(mockLogin).not.toHaveBeenCalled();
  });
});
