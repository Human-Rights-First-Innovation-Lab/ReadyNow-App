import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import PhoneAuthScreen from "../phone-auth";
import { requestSmsCode } from "../utils/auth-service";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockReturnTo: string | string[] = "";
const mockShowError = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useLocalSearchParams: () => ({ returnTo: mockReturnTo }),
  Stack: { Screen: () => null },
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../utils/auth-service", () => ({ requestSmsCode: jest.fn() }));
jest.mock("../utils/auth-config", () => ({ formatPhoneNumberForAuth0: (phone: string) => `+1${phone}` }));
jest.mock("../context/ModalContext", () => ({ useModal: () => ({ showError: mockShowError }) }));
jest.mock("../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

const fillPhone = (view: ReturnType<typeof render>, value = "2125550123") => {
  const input = view.getByLabelText("Phone number");
  fireEvent.changeText(input, value);
  return input;
};

describe("PhoneAuthScreen", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockReturnTo = "";
    (requestSmsCode as jest.Mock).mockResolvedValue(undefined);
  });

  afterEach(() => jest.useRealTimers());

  it("renders the new Login phone form without sending an SMS", () => {
    const view = render(<PhoneAuthScreen />);
    expect(view.getByRole("header", { name: "Login" })).toBeTruthy();
    expect(view.getByLabelText("Phone number").props.keyboardType).toBe("phone-pad");
    expect(view.getByTestId("phone-submit").props.accessibilityState.disabled).toBe(true);
    expect(requestSmsCode).not.toHaveBeenCalled();
  });

  it("normalizes pasted formatting, truncates to ten digits, and shows incomplete input errors", () => {
    const view = render(<PhoneAuthScreen />);
    const input = fillPhone(view, "212-55");
    expect(input.props.value).toBe("(212) 55");
    expect(view.getByText("Please enter a 10-digit phone number")).toBeTruthy();
    expect(view.getByTestId("phone-submit").props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(input, "(212) 555-0123 extra 123");
    expect(input.props.value).toBe("(212) 555-0123");
    expect(view.queryByText("Please enter a 10-digit phone number")).toBeNull();
    expect(view.getByTestId("phone-submit").props.accessibilityState.disabled).toBe(false);
  });

  it("rejects incomplete keyboard submission without requesting an SMS", () => {
    const view = render(<PhoneAuthScreen />);
    fireEvent(view.getByLabelText("Phone number"), "submitEditing");
    expect(mockShowError).toHaveBeenCalledWith("Please enter a valid 10-digit phone number");
    expect(requestSmsCode).not.toHaveBeenCalled();
  });

  it("uses the existing SMS API and forwards the E.164 phone and returnTo to OTP", async () => {
    mockReturnTo = "plan";
    const view = render(<PhoneAuthScreen />);
    fillPhone(view);
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({
      pathname: "/otp-verification",
      params: { phoneNumber: "+12125550123", returnTo: "plan" },
    }));
    expect(requestSmsCode).toHaveBeenCalledTimes(1);
    expect(requestSmsCode).toHaveBeenCalledWith("2125550123");
  });

  it("freezes input and blocks duplicate keyboard and button sends while pending", async () => {
    let resolveRequest!: () => void;
    (requestSmsCode as jest.Mock).mockImplementation(() => new Promise<void>((resolve) => { resolveRequest = resolve; }));
    const view = render(<PhoneAuthScreen />);
    const input = fillPhone(view);
    act(() => {
      fireEvent(input, "submitEditing");
      fireEvent(input, "submitEditing");
    });
    expect(input.props.editable).toBe(false);
    fireEvent.changeText(input, "6465550100");
    fireEvent.press(view.getByTestId("phone-submit"));
    expect(input.props.value).toBe("(212) 555-0123");
    expect(view.getByText("Sending...")).toBeTruthy();
    expect(requestSmsCode).toHaveBeenCalledTimes(1);
    await act(async () => resolveRequest());
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/otp-verification", params: { phoneNumber: "+12125550123", returnTo: "" } });
  });

  it("shows a failed-send error and permits a retry", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    (requestSmsCode as jest.Mock).mockRejectedValueOnce(new Error("offline"));
    const view = render(<PhoneAuthScreen />);
    fillPhone(view);
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith("Failed to send verification code. Please try again."));
    expect(mockPush).not.toHaveBeenCalled();
    expect(view.getByLabelText("Phone number").props.editable).toBe(true);
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    consoleError.mockRestore();
  });

  it("preserves the existing reviewer bypass and first returnTo parameter", async () => {
    mockReturnTo = ["plan", "ignored"];
    const view = render(<PhoneAuthScreen />);
    fillPhone(view, "5555551234");
    fireEvent.press(view.getByTestId("phone-submit"));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: "/otp-verification", params: { phoneNumber: "+15555551234", returnTo: "plan", reviewerMode: "true" } }));
    expect(requestSmsCode).not.toHaveBeenCalled();
  });
});
