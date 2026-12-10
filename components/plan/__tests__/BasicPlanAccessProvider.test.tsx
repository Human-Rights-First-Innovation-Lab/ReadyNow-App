import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AppState, Text, TextInput, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { BasicPlanAccessProvider, useBasicPlanAccess } from "../BasicPlanAccessProvider";
import { authenticateWithDeviceLock } from "../../../app/utils/encryption-utils";
import { getCurrentBasicPlanAccess, hasBasicPlanReauthentication, invalidateBasicPlanAccess } from "../../../lib/plan/basic-plan-access";
import { loadOwnedBasicPlanDraft, beginOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../../../lib/plan/owned-basic-plan-store";
import type { BasicPlanAccess } from "../../../lib/plan/owned-basic-plan-store";
import { createEmptyBasicPlanDraft, createEmptyBasicPlanRecord } from "../../../lib/plan/basic-plan-draft";
import { SensitiveContentPrivacyContext } from "../../ui/SensitiveContentPrivacy";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
let mockAuth = { isLoading: false, isLoggedIn: true, user: { userId: "auth0|a" } as { userId: string } | null };
let mockAppStateListener: (state: string) => void;
let mockRemoveListener: jest.Mock;
let mockCurrentState = "active";
let mockEpoch = 0;
let mockFocused = true;

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ reauthenticated: "true", accountId: "auth0|a" }),
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(() => mockFocused ? effect() : undefined, [effect, mockFocused]),
}));
jest.mock("../../../app/utils/use-auth", () => ({ useAuth: () => mockAuth }));
jest.mock("../../../app/utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../../app/translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("expo-local-authentication", () => ({ getEnrolledLevelAsync: jest.fn(), SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC: 2 } }));
jest.mock("../../../app/utils/encryption-utils", () => ({ authenticateWithDeviceLock: jest.fn() }));
jest.mock("../../../lib/plan/basic-plan-access", () => ({
  BasicPlanSessionError: class extends Error {},
  getCurrentBasicPlanAccess: jest.fn(),
  hasBasicPlanReauthentication: jest.fn(),
  invalidateBasicPlanAccess: jest.fn(),
}));
jest.mock("../../../lib/plan/owned-basic-plan-store", () => ({ loadOwnedBasicPlanDraft: jest.fn(), beginOwnedBasicPlanDraft: jest.fn(), saveOwnedBasicPlanDraft: jest.fn() }));
jest.mock("../../ui", () => ({ ActionButton: jest.requireActual("../../ui/ActionButton").ActionButton, readyTheme: { colors: { primary: "#5B65E9" } } }));
jest.mock("../BasicPlanShell", () => ({ BasicPlanShell: ({ children, footer, onNavigate }: { children: React.ReactNode; footer?: React.ReactNode; onNavigate: (tab: string) => void }) => {
  const { View, Pressable, Text } = jest.requireActual("react-native");
  return <View>{children}{footer}{["alert", "plan", "faq", "settings"].map(tab => <Pressable key={tab} testID={`navigate-${tab}`} onPress={() => onNavigate(tab)}><Text>{tab}</Text></Pressable>)}</View>;
} }));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

const makeAccess = (accountId = "auth0|a"): BasicPlanAccess => {
  const epoch = mockEpoch;
  return { accountId, assertCurrent: jest.fn(() => { if (epoch !== mockEpoch) throw new Error("session invalidated"); }) };
};

function Questionnaire() {
  const { result } = useBasicPlanAccess();
  return <Text testID="questionnaire">{result.status === "ready" ? result.record.draft?.values.owner.firstName : result.status}</Text>;
}
const mount = () => render(<BasicPlanAccessProvider><Questionnaire /></BasicPlanAccessProvider>);
const changeAppState = async (next: string) => { await act(async () => { mockCurrentState = next; mockAppStateListener(next); }); };

beforeEach(() => {
  jest.clearAllMocks();
  mockCurrentState = "active";
  mockEpoch = 0;
  mockFocused = true;
  mockAuth = { isLoading: false, isLoggedIn: true, user: { userId: "auth0|a" } };
  mockRemoveListener = jest.fn();
  Object.defineProperty(AppState, "currentState", { configurable: true, get: () => mockCurrentState });
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    mockAppStateListener = listener as (state: string) => void;
    return { remove: mockRemoveListener };
  });
  jest.mocked(invalidateBasicPlanAccess).mockImplementation(() => { mockEpoch++; });
  jest.mocked(getCurrentBasicPlanAccess).mockReset().mockImplementation(async () => makeAccess(mockAuth.user?.userId));
  jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockReset().mockResolvedValue(2);
  jest.mocked(authenticateWithDeviceLock).mockReset().mockResolvedValue(true);
  jest.mocked(hasBasicPlanReauthentication).mockReset().mockReturnValue(false);
  const draft = createEmptyBasicPlanDraft("session-a");
  draft.values.owner.firstName = "Private owner name";
  jest.mocked(loadOwnedBasicPlanDraft).mockReset().mockResolvedValue({ status: "ready", record: { ...createEmptyBasicPlanRecord(), ownerAccountId: "auth0|a", draft } });
});

