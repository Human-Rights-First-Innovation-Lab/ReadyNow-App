import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import BasicPlanEntry from "../index";
import { BasicPlanSourceJourney } from "../../../../../components/plan/BasicPlanSourceJourney";
import type { BasicPlanSourceDestination, BasicPlanSourceJourneyProps } from "../../../../../components/plan/BasicPlanSourceJourney";
import { assertBasicPlanSession } from "../../../../../lib/plan/basic-plan-access";
import { BasicPlanDraftConflictError } from "../../../../../lib/plan/basic-plan-draft-store";
import { beginOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../../../../../lib/plan/owned-basic-plan-store";
import type { OwnedBasicPlanDraftLoadResult } from "../../../../../lib/plan/owned-basic-plan-store";
import { createEmptyBasicPlanDraft, createEmptyBasicPlanRecord } from "../../../../../lib/plan/basic-plan-draft";
import { prepareBasicPlanSourceSave } from "../../../../../lib/plan/basic-plan-source";
import { commitOwnedPersonalMessage, reloadOwnedPersonalMessage } from "../../../../../lib/plan/personal-message-store";
import { commitOwnedLegalMessage, reloadOwnedLegalMessage } from "../../../../../lib/plan/legal-message-store";
import { commitOwnedLegalSupport } from "../../../../../lib/plan/legal-support-store";
import { acknowledgeOwnedBasicPlanCompletion, clearOwnedPendingBasicPlanCompletion, commitOwnedBasicPlanCompletion, verifyOwnedBasicPlanCompletion } from "../../../../../lib/plan/basic-plan-completion-store";
import { copyBasicPlanInvitation } from "../../../../utils/basic-plan-clipboard";
import { checkLegalSupportLocation } from "../../../../utils/legal-support-location";
import { importPersonalContact } from "../../../../utils/personal-contact-import";
import { generateSecureUUID } from "../../../../utils/secureRandom";
import type { BasicPlanCompletion, BasicPlanDraft, BasicPlanPermissionReview, BasicPlanRecord } from "../../../../../types/basic-plan";

const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockReload = jest.fn();
const mockAccess = { accountId: "auth0|a", assertCurrent: jest.fn() };
const mockWithNativeInteraction = jest.fn();
const mockInteractionGuard = jest.fn();
let mockResult: OwnedBasicPlanDraftLoadResult;
const mockRouter = { replace: mockReplace, push: mockPush };
let mockLeavePromise: Promise<void> | null = null;
const destinations: BasicPlanSourceDestination[] = ["introduction", "messages", "heads-up", "preparation", "import", "saved-messages", "alert", "plan", "faq", "settings", "practice", "more-messages", "secure-copy"];

jest.mock("expo-router", () => ({ useRouter: () => mockRouter, Stack: { Screen: () => null } }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock("../../../../../components/plan/BasicPlanAccessProvider", () => ({ useBasicPlanAccess: () => ({ access: mockAccess, result: mockResult, reload: mockReload, withNativeInteraction: mockWithNativeInteraction }) }));
jest.mock("../../../../utils/auth-service", () => ({ STORAGE_KEYS: { INTENDED_TAB: "intended_tab" } }));
jest.mock("../../../../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../../../utils/secureRandom", () => ({ generateSecureUUID: jest.fn(() => "new-session") }));
jest.mock("../../../../translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("../../../../../lib/plan/basic-plan-access", () => ({ assertBasicPlanSession: jest.fn() }));
jest.mock("../../../../../lib/plan/owned-basic-plan-store", () => ({ beginOwnedBasicPlanDraft: jest.fn(), saveOwnedBasicPlanDraft: jest.fn() }));
jest.mock("../../../../../lib/plan/personal-message-store", () => ({ commitOwnedPersonalMessage: jest.fn(), reloadOwnedPersonalMessage: jest.fn() }));
jest.mock("../../../../../lib/plan/legal-message-store", () => ({ commitOwnedLegalMessage: jest.fn(), reloadOwnedLegalMessage: jest.fn() }));
jest.mock("../../../../../lib/plan/legal-support-store", () => ({ commitOwnedLegalSupport: jest.fn() }));
jest.mock("../../../../../lib/plan/basic-plan-completion-store", () => ({ commitOwnedBasicPlanCompletion: jest.fn(), acknowledgeOwnedBasicPlanCompletion: jest.fn(), clearOwnedPendingBasicPlanCompletion: jest.fn(), verifyOwnedBasicPlanCompletion: jest.fn() }));
jest.mock("../../../../utils/basic-plan-clipboard", () => ({ copyBasicPlanInvitation: jest.fn() }));
jest.mock("../../../../utils/legal-support-location", () => ({ checkLegalSupportLocation: jest.fn() }));
jest.mock("../../../../utils/personal-contact-import", () => ({ importPersonalContact: jest.fn() }));
jest.mock("../../../../../components/ui", () => ({ ActionButton: jest.requireActual("../../../../../components/ui/ActionButton").ActionButton }));
jest.mock("../../../../../components/plan/BasicPlanSourceJourney", () => ({ BasicPlanSourceJourney: jest.fn((props: BasicPlanSourceJourneyProps) => {
  const { Pressable, Text, View } = jest.requireActual("react-native");
  return <View testID="source-journey"><Text>{props.initialDraft.sessionId}</Text>{destinations.map(destination => <Pressable key={destination} testID={`leave-${destination}`} onPress={() => {
    mockLeavePromise = props.onLeave(destination);
    // The real source controller displays safe errors; keep rejections observed.
    void mockLeavePromise.catch(() => {});
  }}><Text>{destination}</Text></Pressable>)}</View>;
}) }));
jest.mock("../../../../../components/plan/BasicPlanShell", () => ({ BasicPlanShell: ({ children, footer, onNavigate, onBack }: { children: React.ReactNode; footer?: React.ReactNode; onNavigate: (tab: string) => void; onBack?: () => void }) => {
  const { View, Pressable, Text } = jest.requireActual("react-native");
  return <View>{children}{footer}<Pressable testID="back" onPress={onBack}><Text>Back</Text></Pressable>{["alert", "plan", "faq", "settings"].map(tab => <Pressable key={tab} testID={`navigate-${tab}`} onPress={() => onNavigate(tab)}><Text>{tab}</Text></Pressable>)}</View>;
} }));

const record = (draft: BasicPlanDraft | null, revision = 0): BasicPlanRecord => ({ ...createEmptyBasicPlanRecord(), ownerAccountId: mockAccess.accountId, revision, draft });
const props = () => jest.mocked(BasicPlanSourceJourney).mock.calls.at(-1)![0];
const ownerSnapshot = () => {
  const draft = props().initialDraft;
  return prepareBasicPlanSourceSave(draft, "owner", { ...draft.values, owner: { ...draft.values.owner, firstName: "Ana", middleName: "María", lastName: "Reyes" } }, "continue");
};
const leave = async (destination: BasicPlanSourceDestination) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(`leave-${destination}`));
    await mockLeavePromise;
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockResult = { status: "empty" };
  mockLeavePromise = null;
  jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockReset().mockResolvedValue(undefined);
  jest.mocked(assertBasicPlanSession).mockReset().mockResolvedValue(undefined);
  mockAccess.assertCurrent.mockReset().mockImplementation(() => {});
  jest.mocked(beginOwnedBasicPlanDraft).mockReset().mockImplementation(async (_access, sessionId) => record(createEmptyBasicPlanDraft(sessionId), 1));
  jest.mocked(saveOwnedBasicPlanDraft).mockReset().mockImplementation(async (_access, snapshot, revision) => record(snapshot, revision + 1));
  jest.mocked(commitOwnedPersonalMessage).mockReset().mockImplementation(async (_access, snapshot, revision) => record(snapshot, revision + 2));
  jest.mocked(reloadOwnedPersonalMessage).mockReset().mockImplementation(async (_access, revision) => record(createEmptyBasicPlanDraft("saved-session"), revision + 1));
  jest.mocked(commitOwnedLegalMessage).mockReset().mockImplementation(async (_access, snapshot, revision) => record(snapshot, revision + 2));
  jest.mocked(reloadOwnedLegalMessage).mockReset().mockImplementation(async (_access, revision) => record(createEmptyBasicPlanDraft("saved-session"), revision + 1));
  jest.mocked(commitOwnedLegalSupport).mockReset().mockImplementation(async (_access, snapshot, revision) => record(snapshot, revision + 1));
  jest.mocked(commitOwnedBasicPlanCompletion).mockReset().mockImplementation(async (_access, snapshot, revision) => record(snapshot, revision + 2));
  jest.mocked(acknowledgeOwnedBasicPlanCompletion).mockReset().mockImplementation(async (_access, revision) => record(createEmptyBasicPlanDraft("saved-session"), revision + 1));
  jest.mocked(clearOwnedPendingBasicPlanCompletion).mockReset().mockImplementation(async (_access, revision) => record(createEmptyBasicPlanDraft("saved-session"), revision + 1));
  jest.mocked(verifyOwnedBasicPlanCompletion).mockReset().mockResolvedValue(true);
  jest.mocked(copyBasicPlanInvitation).mockReset().mockResolvedValue(true);
  jest.mocked(checkLegalSupportLocation).mockReset().mockResolvedValue("granted");
  jest.mocked(importPersonalContact).mockReset().mockResolvedValue({ status: "cancelled" });
  mockInteractionGuard.mockReset().mockImplementation(() => undefined);
  mockWithNativeInteraction.mockReset().mockImplementation(async (operation: (guard: () => void) => Promise<unknown>) => operation(mockInteractionGuard));
});

describe("protected Basic Plan source bridge", () => {
  const permission: BasicPlanPermissionReview = { sessionId: "saved-session", messages: [] };
  const completion = (state: BasicPlanCompletion["state"] = "complete"): BasicPlanCompletion => ({
    version: 1, sessionId: "saved-session", partitionPhone: "+12025550100", state,
    permissionReview: permission, messages: [], acknowledged: false,
  });
  it("injects explicit completion and acknowledgement repositories without projecting flags itself", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session");
    mockResult = { status: "ready", record: record(draft, 9) };
    render(<BasicPlanEntry />);
    await expect(props().finalizePlan!(draft, 9, permission)).resolves.toEqual(record(draft, 11));
    expect(commitOwnedBasicPlanCompletion).toHaveBeenCalledWith(mockAccess, draft, 9, permission);
    await expect(props().acknowledgeCompletion!(11)).resolves.toEqual(record(createEmptyBasicPlanDraft("saved-session"), 12));
    expect(acknowledgeOwnedBasicPlanCompletion).toHaveBeenCalledWith(mockAccess, 11);
    await expect(props().abandonCompletion!(12)).resolves.toEqual(record(createEmptyBasicPlanDraft("saved-session"), 13));
    expect(clearOwnedPendingBasicPlanCompletion).toHaveBeenCalledWith(mockAccess, 12);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
  it.each(["finalize", "acknowledge", "abandon", "copy"])("rejects a revoked native session before the explicit %s adapter", async operation => {
    render(<BasicPlanEntry />);
    jest.mocked(assertBasicPlanSession).mockRejectedValueOnce(new Error("expired"));
    const result = operation === "finalize" ? props().finalizePlan!(props().initialDraft, 1, permission)
      : operation === "acknowledge" ? props().acknowledgeCompletion!(1) : operation === "abandon" ? props().abandonCompletion!(1) : props().copyInvitation!("Exact");
    await expect(result).rejects.toThrow("expired");
    expect(commitOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    expect(acknowledgeOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    expect(clearOwnedPendingBasicPlanCompletion).not.toHaveBeenCalled();
    expect(copyBasicPlanInvitation).not.toHaveBeenCalled();
  });
  it("copies the exact invitation through the native-interaction guard and awaits verified success", async () => {
    render(<BasicPlanEntry />);
    await expect(props().copyInvitation!("  Full invitation\nSTOP  ")).resolves.toBe(true);
    expect(copyBasicPlanInvitation).toHaveBeenCalledWith("  Full invitation\nSTOP  ", mockInteractionGuard);
    expect(mockWithNativeInteraction).toHaveBeenCalledTimes(1);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    jest.mocked(copyBasicPlanInvitation).mockResolvedValue(false);
    await expect(props().copyInvitation!("Exact")).resolves.toBe(false);
  });
  it("does not verify or create completion on an ordinary draft mount", () => {
    render(<BasicPlanEntry />);
    expect(props().initialCompletion).toBeNull();
    expect(verifyOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    expect(commitOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    expect(acknowledgeOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    expect(copyBasicPlanInvitation).not.toHaveBeenCalled();
  });
  it("awaits owned canonical/legacy verification before exposing a stored completion milestone", async () => {
    const marker = completion();
    mockResult = { status: "ready", record: { ...record(createEmptyBasicPlanDraft("saved-session"), 9), completion: marker } };
    let finish!: (value: boolean) => void;
    jest.mocked(verifyOwnedBasicPlanCompletion).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<BasicPlanEntry />);
    await act(async () => {});
    expect(screen.queryByTestId("source-journey")).toBeNull();
    expect(commitOwnedBasicPlanCompletion).not.toHaveBeenCalled();
    await act(async () => { finish(true); });
    expect(props().initialCompletion).toEqual(marker);
    expect(verifyOwnedBasicPlanCompletion).toHaveBeenCalledWith(mockAccess, 9);
  });
  it("suppresses a stale completion marker without claiming that it was verified", async () => {
    mockResult = { status: "ready", record: { ...record(createEmptyBasicPlanDraft("saved-session"), 9), completion: completion() } };
    jest.mocked(verifyOwnedBasicPlanCompletion).mockResolvedValue(false);
    render(<BasicPlanEntry />);
    await waitFor(() => expect(screen.getByTestId("source-journey")).toBeTruthy());
    expect(props().initialCompletion).toBeNull();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("offers safe retry after verification failure without mounting a success view", async () => {
    mockResult = { status: "ready", record: { ...record(createEmptyBasicPlanDraft("saved-session"), 9), completion: completion() } };
    jest.mocked(verifyOwnedBasicPlanCompletion).mockRejectedValue(new Error("private storage detail"));
    render(<BasicPlanEntry />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("draftBlockedBody"));
    expect(screen.queryByTestId("source-journey")).toBeNull();
    expect(screen.queryByText("private storage detail")).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "retry" }));
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it.each(["pending-projection", "invalidated"] as const)("passes the %s marker only for correction/retry", state => {
    const marker = completion(state);
    mockResult = { status: "ready", record: { ...record(createEmptyBasicPlanDraft("saved-session"), 9), completion: marker } };
    render(<BasicPlanEntry />);
    expect(props().initialCompletion).toEqual(marker);
    expect(verifyOwnedBasicPlanCompletion).not.toHaveBeenCalled();
  });
  it.each(["branch", "offer", "intake"] as const)("injects owned support %s commits without using the generic writer", async mode => {
    const draft = createEmptyBasicPlanDraft("saved-session", 3);
    mockResult = { status: "ready", record: record(draft, 9) };
    render(<BasicPlanEntry />);
    await expect(props().commitSupport!(draft, 9, mode)).resolves.toEqual(record(draft, 10));
    expect(commitOwnedLegalSupport).toHaveBeenCalledWith(mockAccess, draft, 9, mode);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled(); expect(checkLegalSupportLocation).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("leases the explicit OS permission prompt and verifies separately without requesting coordinates", async () => {
    render(<BasicPlanEntry />);
    await expect(props().requestLocation!()).resolves.toBe("granted");
    expect(mockWithNativeInteraction).toHaveBeenCalledTimes(1);
    expect(checkLegalSupportLocation).toHaveBeenCalledWith(mockInteractionGuard, true);
    await expect(props().verifyLocation!()).resolves.toBe("granted");
    expect(checkLegalSupportLocation).toHaveBeenLastCalledWith(mockAccess.assertCurrent);
    expect(commitOwnedLegalSupport).not.toHaveBeenCalled();
  });
  it.each(["native-session", "account-change"] as const)("rejects support activation after %s before reaching the repository", async reason => {
    render(<BasicPlanEntry />);
    if (reason === "native-session") jest.mocked(assertBasicPlanSession).mockRejectedValueOnce(new Error("expired"));
    else jest.mocked(assertBasicPlanSession).mockImplementationOnce(async () => { mockAccess.assertCurrent.mockImplementation(() => { throw new Error("changed"); }); });
    await expect(props().commitSupport!(createEmptyBasicPlanDraft("session"), 4, "intake")).rejects.toThrow();
    expect(commitOwnedLegalSupport).not.toHaveBeenCalled(); expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("does not publish, reload or import contacts while merely mounting the protected route", () => {
    render(<BasicPlanEntry />);
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(reloadOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(commitOwnedLegalMessage).not.toHaveBeenCalled();
    expect(reloadOwnedLegalMessage).not.toHaveBeenCalled();
    expect(commitOwnedLegalSupport).not.toHaveBeenCalled();
    expect(checkLegalSupportLocation).not.toHaveBeenCalled();
    expect(importPersonalContact).not.toHaveBeenCalled();
    expect(mockWithNativeInteraction).not.toHaveBeenCalled();
  });

  it("injects the explicit owned publication bridge with the selected language and exact review", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session", 3);
    draft.currentStep = "personal-message";
    draft.messageDrafts.personal = { generatedText: "Generated", customText: "  Exact reviewed text\n", recipients: [
      { contactId: "c1", name: "Single Display Name", phoneNumber: "+12025550101", relationship: "Friend" },
    ] };
    mockResult = { status: "ready", record: record(draft, 9) };
    render(<BasicPlanEntry />);
    await expect(props().publishPersonal!(draft, 9)).resolves.toEqual(record(draft, 11));
    expect(commitOwnedPersonalMessage).toHaveBeenCalledWith(mockAccess, draft, 9, "en");
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("injects the explicit Legal publication bridge with the selected language and exact review", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session", 3);
    draft.currentStep = "legal-message";
    draft.messageDrafts.legal = { generatedText: "Generated", customText: "  Exact lawyer message\n", recipients: [
      { contactId: "basic-lawyer:saved-session", name: "Lawyer Name", phoneNumber: "+12025550101", relationship: "" },
    ] };
    mockResult = { status: "ready", record: record(draft, 9) };
    render(<BasicPlanEntry />);
    await expect(props().publishLegal!(draft, 9)).resolves.toEqual(record(draft, 11));
    expect(commitOwnedLegalMessage).toHaveBeenCalledWith(mockAccess, draft, 9, "en");
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("propagates a Legal publication conflict without writing legacy flags or navigating", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session");
    mockResult = { status: "ready", record: record(draft, 9) };
    const conflict = Object.assign(new Error("Review the saved version"), { code: "personal-message-conflict" });
    jest.mocked(commitOwnedLegalMessage).mockRejectedValue(conflict);
    render(<BasicPlanEntry />);
    await expect(props().publishLegal!(draft, 9)).rejects.toBe(conflict);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("injects explicit Legal canonical review at the captured account and revision", async () => {
    render(<BasicPlanEntry />);
    await expect(props().reloadLegal!(9)).resolves.toEqual(record(createEmptyBasicPlanDraft("saved-session"), 10));
    expect(reloadOwnedLegalMessage).toHaveBeenCalledWith(mockAccess, 9);
    expect(commitOwnedLegalMessage).not.toHaveBeenCalled();
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("propagates Legal canonical-review rejection without erasing or publishing", async () => {
    jest.mocked(reloadOwnedLegalMessage).mockRejectedValue(new Error("Session changed"));
    render(<BasicPlanEntry />);
    await expect(props().reloadLegal!(9)).rejects.toThrow("Session changed");
    expect(mockReload).not.toHaveBeenCalled();
    expect(commitOwnedLegalMessage).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("propagates a sanitized publication conflict without falling back to an unscoped legacy save", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session");
    mockResult = { status: "ready", record: record(draft, 9) };
    const conflict = Object.assign(new Error("Review the saved version"), { code: "personal-message-conflict" });
    jest.mocked(commitOwnedPersonalMessage).mockRejectedValue(conflict);
    render(<BasicPlanEntry />);
    await expect(props().publishPersonal!(draft, 9)).rejects.toBe(conflict);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("injects explicit canonical conflict review at the captured account and revision", async () => {
    render(<BasicPlanEntry />);
    await expect(props().reloadPersonal!(9)).resolves.toEqual(record(createEmptyBasicPlanDraft("saved-session"), 10));
    expect(reloadOwnedPersonalMessage).toHaveBeenCalledWith(mockAccess, 9);
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("propagates canonical-review rejection without remounting, erasing or silently publishing", async () => {
    jest.mocked(reloadOwnedPersonalMessage).mockRejectedValue(new Error("Session changed"));
    render(<BasicPlanEntry />);
    await expect(props().reloadPersonal!(9)).rejects.toThrow("Session changed");
    expect(mockReload).not.toHaveBeenCalled();
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("manages the system contact picker with the provider's temporary-interaction guard", async () => {
    const picked = { status: "picked", contact: { firstName: "Native", lastName: "Name", displayName: "Native Name", phoneNumbers: [{ label: "mobile", number: "+12025550101" }] } } as const;
    jest.mocked(importPersonalContact).mockResolvedValue({ ...picked, contact: { ...picked.contact, phoneNumbers: [...picked.contact.phoneNumbers] } });
    render(<BasicPlanEntry />);
    await expect(props().importContact!()).resolves.toEqual(picked);
    expect(mockWithNativeInteraction).toHaveBeenCalledTimes(1);
    expect(importPersonalContact).toHaveBeenCalledWith(mockInteractionGuard);
    expect(importPersonalContact).not.toHaveBeenCalledWith(mockAccess.assertCurrent);
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(commitOwnedPersonalMessage).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not launch the system picker if the managed session was revoked", async () => {
    mockWithNativeInteraction.mockRejectedValue(new Error("Native session ended"));
    render(<BasicPlanEntry />);
    await expect(props().importContact!()).rejects.toThrow("Native session ended");
    expect(importPersonalContact).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("provides secure random contact identities only when explicitly requested", () => {
    render(<BasicPlanEntry />);
    jest.mocked(generateSecureUUID).mockClear();
    expect(props().createContactId!()).toBe("new-session");
    expect(generateSecureUUID).toHaveBeenCalledTimes(1);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each(["empty", "tombstone"])("renders an unpersisted blank owner form for %s storage without beginning or marking readiness", state => {
    if (state === "tombstone") mockResult = { status: "ready", record: record(null, 7) };
    render(<BasicPlanEntry />);
    expect(screen.getByTestId("source-journey")).toBeTruthy();
    expect(props().initialDraft.sessionId).toBe("new-session");
    expect(props().initialDraft.currentStep).toBe("owner");
    expect(props().initialDraft.sourceRevision).toBe(state === "tombstone" ? 7 : 0);
    expect(props().initialRevision).toBeNull();
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("begins the captured account/session and saves the explicit Continue snapshot at the returned revision", async () => {
    render(<BasicPlanEntry />);
    const snapshot = ownerSnapshot();
    await expect(props().persist(snapshot, props().initialRevision)).resolves.toEqual(record(snapshot, 2));
    expect(assertBasicPlanSession).toHaveBeenCalledWith(mockAccess);
    expect(beginOwnedBasicPlanDraft).toHaveBeenCalledWith(mockAccess, "new-session");
    expect(saveOwnedBasicPlanDraft).toHaveBeenCalledWith(mockAccess, snapshot, 1);
    expect(snapshot.currentStep).toBe("a-number");
    expect(snapshot.stepStatus.owner).toBe("answered");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("begins a new own session from a revisioned tombstone using its source revision", async () => {
    mockResult = { status: "ready", record: record(null, 7) };
    jest.mocked(beginOwnedBasicPlanDraft).mockResolvedValue(record(createEmptyBasicPlanDraft("new-session", 7), 8));
    render(<BasicPlanEntry />);
    const snapshot = ownerSnapshot();
    await props().persist(snapshot, null);
    expect(saveOwnedBasicPlanDraft).toHaveBeenCalledWith(mockAccess, snapshot, 8);
  });

  it("retains the successful begin revision after a save failure so an explicit retry does not create another session", async () => {
    jest.mocked(saveOwnedBasicPlanDraft).mockRejectedValueOnce(new Error("storage unavailable"));
    render(<BasicPlanEntry />);
    const snapshot = ownerSnapshot();
    await expect(props().persist(snapshot, null)).rejects.toThrow("storage unavailable");
    expect(beginOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    await expect(props().persist(snapshot, null)).resolves.toEqual(record(snapshot, 2));
    expect(beginOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
    expect(saveOwnedBasicPlanDraft).toHaveBeenNthCalledWith(1, mockAccess, snapshot, 1);
    expect(saveOwnedBasicPlanDraft).toHaveBeenNthCalledWith(2, mockAccess, snapshot, 1);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("does not save after begin fails and permits an explicit retry", async () => {
    jest.mocked(beginOwnedBasicPlanDraft).mockRejectedValueOnce(new Error("storage unavailable"));
    render(<BasicPlanEntry />);
    const snapshot = ownerSnapshot();
    await expect(props().persist(snapshot, null)).rejects.toThrow("storage unavailable");
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    await props().persist(snapshot, null);
    expect(beginOwnedBasicPlanDraft).toHaveBeenCalledTimes(2);
    expect(saveOwnedBasicPlanDraft).toHaveBeenCalledTimes(1);
  });

  it.each(["another-session", "unexpected-revision", "different-source", "missing-draft"])("rejects a conflicting begin result without overwriting it: %s", mismatch => {
    const draft = createEmptyBasicPlanDraft(mismatch === "another-session" ? "someone-else-session" : "new-session", mismatch === "different-source" ? 1 : 0);
    jest.mocked(beginOwnedBasicPlanDraft).mockResolvedValue(record(mismatch === "missing-draft" ? null : draft, mismatch === "unexpected-revision" ? 2 : 1));
    render(<BasicPlanEntry />);
    return expect(props().persist(ownerSnapshot(), null)).rejects.toBeInstanceOf(BasicPlanDraftConflictError).then(() => {
      expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    });
  });

  it("passes the loaded draft and revision to the controller and saves without beginning or changing its contents", async () => {
    const draft = createEmptyBasicPlanDraft("saved-session", 3);
    draft.values.owner.firstName = "Stored name";
    draft.currentStep = "documents";
    mockResult = { status: "ready", record: record(draft, 9) };
    const before = JSON.stringify(mockResult);
    render(<BasicPlanEntry />);
    expect(props().initialDraft).toEqual(draft);
    expect(props().initialRevision).toBe(9);
    expect(props().assertCurrent).toBe(mockAccess.assertCurrent);
    expect(props().onReload).toBe(mockReload);
    const snapshot = ownerSnapshot();
    await props().persist(snapshot, 9);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).toHaveBeenCalledWith(mockAccess, snapshot, 9);
    expect(JSON.stringify(mockResult)).toBe(before);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("rejects persistence before beginning when live-session validation fails", async () => {
    jest.mocked(assertBasicPlanSession).mockRejectedValue(new Error("session ended"));
    render(<BasicPlanEntry />);
    await expect(props().persist(ownerSnapshot(), null)).rejects.toThrow("session ended");
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("rechecks the captured session after awaiting begin before any source save", async () => {
    jest.mocked(beginOwnedBasicPlanDraft).mockImplementation(async () => {
      mockAccess.assertCurrent.mockImplementation(() => { throw new Error("account changed"); });
      return record(createEmptyBasicPlanDraft("new-session"), 1);
    });
    render(<BasicPlanEntry />);
    await expect(props().persist(ownerSnapshot(), null)).rejects.toThrow("account changed");
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each([
    { status: "blocked", reason: "different-account" },
    { status: "blocked", reason: "unowned" },
    { status: "unreadable", reason: "storage" },
    { status: "unreadable", reason: "invalid-record" },
    { status: "unreadable", reason: "unsupported-schema" },
  ] as const)("shows only generic recovery for %j, never mounting source forms or beginning a session", state => {
    mockResult = { ...state, privateName: "Foreign private owner" } as unknown as OwnedBasicPlanDraftLoadResult;
    render(<BasicPlanEntry />);
    expect(screen.getByRole("header")).toHaveTextContent("draftBlockedTitle");
    expect(screen.getByText("draftBlockedBody")).toBeTruthy();
    expect(screen.queryByText("Foreign private owner")).toBeNull();
    expect(screen.queryByTestId("source-journey")).toBeNull();
    expect(BasicPlanSourceJourney).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: "retry" }));
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each([
    ["introduction", "/screens/emergency-plan", "replace"],
    ["messages", "/screens/emergency-plan/legal-support-question", "push"],
    ["heads-up", "/screens/emergency-plan/confirmation", "push"],
    ["preparation", "/screens/welcome/beforeyoustart1", "push"],
    ["import", "/screens/welcome/plan-import-option", "push"],
  ] as const)("opens %s only through an explicit controller handoff", async (destination, path, operation) => {
    render(<BasicPlanEntry />);
    await leave(destination);
    expect(assertBasicPlanSession).toHaveBeenCalledWith(mockAccess);
    expect(operation === "push" ? mockPush : mockReplace).toHaveBeenCalledWith(path);
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("opens saved messages through the protected intended-tab handoff without changing completion flags", async () => {
    render(<BasicPlanEntry />);
    await leave("saved-messages");
    expect(jest.mocked(SecureStore.setItemAsync).mock.calls).toEqual([["intended_tab", "plan"]]);
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it.each(["practice", "more-messages", "secure-copy"] as const)("requires durable legacy readiness before opening %s", async destination => {
    render(<BasicPlanEntry />);
    await leave(destination);
    expect(mockPush).not.toHaveBeenCalled(); expect(mockReplace).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(commitOwnedBasicPlanCompletion).not.toHaveBeenCalled();
  });
  it("opens actual demo mode through an explicit completed-plan handoff", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    render(<BasicPlanEntry />); await leave("practice");
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "alert", fromBasicPlan: "true", practice: "true" } });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("opens the compatible all-topic editor with an authenticated intended-tab handoff", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    render(<BasicPlanEntry />); await leave("more-messages");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("intended_tab", "plan");
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true", messages: "true" } });
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });
  it("keeps readable secure copy available after explicit completion", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    render(<BasicPlanEntry />); await leave("secure-copy");
    expect(mockPush).toHaveBeenCalledWith("/screens/emergency-plan/secure-copy");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it.each(["practice", "more-messages", "secure-copy"] as const)("rechecks captured identity after readiness IO before %s", async destination => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => {
      mockAccess.assertCurrent.mockImplementation(() => { throw new Error("changed"); });
      return "true";
    });
    render(<BasicPlanEntry />);
    fireEvent.press(screen.getByTestId(`leave-${destination}`));
    await expect(mockLeavePromise).rejects.toThrow("changed");
    expect(mockPush).not.toHaveBeenCalled(); expect(mockReplace).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("does not navigate to More Messages after the intended-tab write revokes ownership", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async () => { mockAccess.assertCurrent.mockImplementation(() => { throw new Error("changed"); }); });
    render(<BasicPlanEntry />);
    fireEvent.press(screen.getByTestId("leave-more-messages"));
    await expect(mockLeavePromise).rejects.toThrow("changed");
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each([null, "false", "unexpected"])("does not activate Alert for an incomplete committed-plan flag: %s", async flag => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(flag);
    render(<BasicPlanEntry />);
    await leave("alert");
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith("emergency_plan_completed");
    expect(mockReplace).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("activates Alert only when existing committed readiness is true", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("true");
    render(<BasicPlanEntry />);
    await leave("alert");
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "alert", fromBasicPlan: "true" } });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it.each(["faq", "settings"] as const)("opens the allowlisted %s public tab", async destination => {
    render(<BasicPlanEntry />);
    await leave(destination);
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: destination, fromBasicPlan: "true" } });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("keeps the selected Plan tab without navigating or saving", async () => {
    render(<BasicPlanEntry />);
    await leave("plan");
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("rejects a stale source-controller handoff before writing intended-tab or navigating", async () => {
    render(<BasicPlanEntry />);
    jest.mocked(assertBasicPlanSession).mockRejectedValue(new Error("session ended"));
    fireEvent.press(screen.getByTestId("leave-saved-messages"));
    await expect(mockLeavePromise).rejects.toThrow("session ended");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("rejects a stale Heads Up handoff before navigation or changing readiness", async () => {
    render(<BasicPlanEntry />);
    jest.mocked(assertBasicPlanSession).mockRejectedValue(new Error("session ended"));
    fireEvent.press(screen.getByTestId("leave-heads-up"));
    await expect(mockLeavePromise).rejects.toThrow("session ended");
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(commitOwnedLegalMessage).not.toHaveBeenCalled();
  });

  it.each(["saved-messages", "alert"] as const)("checks account identity again after the awaited %s handoff operation", async destination => {
    const revoke = () => { mockAccess.assertCurrent.mockImplementation(() => { throw new Error("account changed"); }); };
    if (destination === "alert") jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => { revoke(); return "true"; });
    else jest.mocked(SecureStore.setItemAsync).mockImplementation(async () => { revoke(); });
    render(<BasicPlanEntry />);
    fireEvent.press(screen.getByTestId(`leave-${destination}`));
    await expect(mockLeavePromise).rejects.toThrow("account changed");
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("preserves guarded saved-message recovery when an unrelated draft is blocked", async () => {
    mockResult = { status: "blocked", reason: "different-account" };
    render(<BasicPlanEntry />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "savedMessages" })); });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("intended_tab", "plan");
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
    expect(beginOwnedBasicPlanDraft).not.toHaveBeenCalled();
    expect(saveOwnedBasicPlanDraft).not.toHaveBeenCalled();
  });

  it("shows a safe recovery error when its live-session check fails", async () => {
    mockResult = { status: "unreadable", reason: "storage" };
    jest.mocked(assertBasicPlanSession).mockRejectedValue(new Error("private native error"));
    render(<BasicPlanEntry />);
    await act(async () => { fireEvent.press(screen.getByTestId("navigate-settings")); });
    expect(screen.getByRole("alert")).toHaveTextContent("draftBlockedBody");
    expect(screen.queryByText("private native error")).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
