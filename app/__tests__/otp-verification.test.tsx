import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { StyleSheet } from "react-native";
import type { TextInput as MockTextInput, TextInputProps as MockTextInputProps } from "react-native";

import OTPVerificationScreen from "../otp-verification";
import { requestSmsCode, STORAGE_KEYS } from "../utils/auth-service";
import { hasAnsweredCrashReportingPrompt } from "../utils/crash-reporting";
import { ensureDeviceCredential } from "../utils/device-credential";
import type { AppLanguage } from "../utils/app-settings";
import translations from "../translations/otp-verification.json";
import { getCurrentBasicPlanAccess, grantBasicPlanReauthentication } from "../../lib/plan/basic-plan-access";
import { beginBasicPlanAccessTransition, invalidateBasicPlanAccess } from "../../lib/plan/basic-plan-access-fence";
import { loadOwnedBasicPlanDraft } from "../../lib/plan/owned-basic-plan-store";
import { createEmptyBasicPlanRecord, createEmptyBasicPlanDraft } from "../../lib/plan/basic-plan-draft";
import entryCopy from "../translations/plan-entry.json";
import { ActionButton } from "../../components/ui/ActionButton";

const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockVerifyCode = jest.fn();
const mockRefreshAuthStatus = jest.fn();
const mockShowError = jest.fn();
const mockShowAlert = jest.fn();
const mockShowSuccess = jest.fn();
const mockSetSelection = jest.fn();
let mockLanguage: AppLanguage = "en";
let mockParams: { phoneNumber?: string | string[]; returnTo?: string | string[]; reviewerMode?: string | string[] };

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, back: mockBack }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock("../utils/auth-service", () => ({
  requestSmsCode: jest.fn(),
  STORAGE_KEYS: {
    AUTH_TOKEN: "auth_token",
    USER_INFO: "user_info",
    ONBOARDING_COMPLETED: "hasCompletedOnboarding",
    INTENDED_TAB: "intended_tab",
  },
}));
jest.mock("../utils/use-auth", () => ({ useAuth: () => ({ verifyCode: mockVerifyCode, refreshAuthStatus: mockRefreshAuthStatus }) }));
jest.mock("../context/ModalContext", () => ({ useModal: () => ({ showError: mockShowError, showAlert: mockShowAlert, showSuccess: mockShowSuccess }) }));
jest.mock("../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: mockLanguage } }) }));
jest.mock("../utils/crash-reporting", () => ({ hasAnsweredCrashReportingPrompt: jest.fn() }));
jest.mock("../utils/device-credential", () => ({ ensureDeviceCredential: jest.fn() }));
jest.mock("../../lib/plan/basic-plan-access", () => ({ getCurrentBasicPlanAccess: jest.fn(), grantBasicPlanReauthentication: jest.fn() }));
jest.mock("../../lib/plan/basic-plan-access-fence", () => {
  const actual = jest.requireActual("../../lib/plan/basic-plan-access-fence");
  return { ...actual, beginBasicPlanAccessTransition: jest.fn(() => {
    const end = actual.beginBasicPlanAccessTransition();
    return jest.fn(end);
  }) };
});
jest.mock("../../lib/plan/owned-basic-plan-store", () => ({ loadOwnedBasicPlanDraft: jest.fn() }));
jest.mock("../components/EnhancedTextInput", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { TextInput } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    EnhancedTextInput: React.forwardRef<MockTextInput, MockTextInputProps>(function MockEnhancedTextInput(props, forwardedRef) {
      const nativeRef = React.useRef<MockTextInput>(null);
      // Jest's native mock omits RN 0.81's public one-off selection command.
      React.useImperativeHandle(forwardedRef, () => Object.assign(nativeRef.current!, { setSelection: mockSetSelection }));
      return <TextInput {...props} ref={nativeRef} />;
    }),
  };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function pasteCode(code = "123456") {
  fireEvent.changeText(screen.getByTestId("otp-code-input"), code);
}

function codeValues() {
  return Array.from({ length: 6 }, (_, index) => screen.getByTestId(`otp-digit-${index}`, { includeHiddenElements: true }).props.children || "");
}

function actionHandler(testID: string): () => void {
  const action = screen.UNSAFE_getAllByType(ActionButton).find((element) => element.props.testID === testID);
  if (!action) throw new Error(`Missing action: ${testID}`);
  return action.props.onPress;
}

async function submitCode() {
  pasteCode();
  await act(async () => { fireEvent.press(screen.getByTestId("verify-button")); });
}

function expireCooldown() {
  act(() => { jest.advanceTimersByTime(60_000); });
}

describe("Account access-code screen and auth routing", () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockLanguage = "en";
    mockParams = { phoneNumber: "+14155550101", returnTo: "", reviewerMode: "false" };
    mockVerifyCode.mockReset().mockResolvedValue(true);
    mockRefreshAuthStatus.mockReset().mockResolvedValue(undefined);
    jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue("true");
    jest.mocked(SecureStore.setItemAsync).mockReset().mockResolvedValue(undefined);
    jest.mocked(requestSmsCode).mockReset().mockResolvedValue(true);
    jest.mocked(ensureDeviceCredential).mockReset().mockResolvedValue(true);
    jest.mocked(getCurrentBasicPlanAccess).mockReset().mockResolvedValue(null);
    jest.mocked(loadOwnedBasicPlanDraft).mockReset().mockResolvedValue({ status: "empty" });
    jest.mocked(hasAnsweredCrashReportingPrompt).mockReset().mockReturnValue(true);
    fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected network request in account tests"));
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it("renders the Figma heading, formatted phone, one accessible code input and six visual boxes and disabled actions", () => {
    render(<OTPVerificationScreen />);
    expect(screen.getByRole("header", { name: "Enter your access code" })).toBeTruthy();
    expect(screen.getByText("We sent a 6-digit code to (415) 555-0101.")).toBeTruthy();
    expect(screen.getByLabelText(translations.en.codeLabel)).toBeTruthy();
    expect(screen.getAllByTestId(/^otp-box-/, { includeHiddenElements: true })).toHaveLength(6);
    expect(screen.getByTestId("verify-button")).toBeDisabled();
    expect(screen.getByTestId("resend-button")).toBeDisabled();
    expect(mockVerifyCode).not.toHaveBeenCalled();
  });

  it("ignores non-numeric input and enables verification only for six digits", () => {
    render(<OTPVerificationScreen />);
    pasteCode("a");
    expect(codeValues()).toEqual(["", "", "", "", "", ""]);
    pasteCode("1");
    pasteCode("12a34");
    expect(codeValues()).toEqual(["1", "2", "3", "4", "", ""]);
    expect(screen.getByTestId("verify-button")).toBeDisabled();
    pasteCode("12a3456");
    expect(codeValues()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(screen.getByTestId("verify-button")).toBeEnabled();
  });

  it("accepts an autofilled full code and truncates pasted extra digits", () => {
    render(<OTPVerificationScreen />);
    pasteCode("987654321");
    expect(codeValues()).toEqual(["9", "8", "7", "6", "5", "4"]);
    expect(screen.getByTestId("otp-code-input").props.autoComplete).toBe("sms-otp");
  });

  it("preserves fast sequential keyboard events in one native input", () => {
    render(<OTPVerificationScreen />);
    const input = screen.getByTestId("otp-code-input");
    act(() => {
      fireEvent.press(screen.getByTestId("otp-box-0", { includeHiddenElements: true }));
      for (const value of ["8", "83", "836", "8366", "83665", "836654"]) fireEvent.changeText(input, value);
    });
    expect(input.props.value).toBe("836654");
    expect(codeValues()).toEqual(["8", "3", "6", "6", "5", "4"]);
    expect(screen.getByTestId("verify-button")).toBeEnabled();
    expect(input.props.selection).toBeUndefined();
    expect(mockSetSelection).not.toHaveBeenCalled();
  });

  it("replaces the complete code on deletion, including trailing and middle digits", () => {
    render(<OTPVerificationScreen />);
    pasteCode("123456");
    pasteCode("12345");
    expect(codeValues()).toEqual(["1", "2", "3", "4", "5", ""]);
    pasteCode("1245");
    expect(codeValues()).toEqual(["1", "2", "4", "5", "", ""]);
    expect(screen.getByTestId("verify-button")).toBeDisabled();
  });

  it("preserves native middle edits without forcing the caret to the end", () => {
    render(<OTPVerificationScreen />);
    pasteCode();
    const input = screen.getByTestId("otp-code-input");
    fireEvent(input, "selectionChange", { nativeEvent: { selection: { start: 2, end: 3 } } });
    pasteCode("129456");
    expect(input.props.value).toBe("129456");
    expect(input.props.selection).toBeUndefined();
    fireEvent.press(screen.getByTestId("otp-box-1", { includeHiddenElements: true }));
    expect(mockSetSelection).toHaveBeenCalledWith(1, 2);
    expect(input.props.selection).toBeUndefined();
  });

  it.each([
    ["true", "main"],
    ["false", "/screens/emergency-plan"],
    [null, "/screens/emergency-plan"],
    ["unexpected", "/screens/emergency-plan"],
  ])("preserves onboarding destination for stored status %s", async (status, destination) => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(status);
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockVerifyCode).toHaveBeenCalledWith("+14155550101", "123456");
    expect(ensureDeviceCredential).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(destination);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("preserves Plan reauthentication and writes the intended tab without resetting onboarding", async () => {
    mockParams.returnTo = "plan";
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORAGE_KEYS.INTENDED_TAB, "plan");
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("main");
  });

  it.each([
    ["true", "", "main"],
    ["false", "", "/screens/emergency-plan"],
    [null, "", "/screens/emergency-plan"],
    ["false", "plan", "main"],
  ])("preserves crash consent and next destination (%s, %s)", async (status, returnTo, next) => {
    jest.mocked(hasAnsweredCrashReportingPrompt).mockReturnValue(false);
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(status);
    mockParams.returnTo = returnTo;
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/screens/welcome/crash-reporting", params: { next } });
  });

  it("keeps device credential registration failure from blocking successful login", async () => {
    jest.mocked(ensureDeviceCredential).mockRejectedValue(new Error("Credential registration unavailable"));
    const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<OTPVerificationScreen />);
      await submitCode();
      expect(mockReplace).toHaveBeenCalledWith("main");
      expect(mockShowError).not.toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it.each(["false result", "rejection"])("clears failed verification without navigating (%s)", async (failure) => {
    if (failure === "rejection") mockVerifyCode.mockRejectedValue(new Error("Verification rejected"));
    else mockVerifyCode.mockResolvedValue(false);
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockShowError).toHaveBeenCalledWith(translations.en.verifyError);
    expect(codeValues()).toEqual(["", "", "", "", "", ""]);
    expect(ensureDeviceCredential).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByTestId("otp-code-input").props.editable).toBe(true);
  });

  it("guards duplicate verification synchronously and makes fields read-only while pending", async () => {
    const pending = deferred<boolean>();
    mockVerifyCode.mockReturnValue(pending.promise);
    render(<OTPVerificationScreen />);
    pasteCode();
    const submit = actionHandler("verify-button");
    act(() => { submit(); submit(); });
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("otp-code-input").props.editable).toBe(false);
    expect(screen.getByTestId("verify-button")).toBeDisabled();
    pasteCode("999999");
    expect(codeValues()).toEqual(["1", "2", "3", "4", "5", "6"]);
    fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(true); });
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("preserves the existing reviewer account without calling normal OTP verification", async () => {
    mockParams = { phoneNumber: "+15555551234", reviewerMode: "true" };
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockVerifyCode).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORAGE_KEYS.AUTH_TOKEN, "reviewer_token");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORAGE_KEYS.USER_INFO, JSON.stringify({
      phone: "+15555551234", isAuthenticated: true, userId: "reviewer_user", email: "reviewer@apple.com", name: "Apple Reviewer",
    }));
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORAGE_KEYS.ONBOARDING_COMPLETED, "false");
    expect(mockRefreshAuthStatus).toHaveBeenCalledTimes(1);
    expect(beginBasicPlanAccessTransition).toHaveBeenCalledTimes(1);
    expect(jest.mocked(beginBasicPlanAccessTransition).mock.results[0].value).toHaveBeenCalledTimes(1);
    expect(ensureDeviceCredential).toHaveBeenCalledTimes(1);
  });

  it("does not enable the reviewer path for a different phone", async () => {
    mockParams.reviewerMode = "true";
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockVerifyCode).toHaveBeenCalledWith("+14155550101", "123456");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("uses a single scalar from array route parameters", async () => {
    mockParams.phoneNumber = ["+14155550101", "+15555551234"];
    mockParams.returnTo = ["plan", "untrusted"];
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockVerifyCode).toHaveBeenCalledWith("+14155550101", "123456");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORAGE_KEYS.INTENDED_TAB, "plan");
  });

  it("uses the same incomplete-plan import destination as cold start", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === STORAGE_KEYS.ONBOARDING_COMPLETED ? "true" : "false");
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).toHaveBeenCalledWith("/screens/welcome/plan-import-option");
  });

  it("resumes an owned draft using the shared entry policy", async () => {
    const access = { accountId: "auth0|account-a", assertCurrent: jest.fn() };
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => key === STORAGE_KEYS.ONBOARDING_COMPLETED ? "true" : "false");
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(access);
    jest.mocked(loadOwnedBasicPlanDraft).mockResolvedValue({ status: "ready", record: { ...createEmptyBasicPlanRecord(), draft: createEmptyBasicPlanDraft("session-a") } });
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(grantBasicPlanReauthentication).not.toHaveBeenCalled();
  });

  it("grants a Basic Plan reauthentication only after successful explicit OTP verification", async () => {
    const access = { accountId: "auth0|account-a", assertCurrent: jest.fn() };
    mockParams.returnTo = "basic-plan";
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(access);
    render(<OTPVerificationScreen />);
    expect(grantBasicPlanReauthentication).not.toHaveBeenCalled();
    await submitCode();
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
    expect(grantBasicPlanReauthentication).toHaveBeenCalledWith(access);
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });

  it("keeps the OTP grant bound to its account while device registration is pending", async () => {
    let active = true;
    const access = { accountId: "auth0|account-a", assertCurrent: jest.fn(() => { if (!active) throw new Error("session changed"); }) };
    const registration = deferred<boolean>();
    mockParams.returnTo = "basic-plan";
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(access);
    jest.mocked(ensureDeviceCredential).mockReturnValue(registration.promise);
    jest.mocked(grantBasicPlanReauthentication).mockImplementation(value => value.assertCurrent());
    render(<OTPVerificationScreen />);
    pasteCode();
    await act(async () => { fireEvent.press(screen.getByTestId("verify-button")); });
    expect(getCurrentBasicPlanAccess).toHaveBeenCalledTimes(1);
    active = false;
    await act(async () => { registration.resolve(true); });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockShowError).toHaveBeenCalledWith(entryCopy.en.error);
    jest.mocked(grantBasicPlanReauthentication).mockImplementation(() => {});
  });

  it("does not grant access for a failed Basic Plan OTP", async () => {
    mockParams.returnTo = "basic-plan";
    mockVerifyCode.mockResolvedValue(false);
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(grantBasicPlanReauthentication).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("retries an entry read failure without verifying the already-used OTP again", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("Storage unavailable"));
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockShowError).toHaveBeenCalledWith(entryCopy.en.error);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(codeValues()).toEqual(["1", "2", "3", "4", "5", "6"]);
    await act(async () => { fireEvent.press(screen.getByTestId("verify-button")); });
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("main");
  });

  it("does not route after logout/account change while device credential work is pending", async () => {
    const registration = deferred<boolean>();
    jest.mocked(ensureDeviceCredential).mockReturnValue(registration.promise);
    render(<OTPVerificationScreen />);
    pasteCode();
    await act(async () => { fireEvent.press(screen.getByTestId("verify-button")); });
    const end = beginBasicPlanAccessTransition();
    end();
    await act(async () => { registration.resolve(true); });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockShowError).toHaveBeenCalledWith(entryCopy.en.error);
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });

  it("does not route after logout/account change during entry flag reads", async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return "true";
    });
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockShowError).toHaveBeenCalledWith(entryCopy.en.error);
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
  });

  it("rejects the retained OTP routing proof on retry after logout/account change", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("storage unavailable"));
    render(<OTPVerificationScreen />);
    await submitCode();
    const end = beginBasicPlanAccessTransition();
    end();
    await act(async () => { fireEvent.press(screen.getByTestId("verify-button")); });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockVerifyCode).toHaveBeenCalledTimes(1);
    expect(ensureDeviceCredential).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenLastCalledWith(entryCopy.en.error);
  });

  it("clears a stale proof on resend and accepts a newly verified OTP session", async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("storage unavailable"));
    render(<OTPVerificationScreen />);
    await submitCode();
    const end = beginBasicPlanAccessTransition();
    end();
    expireCooldown();
    await act(async () => { fireEvent.press(screen.getByTestId("resend-button")); });
    await submitCode();
    expect(mockVerifyCode).toHaveBeenCalledTimes(2);
    expect(mockReplace).toHaveBeenCalledWith("main");
  });

  it("accepts the normal verification transition completed before routing begins", async () => {
    mockVerifyCode.mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return true;
    });
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).toHaveBeenCalledWith("main");
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it("does not treat private-view capability invalidation as logout during credential work", async () => {
    jest.mocked(ensureDeviceCredential).mockImplementation(async () => {
      invalidateBasicPlanAccess();
      return true;
    });
    render(<OTPVerificationScreen />);
    await submitCode();
    expect(mockReplace).toHaveBeenCalledWith("main");
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it("counts down for 60 seconds before allowing a resend", () => {
    render(<OTPVerificationScreen />);
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(screen.getByText(translations.en.requestNewIn.replace("{seconds}", "30"))).toBeTruthy();
    expect(screen.getByTestId("resend-button")).toBeDisabled();
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(screen.getByText(translations.en.requestNewNow)).toBeTruthy();
    expect(screen.getByTestId("resend-button")).toBeEnabled();
    expect(requestSmsCode).not.toHaveBeenCalled();
  });

  it("resends the same phone, clears the code, and restarts the cooldown", async () => {
    render(<OTPVerificationScreen />);
    pasteCode();
    expireCooldown();
    await act(async () => { fireEvent.press(screen.getByTestId("resend-button")); });
    expect(requestSmsCode).toHaveBeenCalledWith("+14155550101");
    expect(codeValues()).toEqual(["", "", "", "", "", ""]);
    expect(screen.getByText(translations.en.requestNewIn.replace("{seconds}", "60"))).toBeTruthy();
    expect(screen.getByTestId("resend-button")).toBeDisabled();
    expect(mockShowSuccess).toHaveBeenCalledWith(translations.en.newCodeSent);
  });

  it("allows a resend retry immediately after a failed request", async () => {
    jest.mocked(requestSmsCode).mockRejectedValueOnce(new Error("SMS unavailable"));
    render(<OTPVerificationScreen />);
    expireCooldown();
    await act(async () => { fireEvent.press(screen.getByTestId("resend-button")); });
    expect(mockShowError).toHaveBeenCalledWith(translations.en.resendError);
    expect(screen.getByTestId("resend-button")).toBeEnabled();
    await act(async () => { fireEvent.press(screen.getByTestId("resend-button")); });
    expect(requestSmsCode).toHaveBeenCalledTimes(2);
    expect(mockShowSuccess).toHaveBeenCalledTimes(1);
  });

  it("guards duplicate resends and verification while a resend is pending", async () => {
    const pending = deferred<boolean>();
    jest.mocked(requestSmsCode).mockReturnValue(pending.promise);
    render(<OTPVerificationScreen />);
    pasteCode();
    expireCooldown();
    const resend = actionHandler("resend-button");
    const verify = actionHandler("verify-button");
    act(() => { resend(); resend(); verify(); });
    expect(requestSmsCode).toHaveBeenCalledTimes(1);
    expect(mockVerifyCode).not.toHaveBeenCalled();
    expect(screen.getByTestId("otp-code-input").props.editable).toBe(false);
    await act(async () => { pending.resolve(true); });
  });

  it("cleans up the mount countdown on unmount", () => {
    const intervalSpy = jest.spyOn(global, "setInterval");
    const clearIntervalSpy = jest.spyOn(global, "clearInterval");
    const { unmount } = render(<OTPVerificationScreen />);
    const interval = intervalSpy.mock.results[0].value;
    unmount();
    expect(clearIntervalSpy).toHaveBeenCalledWith(interval);
    intervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  });

  it("cleans up restarted resend timers and ignores a response after unmount", async () => {
    const pending = deferred<boolean>();
    jest.mocked(requestSmsCode).mockReturnValue(pending.promise);
    const intervalSpy = jest.spyOn(global, "setInterval");
    const clearIntervalSpy = jest.spyOn(global, "clearInterval");
    const { unmount } = render(<OTPVerificationScreen />);
    expireCooldown();
    fireEvent.press(screen.getByTestId("resend-button"));
    const restartedInterval = intervalSpy.mock.results[intervalSpy.mock.results.length - 1].value;
    unmount();
    expect(clearIntervalSpy).toHaveBeenCalledWith(restartedInterval);
    await act(async () => { pending.resolve(true); });
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
    intervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  });

  it("does not navigate after verification completes on an unmounted screen", async () => {
    const pending = deferred<boolean>();
    mockVerifyCode.mockReturnValue(pending.promise);
    const { unmount } = render(<OTPVerificationScreen />);
    pasteCode();
    fireEvent.press(screen.getByTestId("verify-button"));
    unmount();
    await act(async () => { pending.resolve(true); });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps the six digits left to right while translating Arabic labels and errors", async () => {
    mockLanguage = "ar";
    mockVerifyCode.mockResolvedValue(false);
    render(<OTPVerificationScreen />);
    const firstDigit = screen.getByLabelText(translations.ar.codeLabel);
    expect(StyleSheet.flatten(firstDigit.props.style)).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
    let ancestor = firstDigit.parent;
    while (ancestor && StyleSheet.flatten(ancestor.props.style)?.direction !== "ltr") ancestor = ancestor.parent;
    expect(StyleSheet.flatten(ancestor?.props.style)).toMatchObject({ direction: "ltr" });
    await submitCode();
    expect(mockShowError).toHaveBeenCalledWith(translations.ar.verifyError);
  });

  it("returns to the phone form using the account back button", () => {
    render(<OTPVerificationScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
