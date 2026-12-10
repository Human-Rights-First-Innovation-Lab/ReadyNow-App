import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BasicPlanSourceJourney, type BasicPlanSourceJourneyProps } from "../BasicPlanSourceJourney";
import type { BasicPlanHeadsUpProps } from "../BasicPlanHeadsUp";
import type { BasicPlanCompleteProps } from "../BasicPlanComplete";
import { ActionButton } from "../../ui/ActionButton";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import { getBasicPlanPermissionReview, getBasicPlanPublishedMessages } from "../../../lib/plan/basic-plan-completion";
import { BasicPlanDraftConflictError } from "../../../lib/plan/basic-plan-errors";
import type { BasicPlanCompletion, BasicPlanDraft, BasicPlanPermissionReview, BasicPlanRecord } from "../../../types/basic-plan";
import copy from "../../../app/translations/basic-plan-completion.json";
import sourceCopy from "../../../app/translations/basic-plan-source.json";

let mockHeadsUp: BasicPlanHeadsUpProps;
let mockComplete: BasicPlanCompleteProps;
let mockRemoval: (event: { data: { action: { type: string } } }) => void;
const mockDispatch = jest.fn();
jest.mock("@react-navigation/native", () => ({ useNavigation: () => ({ dispatch: mockDispatch }), usePreventRemove: (_value: boolean, handler: typeof mockRemoval) => { mockRemoval = handler; } }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true, loadAsync: jest.fn() }));
jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("../BasicPlanSourceForm", () => ({ BasicPlanSourceForm: () => null }));
jest.mock("../BasicPlanHeadsUp", () => ({ BasicPlanHeadsUp: (props: BasicPlanHeadsUpProps) => { mockHeadsUp = props; return null; } }));
jest.mock("../BasicPlanComplete", () => ({ BasicPlanComplete: (props: BasicPlanCompleteProps) => { mockComplete = props; return null; } }));
jest.mock("../LegalSupportOfferForm", () => ({ LegalSupportOfferForm: () => null }));
jest.mock("../PersonalMessageForm", () => ({ PersonalMessageForm: () => null }));
jest.mock("../BasicPlanShell", () => ({ BasicPlanShell: ({ children, footer, step, onBack, onNavigate }: { children: React.ReactNode; footer: React.ReactNode; step: string; onBack: () => void; onNavigate: (tab: "faq") => void }) => {
  const { View, Text, Pressable } = jest.requireActual("react-native");
  return <View><Text testID="completion-step">{step}</Text>{children}{footer}<Pressable testID="back" onPress={onBack}><Text>Back</Text></Pressable><Pressable testID="faq" onPress={() => onNavigate("faq")}><Text>FAQ</Text></Pressable></View>;
} }));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function draft() {
  const value = createEmptyBasicPlanDraft("completion-session", 2);
  value.values.owner.firstName = "Synthetic"; value.values.owner.lastName = "Owner";
  value.stepStatus.owner = "answered";
  for (const key of ["a-number", "documents", "medications", "doctor", "medical-needs"] as const) value.stepStatus[key] = "skipped";
  value.values.legal.hasLawyer = "no"; value.values.legal.supportDecision = "declined";
  value.stepStatus["legal-choice"] = "answered"; value.stepStatus["legal-offer"] = "answered";
  const saved = { id: "basic-personal:completion-session", topic: "Personal Emergency", message: "  Exact saved message\n", contacts: [{ id: "friend", name: "Synthetic Friend", phoneNumber: "+12025550111" }] };
  value.messageDrafts.personal = { generatedText: "Generated", customText: saved.message, recipients: [{ contactId: "friend", name: "Synthetic Friend", phoneNumber: "+12025550111", relationship: "Friend" }], publication: { messageId: saved.id, partitionPhone: "+12025550100", pending: null, lastSavedSnapshot: saved } };
  value.stepStatus["personal-message"] = "answered"; value.currentStep = "heads-up";
  return value;
}
const marker = (value: BasicPlanDraft, state: BasicPlanCompletion["state"] = "complete"): BasicPlanCompletion => ({ version: 1, sessionId: value.sessionId, partitionPhone: "+12025550100", state, permissionReview: getBasicPlanPermissionReview(value)!, messages: getBasicPlanPublishedMessages(value)!, acknowledged: false });
const record = (value: BasicPlanDraft, revision = 6, completion?: BasicPlanCompletion): BasicPlanRecord => ({ schemaVersion: 1, ownerAccountId: "owner", revision, draft: clone(value), ...(completion ? { completion: clone(completion) } : {}) });
function mount(overrides: Partial<BasicPlanSourceJourneyProps> = {}) {
  let currentDraft = overrides.initialDraft ?? draft(); let currentCompletion = overrides.initialCompletion ?? undefined;
  const persist = jest.fn(async (value: BasicPlanDraft, revision: number | null) => { currentDraft = clone(value); return record(value, (revision ?? 0) + 1, currentCompletion); });
  const finalizePlan = jest.fn(async (value: BasicPlanDraft, revision: number, _review: BasicPlanPermissionReview | null) => { currentDraft = clone(value); currentDraft.stepStatus["heads-up"] = "answered"; currentCompletion = marker(currentDraft); return record(currentDraft, revision + 2, currentCompletion); });
  const acknowledgeCompletion = jest.fn(async (revision: number) => { currentDraft = { ...currentDraft, currentStep: "heads-up" }; currentCompletion = { ...currentCompletion!, acknowledged: true }; return record(currentDraft, revision + 1, currentCompletion); });
  const props: BasicPlanSourceJourneyProps = { language: "en", initialDraft: currentDraft, initialRevision: 4, persist, finalizePlan, acknowledgeCompletion,
    copyInvitation: jest.fn(async () => true), assertCurrent: jest.fn(), onLeave: jest.fn(async () => undefined), onReload: jest.fn(), ...overrides };
  return { ...render(<BasicPlanSourceJourney {...props} />), props, persist: props.persist as typeof persist, finalize: props.finalizePlan as typeof finalizePlan, acknowledge: props.acknowledgeCompletion as typeof acknowledgeCompletion };
}
const finish = () => fireEvent.press(screen.getByTestId("basic-plan-finish"));
const grant = () => act(() => mockHeadsUp.onPermissionChange(true));
beforeEach(() => jest.clearAllMocks());