afterEach(() => { jest.restoreAllMocks(); });

describe("protected Basic Plan provider", () => {
  it("does not render children or read a draft until native session and device unlock both succeed", async () => {
    const session = deferred<BasicPlanAccess>();
    const unlock = deferred<boolean>();
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(session.promise);
    jest.mocked(authenticateWithDeviceLock).mockReturnValue(unlock.promise);
    mount();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    await act(async () => { session.resolve(makeAccess()); });
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1);
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    await act(async () => { unlock.resolve(true); });
    expect(screen.getByTestId("questionnaire")).toHaveTextContent("Private owner name");
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("waits while AuthProvider is still loading", async () => {
    mockAuth.isLoading = true;
    const { rerender } = mount();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    mockAuth = { ...mockAuth, isLoading: false };
    rerender(<BasicPlanAccessProvider><Questionnaire /></BasicPlanAccessProvider>);
    await waitFor(() => expect(screen.getByTestId("questionnaire")).toBeTruthy());
  });

  it.each([false, null])("redirects missing authenticated identity %s before any owned read", async user => {
    mockAuth = { isLoading: false, isLoggedIn: user !== false, user: null };
    mount();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } }));
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each(["denied", "canceled", "rejected"])("keeps protected contents hidden after %s device unlock", async reason => {
    if (reason === "rejected") jest.mocked(authenticateWithDeviceLock).mockRejectedValue(new Error("native unlock failed"));
    else jest.mocked(authenticateWithDeviceLock).mockResolvedValue(false);
    mount();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("draftBlockedBody"));
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    jest.mocked(authenticateWithDeviceLock).mockResolvedValue(true);
    fireEvent.press(screen.getByRole("button", { name: "retry" }));
    await waitFor(() => expect(screen.getByTestId("questionnaire")).toBeTruthy());
  });

  it("does not accept a query parameter as reauthentication on a device with no lock", async () => {
    jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(0);
    mount();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } }));
    expect(hasBasicPlanReauthentication).toHaveBeenCalledTimes(1);
    expect(authenticateWithDeviceLock).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
  });

  it("accepts a current OTP grant on a device with no lock", async () => {
    jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(0);
    jest.mocked(hasBasicPlanReauthentication).mockReturnValue(true);
    mount();
    await waitFor(() => expect(screen.getByTestId("questionnaire")).toBeTruthy());
    expect(authenticateWithDeviceLock).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
  });

  it("rejects a native account that differs from the auth context", async () => {
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValue(makeAccess("auth0|other"));
    mount();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: "/phone-auth", params: { returnTo: "basic-plan" } }));
    expect(LocalAuthentication.getEnrolledLevelAsync).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each(["logout", "loading", "account-switch"])("hides revealed questionnaire immediately on %s", async transition => {
    const { rerender } = mount();
    await waitFor(() => expect(screen.getByText("Private owner name")).toBeTruthy());
    const oldAccess = jest.mocked(loadOwnedBasicPlanDraft).mock.calls[0][0];
    const nextSession = deferred<BasicPlanAccess>();
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(nextSession.promise);
    mockAuth = transition === "logout" ? { ...mockAuth, isLoggedIn: false, user: null }
      : transition === "loading" ? { ...mockAuth, isLoading: true }
      : { ...mockAuth, user: { userId: "auth0|other" } };
    rerender(<BasicPlanAccessProvider><Questionnaire /></BasicPlanAccessProvider>);
    expect(screen.queryByText("Private owner name")).toBeNull();
    expect(() => oldAccess.assertCurrent()).toThrow();
    expect(invalidateBasicPlanAccess).toHaveBeenCalled();
  });

  it("discards a pending owned read after the account changes", async () => {
    const read = deferred<Awaited<ReturnType<typeof loadOwnedBasicPlanDraft>>>();
    jest.mocked(loadOwnedBasicPlanDraft).mockReturnValue(read.promise);
    const { rerender } = mount();
    await waitFor(() => expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1));
    const pendingNextAccess = deferred<BasicPlanAccess>();
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(pendingNextAccess.promise);
    mockAuth = { ...mockAuth, user: { userId: "auth0|other" } };
    rerender(<BasicPlanAccessProvider><Questionnaire /></BasicPlanAccessProvider>);
    await act(async () => { read.resolve({ status: "ready", record: { ...createEmptyBasicPlanRecord(), draft: createEmptyBasicPlanDraft("late-foreign-session") } }); });
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
  });

  it("hides and revokes on background, then rechecks native session and unlock before resume", async () => {
    mount();
    await waitFor(() => expect(screen.getByText("Private owner name")).toBeTruthy());
    const oldAccess = jest.mocked(loadOwnedBasicPlanDraft).mock.calls[0][0];
    await changeAppState("background");
    expect(screen.queryByText("Private owner name")).toBeNull();
    expect(() => oldAccess.assertCurrent()).toThrow();
    const unlock = deferred<boolean>();
    jest.mocked(authenticateWithDeviceLock).mockReturnValue(unlock.promise);
    await changeAppState("active");
    expect(getCurrentBasicPlanAccess).toHaveBeenCalledTimes(2);
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(2);
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    await act(async () => { unlock.resolve(true); });
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Private owner name")).toBeTruthy();
  });

  it("does not reveal or read after background invalidates a pending unlock", async () => {
    const unlock = deferred<boolean>();
    jest.mocked(authenticateWithDeviceLock).mockReturnValue(unlock.promise);
    mount();
    await waitFor(() => expect(authenticateWithDeviceLock).toHaveBeenCalled());
    await changeAppState("background");
    await act(async () => { unlock.resolve(true); });
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
  });

  it("invalidates an inactive transition before a native prompt begins", async () => {
    const session = deferred<BasicPlanAccess>();
    const access = makeAccess();
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(session.promise);
    mount();
    await changeAppState("inactive");
    await act(async () => { session.resolve(access); });
    expect(authenticateWithDeviceLock).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    expect(invalidateBasicPlanAccess).toHaveBeenCalled();
  });

  it("does not inspect a questionnaire while initially inactive", () => {
    mockCurrentState = "inactive";
    mount();
    expect(getCurrentBasicPlanAccess).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("allows only the current native prompt's transient inactive/active pair", async () => {
    const unlock = deferred<boolean>();
    jest.mocked(authenticateWithDeviceLock).mockReturnValue(unlock.promise);
    mount();
    await waitFor(() => expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1));
    await changeAppState("inactive");
    await changeAppState("active");
    expect(invalidateBasicPlanAccess).not.toHaveBeenCalled();
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    await act(async () => { unlock.resolve(true); });
    expect(screen.getByText("Private owner name")).toBeTruthy();
  });

  it("waits for active after native unlock resolves without reading or revealing in the inactive interval", async () => {
    const unlock = deferred<boolean>();
    jest.mocked(authenticateWithDeviceLock).mockReturnValue(unlock.promise);
    mount();
    await waitFor(() => expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1));
    await changeAppState("inactive");
    await act(async () => { unlock.resolve(true); });
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    await changeAppState("active");
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1);
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Private owner name")).toBeTruthy();
  });

  it("cancels a foreground waiter on background and admits only a new unlock after resume", async () => {
    const access = makeAccess();
    const unlock = deferred<boolean>();
    jest.mocked(getCurrentBasicPlanAccess).mockResolvedValueOnce(access);
    jest.mocked(authenticateWithDeviceLock).mockReturnValueOnce(unlock.promise);
    mount();
    await waitFor(() => expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1));
    await changeAppState("inactive");
    await act(async () => { unlock.resolve(true); });
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    const assertionsBeforeCancel = jest.mocked(access.assertCurrent).mock.calls.length;
    await changeAppState("background");
    expect(jest.mocked(access.assertCurrent).mock.calls.length).toBeGreaterThan(assertionsBeforeCancel);
    expect(() => access.assertCurrent()).toThrow();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    await changeAppState("active");
    expect(getCurrentBasicPlanAccess).toHaveBeenCalledTimes(2);
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(2);
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Private owner name")).toBeTruthy();
  });

  it("keeps session/read errors generic and does not create a replacement draft", async () => {
    jest.mocked(loadOwnedBasicPlanDraft).mockRejectedValue(new Error("Foreign private draft contents"));
    mount();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("draftBlockedBody"));
    expect(screen.queryByText(/Foreign private/)).toBeNull();
    expect(screen.queryByTestId("questionnaire")).toBeNull();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each(["alert", "plan", "faq", "settings"])("keeps %s navigation available while the questionnaire stays protected", async tab => {
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(deferred<BasicPlanAccess>().promise);
    mount();
    fireEvent.press(screen.getByTestId(`navigate-${tab}`));
    expect(mockReplace).toHaveBeenCalledWith(tab === "alert" || tab === "plan" ? "/screens/emergency-plan"
      : { pathname: "/main", params: { tab, fromBasicPlan: "true" } });
    expect(loadOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("cleans up and revokes on leaving the protected route", async () => {
    const { unmount } = mount();
    await waitFor(() => expect(screen.getByTestId("questionnaire")).toBeTruthy());
    const oldAccess = jest.mocked(loadOwnedBasicPlanDraft).mock.calls[0][0];
    unmount();
    expect(mockRemoveListener).toHaveBeenCalled();
    expect(() => oldAccess.assertCurrent()).toThrow();
  });
});

describe("known native contact interactions under the privacy cover", () => {
  function mountInteraction() {
    let context: ReturnType<typeof useBasicPlanAccess> | undefined;
    let privacy: React.ContextType<typeof SensitiveContentPrivacyContext> = { covered: false };
    const mounted = jest.fn();
    const unmounted = jest.fn();
    function EditableQuestionnaire() {
      context = useBasicPlanAccess();
      privacy = React.useContext(SensitiveContentPrivacyContext);
      const [text, setText] = React.useState("Private unsaved text");
      React.useEffect(() => { mounted(); return () => { unmounted(); }; }, []);
      return <View testID="editable-questionnaire">
        <Text testID="editable-account">{context.access.accountId}</Text>
        <TextInput testID="unsaved-input" value={text} onChangeText={setText} />
      </View>;
    }
    const content = <BasicPlanAccessProvider><EditableQuestionnaire /></BasicPlanAccessProvider>;
    const view = render(content);
    return { ...view, mounted, unmounted,
      privacy: () => privacy,
      context: () => { if (!context) throw new Error("Questionnaire not admitted"); return context; },
      rerenderProvider: () => view.rerender(<BasicPlanAccessProvider><EditableQuestionnaire /></BasicPlanAccessProvider>),
    };
  }

  it("keeps unsaved mounted form state under an inaccessible cover during a known picker interval", async () => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    fireEvent.changeText(screen.getByTestId("unsaved-input"), "Exact unsaved message\nرسالة");
    const native = deferred<string>();
    let nativeGuard!: () => void;
    const result = view.context().withNativeInteraction(async guard => { nativeGuard = guard; return native.promise; });
    await changeAppState("inactive");
    expect(screen.getByTestId("basic-plan-privacy-cover")).toBeTruthy();
    expect(view.privacy()).toEqual({ covered: true, label: "loading" });
    expect(view.mounted).toHaveBeenCalledTimes(1);
    expect(view.unmounted).not.toHaveBeenCalled();
    expect(screen.getByTestId("unsaved-input", { includeHiddenElements: true }).props.value).toBe("Exact unsaved message\nرسالة");
    let hidden = screen.getByTestId("editable-questionnaire", { includeHiddenElements: true }).parent;
    while (hidden && hidden.props.accessibilityElementsHidden === undefined) hidden = hidden.parent;
    expect(hidden?.props.pointerEvents).toBe("none");
    expect(hidden?.props.accessibilityElementsHidden).toBe(true);
    expect(hidden?.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(hidden?.props.style.opacity).toBe(0);
    expect(() => view.context().access.assertCurrent()).toThrow();
    expect(() => {
      const access = view.context().access;
      access.assertCurrent();
      void saveOwnedBasicPlanDraft(access, createEmptyBasicPlanDraft("inactive-write"), 0);
    }).toThrow();
    expect(() => nativeGuard()).not.toThrow();
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    await changeAppState("active");
    await act(async () => { native.resolve("Native result"); await result; });
    expect(screen.queryByTestId("basic-plan-privacy-cover")).toBeNull();
    expect(view.privacy()).toEqual({ covered: false, label: "loading" });
    expect(screen.getByTestId("unsaved-input").props.value).toBe("Exact unsaved message\nرسالة");
    expect(view.mounted).toHaveBeenCalledTimes(1);
    expect(view.unmounted).not.toHaveBeenCalled();
    expect(() => view.context().access.assertCurrent()).not.toThrow();
  });

  it("does not return native results before foreground or read again while covered", async () => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    const native = deferred<string>();
    const returned = jest.fn();
    const result = view.context().withNativeInteraction(async () => native.promise).then(returned);
    await changeAppState("inactive");
    await act(async () => { native.resolve("Private imported result"); });
    expect(returned).not.toHaveBeenCalled();
    expect(screen.getByTestId("basic-plan-privacy-cover")).toBeTruthy();
    expect(() => view.context().access.assertCurrent()).toThrow();
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    await changeAppState("active");
    await act(async () => { await result; });
    expect(returned).toHaveBeenCalledWith("Private imported result");
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(1);
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
  });

  it("rejects competing native leases and can start a later interaction after success", async () => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    const native = deferred<string>();
    const first = view.context().withNativeInteraction(async () => native.promise);
    const competingOperation = jest.fn(async () => "Forbidden competing result");
    await expect(view.context().withNativeInteraction(competingOperation)).rejects.toThrow();
    expect(competingOperation).not.toHaveBeenCalled();
    await act(async () => { native.resolve("First result"); await first; });
    await act(async () => { await expect(view.context().withNativeInteraction(async () => "Later result")).resolves.toBe("Later result"); });
  });

  it("releases the lease after an operation error so a later picker can recover", async () => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    await act(async () => {
      await expect(view.context().withNativeInteraction(async () => { throw new Error("Synthetic native failure"); })).rejects.toThrow("Synthetic native failure");
    });
    await act(async () => { await expect(view.context().withNativeInteraction(async () => "Recovered result")).resolves.toBe("Recovered result"); });
    expect(view.mounted).toHaveBeenCalledTimes(1);
    expect(view.unmounted).not.toHaveBeenCalled();
    expect(screen.queryByTestId("basic-plan-privacy-cover")).toBeNull();
  });

  it("retains the covered form until foreground even when the native operation rejects early", async () => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    fireEvent.changeText(screen.getByTestId("unsaved-input"), "Retained after native error");
    let reject!: (error: Error) => void;
    const native = new Promise<string>((_resolve, failed) => { reject = failed; });
    const rejected = jest.fn();
    const result = view.context().withNativeInteraction(async () => native).then(() => undefined, rejected);
    await changeAppState("inactive");
    await act(async () => { reject(new Error("Synthetic native failure")); });
    view.rerenderProvider();
    expect(view.unmounted).not.toHaveBeenCalled();
    expect(screen.getByTestId("basic-plan-privacy-cover")).toBeTruthy();
    expect(rejected).not.toHaveBeenCalled();
    await changeAppState("active");
    await act(async () => { await result; });
    expect(rejected).toHaveBeenCalledWith(new Error("Synthetic native failure"));
    expect(screen.getByTestId("unsaved-input").props.value).toBe("Retained after native error");
    expect(view.mounted).toHaveBeenCalledTimes(1);
    await act(async () => { await expect(view.context().withNativeInteraction(async () => "Recovered result")).resolves.toBe("Recovered result"); });
  });

  it.each(["pending-native", "waiting-for-foreground"])("fully revokes a %s picker on real background and requires a fresh unlock", async stage => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    const oldAccess = view.context().access;
    const native = deferred<string>();
    const returned = jest.fn();
    let interactionGuard!: () => void;
    const result = view.context().withNativeInteraction(async guard => { interactionGuard = guard; return native.promise; }).then(returned, error => error);
    await changeAppState("inactive");
    if (stage === "waiting-for-foreground") await act(async () => { native.resolve("Old private result"); });
    await changeAppState("background");
    expect(screen.queryByTestId("editable-questionnaire", { includeHiddenElements: true })).toBeNull();
    expect(view.unmounted).toHaveBeenCalledTimes(1);
    expect(() => oldAccess.assertCurrent()).toThrow();
    expect(() => interactionGuard()).toThrow();
    await act(async () => { native.resolve("Old private result"); });
    expect(await result).toBeInstanceOf(Error);
    expect(returned).not.toHaveBeenCalled();
    await changeAppState("active");
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    expect(authenticateWithDeviceLock).toHaveBeenCalledTimes(2);
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(2);
    expect(() => oldAccess.assertCurrent()).toThrow();
    await act(async () => { await expect(view.context().withNativeInteraction(async () => "Fresh result")).resolves.toBe("Fresh result"); });
  });

  it.each(["logout", "loading", "account-switch", "blur"])("discards a native result after %s without exposing the old form", async transition => {
    const view = mountInteraction();
    await waitFor(() => expect(screen.getByTestId("unsaved-input")).toBeTruthy());
    const oldAccess = view.context().access;
    const native = deferred<string>();
    const returned = jest.fn();
    const result = view.context().withNativeInteraction(async () => native.promise).then(returned, error => error);
    await changeAppState("inactive");
    jest.mocked(getCurrentBasicPlanAccess).mockReturnValue(deferred<BasicPlanAccess>().promise);
    if (transition === "logout") mockAuth = { isLoading: false, isLoggedIn: false, user: null };
    if (transition === "loading") mockAuth = { ...mockAuth, isLoading: true };
    if (transition === "account-switch") mockAuth = { ...mockAuth, user: { userId: "auth0|other" } };
    if (transition === "blur") mockFocused = false;
    view.rerenderProvider();
    expect(screen.queryByTestId("editable-questionnaire", { includeHiddenElements: true })).toBeNull();
    expect(() => oldAccess.assertCurrent()).toThrow();
    await act(async () => { native.resolve("Old owner contact result"); });
    expect(await result).toBeInstanceOf(Error);
    expect(returned).not.toHaveBeenCalled();
    expect(loadOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });
});
