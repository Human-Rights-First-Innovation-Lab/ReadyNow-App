import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beginBasicPlanAccessTransition } from "../../lib/plan/basic-plan-access-fence";
import Index from "../index";
import { resolveStoredPlanEntry } from "../../lib/plan/plan-entry-store";
import copy from "../translations/plan-entry.json";

const mockReplace = jest.fn();
const mockCheckAuthStatus = jest.fn();
let mockIsLoading = false;
let mockIsLoggedIn = false;
let mockLanguage = "en";

jest.mock("../../global.css", () => ({}));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace }) }));
jest.mock("../utils/use-auth", () => ({ useAuth: () => ({ isLoading: mockIsLoading, isLoggedIn: mockIsLoggedIn, checkAuthStatus: mockCheckAuthStatus }) }));
jest.mock("../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: mockLanguage } }) }));
jest.mock("../../lib/plan/plan-entry-store", () => ({ resolveStoredPlanEntry: jest.fn() }));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockIsLoading = false;
  mockIsLoggedIn = false;
  mockLanguage = "en";
  mockCheckAuthStatus.mockReset().mockResolvedValue(false);
  jest.mocked(resolveStoredPlanEntry).mockReset().mockResolvedValue("/screens/welcome/welcome");
});

describe("startup authentication and shared entry", () => {
  it("waits for AuthProvider initial loading to finish", async () => {
    mockIsLoading = true;
    const { rerender } = render(<Index />);
    expect(screen.getByTestId("startup-loading")).toBeTruthy();
    expect(mockCheckAuthStatus).not.toHaveBeenCalled();
    mockIsLoading = false;
    rerender(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/welcome/welcome"));
  });

  it.each([[true, false], [false, true]])("uses awaited auth %s instead of captured context %s", async (actual, captured) => {
    mockIsLoggedIn = captured;
    mockCheckAuthStatus.mockResolvedValue(actual);
    render(<Index />);
    await waitFor(() => expect(resolveStoredPlanEntry).toHaveBeenCalledWith({ authenticated: actual }));
    expect(mockCheckAuthStatus).toHaveBeenCalledTimes(1);
  });

  it("uses the shared resolver's destination without reading saved messages", async () => {
    mockCheckAuthStatus.mockResolvedValue(true);
    jest.mocked(resolveStoredPlanEntry).mockResolvedValue("/screens/emergency-plan/basic");
    render(<Index />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/screens/emergency-plan/basic"));
  });

  it("does not start duplicate work while authentication updates its loading state", async () => {
    const authentication = deferred<boolean>();
    mockCheckAuthStatus.mockReturnValue(authentication.promise);
    const { rerender } = render(<Index />);
    mockIsLoading = true;
    rerender(<Index />);
    mockIsLoading = false;
    rerender(<Index />);
    await act(async () => { authentication.resolve(true); });
    expect(mockCheckAuthStatus).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    rerender(<Index />);
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("offers a visible retry on storage failure without navigating to new-user setup", async () => {
    mockCheckAuthStatus.mockResolvedValue(true);
    jest.mocked(resolveStoredPlanEntry).mockRejectedValueOnce(new Error("unreadable flags"));
    render(<Index />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.error));
    expect(mockReplace).not.toHaveBeenCalled();
    jest.mocked(resolveStoredPlanEntry).mockResolvedValue("main");
    fireEvent.press(screen.getByRole("button", { name: copy.en.retry }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("main"));
    expect(mockCheckAuthStatus).toHaveBeenCalledTimes(2);
  });

  it("rejects an auth check result that crosses a logout/account transition", async () => {
    const authentication = deferred<boolean>();
    mockCheckAuthStatus.mockReturnValue(authentication.promise);
    render(<Index />);
    const end = beginBasicPlanAccessTransition();
    end();
    await act(async () => { authentication.resolve(true); });
    expect(resolveStoredPlanEntry).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(copy.en.error);
  });

  it("rejects navigation after a session transition at the end of entry resolution", async () => {
    jest.mocked(resolveStoredPlanEntry).mockImplementation(async () => {
      const end = beginBasicPlanAccessTransition();
      end();
      return "main";
    });
    render(<Index />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.error));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("offers retry when the auth status check throws", async () => {
    mockCheckAuthStatus.mockRejectedValue(new Error("secure storage unavailable"));
    render(<Index />);
    await waitFor(() => expect(screen.getByRole("button", { name: copy.en.retry })).toBeTruthy());
    expect(resolveStoredPlanEntry).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("does not navigate or update recovery UI after unmount", async () => {
    const authentication = deferred<boolean>();
    mockCheckAuthStatus.mockReturnValue(authentication.promise);
    const { unmount } = render(<Index />);
    unmount();
    await act(async () => { authentication.resolve(true); });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each(Object.keys(copy) as (keyof typeof copy)[])("localizes recovery and retry in %s", async language => {
    mockLanguage = language;
    jest.mocked(resolveStoredPlanEntry).mockRejectedValue(new Error("storage unavailable"));
    render(<Index />);
    await waitFor(() => expect(screen.getByText(copy[language].error)).toBeTruthy());
    expect(screen.getByRole("button", { name: copy[language].retry })).toBeTruthy();
  });
});