it("opens Heads Up without writing, copying, completing or navigating", () => {
  const { props, persist, finalize, acknowledge } = mount();
  expect(mockHeadsUp.recipients).toEqual([{ contactId: "friend", name: "Synthetic Friend", phoneNumber: "+12025550111", relationship: "" }]);
  expect(mockHeadsUp.permission).toBe(false); expect(screen.getByTestId("basic-plan-finish")).toBeDisabled();
  expect(persist).not.toHaveBeenCalled(); expect(finalize).not.toHaveBeenCalled(); expect(acknowledge).not.toHaveBeenCalled(); expect(props.copyInvitation).not.toHaveBeenCalled(); expect(mockComplete.visible).toBe(false);
});
it("enables Finish from explicit permission without requiring a clipboard operation", async () => {
  const { finalize, props } = mount(); grant(); expect(screen.getByTestId("basic-plan-finish")).toBeEnabled(); finish();
  await waitFor(() => expect(mockComplete.visible).toBe(true));
  expect(finalize).toHaveBeenCalledWith(draft(), 4, getBasicPlanPermissionReview(draft())); expect(props.copyInvitation).not.toHaveBeenCalled();
});
it.each(["false", "reject"] as const)("keeps clipboard %s separate from permission and completion", async result => {
  const { props, finalize } = mount({ copyInvitation: jest.fn(result === "false" ? async () => false : async () => { throw new Error("clipboard"); }) });
  await act(async () => { await expect(mockHeadsUp.copyInvitation("Approved invitation")).resolves.toBe(false); });
  expect(props.copyInvitation).toHaveBeenCalledWith("Approved invitation"); expect(mockHeadsUp.permission).toBe(false); expect(finalize).not.toHaveBeenCalled();
  grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true));
});
it("awaits durable completion, blocks duplicate Finish/Back/tabs and does not show an early modal", async () => {
  const { finalize, props, persist } = mount(); const pending = deferred<BasicPlanRecord>(); finalize.mockReturnValueOnce(pending.promise);
  grant(); finish(); finish(); fireEvent.press(screen.getByTestId("back")); fireEvent.press(screen.getByTestId("faq"));
  expect(finalize).toHaveBeenCalledTimes(1); expect(mockComplete.visible).toBe(false); expect(mockHeadsUp.disabled).toBe(true); expect(persist).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
  await act(async () => pending.resolve(record(draft(), 6, marker(draft())))); expect(mockComplete.visible).toBe(true);
});
it("keeps an uncertain Finish locked for unchanged retry or reload without claiming completion", async () => {
  const { finalize, props, persist } = mount(); finalize.mockRejectedValueOnce(new Error("uncertain")); grant(); finish();
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.saveError));
  expect(mockComplete.visible).toBe(false); act(() => mockHeadsUp.onPermissionChange(false)); expect(mockHeadsUp.permission).toBe(true);
  fireEvent.press(screen.getByTestId("back")); fireEvent.press(screen.getByTestId("faq")); expect(persist).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
  finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); expect(finalize.mock.calls.map(call => call[1])).toEqual([4, 4]); expect(finalize.mock.calls[1][0]).toEqual(finalize.mock.calls[0][0]);
});
it("exposes persisted pending projection as an unchanged retry without a success modal", async () => {
  const value = draft(); value.stepStatus["heads-up"] = "answered";
  const { finalize } = mount({ initialDraft: value, initialCompletion: marker(value, "pending-projection"), initialRevision: 5 });
  expect(mockComplete.visible).toBe(false); expect(mockHeadsUp.disabled).toBe(true); expect(mockHeadsUp.permission).toBe(true); expect(screen.getByTestId("basic-plan-finish")).toBeEnabled();
  finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); expect(finalize.mock.calls[0][1]).toBe(5);
});
it("rejects a pending or mismatched result instead of showing completion", async () => {
  const { finalize } = mount(); finalize.mockResolvedValueOnce(record(draft(), 5, marker(draft(), "pending-projection"))); grant(); finish();
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy()); expect(mockComplete.visible).toBe(false);
});
it("rejects a completion response from another editing session", async () => {
  const { finalize } = mount(); const foreign = draft(); foreign.sessionId = "foreign";
  finalize.mockResolvedValueOnce(record(foreign)); grant(); finish(); await waitFor(() => expect(screen.getByRole("button", { name: sourceCopy.en.reloadDraft })).toBeTruthy()); expect(mockComplete.visible).toBe(false);
});
it.each(["resolve", "reject"] as const)("ignores a late Finish %s after revocation", async outcome => {
  let active = true; const { finalize, props } = mount({ assertCurrent: () => { if (!active) throw new Error("revoked"); } });
  const pending = deferred<BasicPlanRecord>(); finalize.mockReturnValueOnce(pending.promise); grant(); finish(); active = false;
  await act(async () => { if (outcome === "resolve") pending.resolve(record(draft(), 6, marker(draft()))); else pending.reject(new Error("late")); });
  expect(mockComplete.visible).toBe(false); expect(screen.queryByRole("alert")).toBeNull(); expect(props.onLeave).not.toHaveBeenCalled();
});
it("rejects retained Finish and permission callbacks after leaving Heads Up", async () => {
  const { persist, finalize } = mount(); grant(); const retained = screen.UNSAFE_getAllByType(ActionButton).find(button => button.props.testID === "basic-plan-finish")!.props.onPress; const oldPermission = mockHeadsUp.onPermissionChange;
  fireEvent.press(screen.getByTestId("back")); await waitFor(() => expect(screen.getByTestId("completion-step")).toHaveTextContent("legal-offer"));
  await act(async () => { retained(); oldPermission(true); }); expect(persist).toHaveBeenCalledTimes(1); expect(finalize).not.toHaveBeenCalled();
});
it("requires explicit saved-message review when a published binding is absent", async () => {
  const value = draft(); delete value.messageDrafts.personal!.publication;
  const { finalize, persist } = mount({ initialDraft: value }); grant(); expect(screen.getByTestId("basic-plan-finish")).toBeDisabled();
  expect(mockHeadsUp.recipients).toEqual([]); expect(finalize).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Personal Safety Message" })); await waitFor(() => expect(persist).toHaveBeenCalledTimes(1)); expect(persist.mock.calls[0][0].currentStep).toBe("personal-message");
});
it("restores only a canonically verified unacknowledged complete marker supplied by the route", () => {
  const value = draft(); value.stepStatus["heads-up"] = "answered"; const { finalize, acknowledge } = mount({ initialDraft: value, initialCompletion: marker(value) });
  expect(mockComplete.visible).toBe(true); expect(finalize).not.toHaveBeenCalled(); expect(acknowledge).not.toHaveBeenCalled();
});
it.each(["practice", "more-messages"] as const)("awaits acknowledgement before the %s handoff", async destination => {
  const { finalize, acknowledge, props } = mount(); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true));
  const pending = deferred<BasicPlanRecord>(); acknowledge.mockReturnValueOnce(pending.promise);
  act(() => { if (destination === "practice") mockComplete.onPractice(); else mockComplete.onMoreMessages(); });
  expect(acknowledge).toHaveBeenCalledWith(6); expect(props.onLeave).not.toHaveBeenCalled(); expect(mockComplete.disabled).toBe(true);
  await act(async () => pending.resolve(record(draft(), 7, { ...marker(draft()), acknowledged: true })));
  await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith(destination)); expect(finalize).toHaveBeenCalledTimes(1);
});
it("retains the modal on failed acknowledgement and retries the same revision", async () => {
  const { acknowledge, props } = mount(); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); acknowledge.mockRejectedValueOnce(new Error("disk"));
  act(() => mockComplete.onPractice()); await waitFor(() => expect(mockComplete.error).toBe(copy.en.acknowledgeError)); expect(mockComplete.visible).toBe(true); expect(props.onLeave).not.toHaveBeenCalled();
  act(() => mockComplete.onPractice()); await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("practice")); expect(acknowledge.mock.calls.map(call => call[0])).toEqual([6, 6]);
});
it("allows explicit reload inside the modal after a conflicting acknowledgement", async () => {
  const { acknowledge, props } = mount(); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); acknowledge.mockRejectedValueOnce(new BasicPlanDraftConflictError());
  act(() => mockComplete.onMoreMessages()); await waitFor(() => expect(mockComplete.onReload).toBeDefined());
  act(() => mockComplete.onReload?.()); expect(props.onReload).toHaveBeenCalledTimes(1); expect(props.onLeave).not.toHaveBeenCalled();
});
it("durably acknowledges Close without navigating or repeating an old callback", async () => {
  const { acknowledge, props } = mount(); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); const retained = mockComplete.onClose;
  act(() => mockComplete.onClose()); await waitFor(() => expect(mockComplete.visible).toBe(false));
  act(() => retained()); expect(acknowledge).toHaveBeenCalledTimes(1); expect(props.onLeave).not.toHaveBeenCalled();
});
it("retries failed navigation without repeating its successful acknowledgement", async () => {
  const { acknowledge, props } = mount(); jest.mocked(props.onLeave).mockRejectedValueOnce(new Error("router"));
  grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); act(() => mockComplete.onMoreMessages());
  await waitFor(() => expect(mockComplete.error).toBeTruthy()); expect(mockComplete.visible).toBe(true); act(() => mockComplete.onMoreMessages());
  await waitFor(() => expect(props.onLeave).toHaveBeenCalledTimes(2)); expect(acknowledge).toHaveBeenCalledTimes(1);
});
it.each(["resolve", "reject"] as const)("ignores a late acknowledgement %s after account change", async outcome => {
  let active = true; const { acknowledge, props } = mount({ assertCurrent: () => { if (!active) throw new Error("revoked"); } }); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true));
  const pending = deferred<BasicPlanRecord>(); acknowledge.mockReturnValueOnce(pending.promise); act(() => mockComplete.onPractice()); active = false;
  await act(async () => { if (outcome === "resolve") pending.resolve(record(draft(), 7, { ...marker(draft()), acknowledged: true })); else pending.reject(new Error("late")); });
  expect(props.onLeave).not.toHaveBeenCalled(); expect(mockComplete.error).toBeUndefined();
});
it("permits auth removal while completed without replaying saves", async () => {
  let active = true; const { persist, props } = mount({ initialCompletion: marker(draft()), assertCurrent: () => { if (!active) throw new Error("revoked"); } }); active = false;
  await act(async () => mockRemoval({ data: { action: { type: "RESET" } } })); expect(mockDispatch).toHaveBeenCalledWith({ type: "RESET" }); expect(persist).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
});
it("abandons pending completion before explicitly reloading a changed saved message", async () => {
  const value = draft(); value.stepStatus["heads-up"] = "answered";
  const invalidated = marker(value, "invalidated");
  const reloaded = clone(value); reloaded.currentStep = "personal-message"; reloaded.messageDrafts.personal!.customText = "Exact newer canonical text";
  const abandonCompletion = jest.fn(async () => record(value, 6, invalidated));
  const reloadPersonal = jest.fn(async () => record(reloaded, 7, invalidated));
  const { finalize, props } = mount({ initialDraft: value, initialRevision: 5, initialCompletion: marker(value, "pending-projection"), abandonCompletion, reloadPersonal });
  fireEvent.press(screen.getByRole("button", { name: copy.en.reviewSaved }));
  fireEvent.press(screen.getByRole("button", { name: "Personal Safety Message" }));
  await waitFor(() => expect(screen.getByTestId("completion-step")).toHaveTextContent("personal-message"));
  expect(abandonCompletion).toHaveBeenCalledWith(5); expect(reloadPersonal).toHaveBeenCalledWith(6); expect(finalize).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
});
it("retains pending recovery if abandoning the review fails", async () => {
  const value = draft(); value.stepStatus["heads-up"] = "answered";
  const abandonCompletion = jest.fn(async () => { throw new Error("disk"); });
  const reloadPersonal = jest.fn();
  mount({ initialDraft: value, initialRevision: 5, initialCompletion: marker(value, "pending-projection"), abandonCompletion, reloadPersonal });
  fireEvent.press(screen.getByRole("button", { name: copy.en.reviewSaved })); fireEvent.press(screen.getByRole("button", { name: "Personal Safety Message" }));
  await waitFor(() => expect(abandonCompletion).toHaveBeenCalledTimes(1)); await waitFor(() => expect(mockHeadsUp.disabled).toBe(true));
  expect(mockComplete.visible).toBe(false); expect(reloadPersonal).not.toHaveBeenCalled();
});
it("keeps recovery reachable even if a restored pending marker has malformed earlier answers", async () => {
  const value = draft(); const pendingMarker = marker(value, "pending-projection"); value.values.owner.firstName = "";
  const abandonCompletion = jest.fn(async () => record(value, 6, { ...pendingMarker, state: "invalidated" }));
  const { props } = mount({ initialDraft: value, initialRevision: 5, initialCompletion: pendingMarker, abandonCompletion });
  expect(screen.getByTestId("completion-step")).toHaveTextContent("heads-up"); expect(mockComplete.visible).toBe(false);
  fireEvent.press(screen.getByRole("button", { name: copy.en.reviewSaved }));
  fireEvent.press(screen.getByRole("button", { name: "Personal Safety Message" }));
  await waitFor(() => expect(abandonCompletion).toHaveBeenCalledTimes(1)); expect(props.onLeave).not.toHaveBeenCalled();
});
it("restores an unacknowledged verified milestone to Heads Up even after a cursor-only revisit", async () => {
  const value = draft(); value.currentStep = "legal-offer";
  const { acknowledge } = mount({ initialDraft: value, initialCompletion: marker(value) });
  expect(screen.getByTestId("completion-step")).toHaveTextContent("heads-up"); expect(mockComplete.visible).toBe(true);
  act(() => mockComplete.onClose()); await waitFor(() => expect(mockComplete.visible).toBe(false));
  expect(acknowledge).toHaveBeenCalledTimes(1); expect(screen.getByTestId("completion-step")).toHaveTextContent("heads-up");
});
it("does not let a retained old modal action acknowledge a later completion", async () => {
  const { acknowledge, props } = mount(); grant(); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true)); const retained = mockComplete.onPractice;
  act(() => mockComplete.onClose()); await waitFor(() => expect(mockComplete.visible).toBe(false)); finish(); await waitFor(() => expect(mockComplete.visible).toBe(true));
  act(() => retained()); expect(acknowledge).toHaveBeenCalledTimes(1); expect(props.onLeave).not.toHaveBeenCalled();
  act(() => mockComplete.onPractice()); await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("practice")); expect(acknowledge).toHaveBeenCalledTimes(2);
});
