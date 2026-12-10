import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import CrashReportingConsentPage from "../crash-reporting";
import { setCrashReportingConsent } from "../../../utils/crash-reporting";

const mockReplace = jest.fn();
let mockNext: string | string[] | undefined;
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useLocalSearchParams: () => ({ next: mockNext }),
  Stack: { Screen: () => null },
}));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../../translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("../../../utils/crash-reporting", () => ({ setCrashReportingConsent: jest.fn() }));
jest.mock("../../../components/Button", () => ({ __esModule: true, default: ({ text, onPress }: { text: string; onPress: () => void }) => {
  const { Pressable, Text } = jest.requireActual("react-native");
  return <Pressable onPress={onPress}><Text>{text}</Text></Pressable>;
} }));

beforeEach(() => {
  jest.clearAllMocks();
  mockNext = undefined;
  jest.mocked(setCrashReportingConsent).mockReset().mockResolvedValue(undefined);
});

describe("crash consent continuation", () => {
  it.each([
    ["main", "main"],
    ["/screens/emergency-plan/basic", "/screens/emergency-plan/basic"],
    ["/screens/welcome/plan-import-option", "/screens/welcome/plan-import-option"],
    ["screens/welcome/beforeyoustart1", "/screens/emergency-plan"],
    ["https://example.com", "main"],
    ["/settings", "main"],
    [["/screens/emergency-plan/basic", "/settings"], "/screens/emergency-plan/basic"],
    [undefined, "main"],
  ])("continues only to an allowlisted destination %j", async (next, destination) => {
    mockNext = next;
    render(<CrashReportingConsentPage />);
    await act(async () => { fireEvent.press(screen.getByText("decline")); });
    expect(setCrashReportingConsent).toHaveBeenCalledWith(false);
    expect(mockReplace).toHaveBeenCalledWith(destination);
  });

  it("preserves a successful opt-in and continues", async () => {
    mockNext = "/screens/emergency-plan/basic";
    render(<CrashReportingConsentPage />);
    await act(async () => { fireEvent.press(screen.getByText("accept")); });
    expect(setCrashReportingConsent).toHaveBeenCalledWith(true);
    expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic");
  });

  it("still continues safely if consent persistence fails", async () => {
    jest.mocked(setCrashReportingConsent).mockRejectedValue(new Error("secure storage unavailable"));
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<CrashReportingConsentPage />);
      await act(async () => { fireEvent.press(screen.getByText("decline")); });
      expect(mockReplace).toHaveBeenCalledWith("main");
    } finally { error.mockRestore(); }
  });
});
