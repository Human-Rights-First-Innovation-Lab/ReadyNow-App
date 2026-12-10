import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BasicPlanSourceJourney, type BasicPlanSourceJourneyProps } from "../BasicPlanSourceJourney";
import { ActionButton } from "../../ui/ActionButton";
import type { LegalSupportOfferFormProps } from "../LegalSupportOfferForm";
import type { LegalSupportIntakeFormProps } from "../LegalSupportIntakeForm";
import type { BasicPlanLegalFormProps } from "../BasicPlanLegalForm";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../../lib/plan/basic-plan-errors";
import type { BasicPlanDraft, BasicPlanRecord } from "../../../types/basic-plan";
import copy from "../../../app/translations/basic-plan-support.json";
import sourceCopy from "../../../app/translations/basic-plan-source.json";

let mockOffer: LegalSupportOfferFormProps;
let mockIntake: LegalSupportIntakeFormProps;
let mockLawyer: BasicPlanLegalFormProps;
let mockRemoval: (event: { data: { action: { type: string } } }) => void;
const mockDispatch = jest.fn();
jest.mock("@react-navigation/native", () => ({ useNavigation: () => ({ dispatch: mockDispatch }), usePreventRemove: (_prevent: boolean, handler: typeof mockRemoval) => { mockRemoval = handler; } }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true, loadAsync: jest.fn() }));
jest.mock("../BasicPlanShell", () => ({ BasicPlanShell: ({ children, footer, step, onBack, onNavigate }: { children: React.ReactNode; footer: React.ReactNode; step: string; onBack: () => void; onNavigate: (tab: "faq") => void }) => {
  const { View, Text, Pressable } = jest.requireActual("react-native");
  return <View><Text testID="support-step">{step}</Text>{children}{footer}<Pressable testID="back" onPress={onBack}><Text>Back</Text></Pressable><Pressable testID="faq" onPress={() => onNavigate("faq")}><Text>FAQ</Text></Pressable></View>;
} }));
jest.mock("../LegalSupportOfferForm", () => ({ LegalSupportOfferForm: (props: LegalSupportOfferFormProps) => { mockOffer = props; return null; } }));
jest.mock("../LegalSupportIntakeForm", () => ({ LegalSupportIntakeForm: (props: LegalSupportIntakeFormProps) => { mockIntake = props; return null; } }));
jest.mock("../BasicPlanLegalForm", () => ({ BasicPlanLegalForm: (props: BasicPlanLegalFormProps) => { mockLawyer = props; return null; } }));
jest.mock("../BasicPlanSourceForm", () => ({ BasicPlanSourceForm: () => null }));

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const record = (draft: BasicPlanDraft, revision = 5): BasicPlanRecord => ({ schemaVersion: 1, ownerAccountId: "owner", revision, draft: clone(draft) });
function draft(step: "legal-offer" | "legal-intake" | "heads-up" | "legal-choice" = "legal-offer") {
  const value = createEmptyBasicPlanDraft("support-session", 1);
  value.values.owner = { ...value.values.owner, firstName: "Synthetic", lastName: "Owner", hasANumber: "no" };
  for (const key of ["owner", "a-number", "personal-message", "legal-choice"] as const) value.stepStatus[key] = "answered";
  for (const key of ["documents", "medications", "doctor", "medical-needs"] as const) value.stepStatus[key] = "skipped";
  value.values.legal.hasLawyer = "unknown";
  value.messageDrafts.personal = { generatedText: "Unchanged", customText: "Exact personal", recipients: [{ contactId: "friend", name: "Friend", phoneNumber: "+12025550111", relationship: "Friend" }] };
  if (step === "legal-intake" || step === "heads-up") {
    value.values.legal.supportDecision = "accepted";
    value.stepStatus["legal-offer"] = "answered";
    value.values.legal.intake = { countryOfBirth: "Guatemala", dateOfBirth: "1990-04-03", email: "contact@example.test", emergencyContact: { contactId: "intake", name: "Synthetic Contact", phoneNumber: "2025550112", relationship: "Friend" }, locationPermission: "yes", locationAuthorization: "granted" };
  }
  value.currentStep = step;
  if (step === "heads-up") value.stepStatus["legal-intake"] = "answered";
  return value;
}
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function mount(overrides: Partial<BasicPlanSourceJourneyProps> = {}) {
  const persist = jest.fn(async (value: BasicPlanDraft, revision: number | null) => record(value, (revision ?? 0) + 1));
  const commitSupport = jest.fn(async (value: BasicPlanDraft, revision: number, _mode: "branch" | "offer" | "intake") => record(value, revision + 1));
  const props: BasicPlanSourceJourneyProps = { language: "en", initialDraft: draft(), initialRevision: 4, persist, commitSupport,
    verifyLocation: jest.fn(async () => "granted" as const), requestLocation: jest.fn(async () => "granted" as const),
    openSupportAbout: jest.fn(async () => undefined), assertCurrent: jest.fn(), onLeave: jest.fn(async () => undefined), onReload: jest.fn(), ...overrides };
  const view = render(<BasicPlanSourceJourney {...props} />);
  return { ...view, props, persist: props.persist as typeof persist, commit: props.commitSupport as typeof commitSupport };
}
const pressContinue = () => fireEvent.press(screen.queryByTestId("legal-support-next-steps") ? screen.getByTestId("legal-support-acknowledge") : screen.getByRole("button", { name: copy.en.continue }));
beforeEach(() => jest.clearAllMocks());

it("mounts an untouched offer without storage, permission, website or service side effects", () => {
  const { props, commit, persist } = mount();
  expect(screen.getByRole("button", { name: copy.en.continue })).toBeDisabled();
  expect(commit).not.toHaveBeenCalled(); expect(persist).not.toHaveBeenCalled();
  expect(props.requestLocation).not.toHaveBeenCalled(); expect(props.verifyLocation).not.toHaveBeenCalled(); expect(props.openSupportAbout).not.toHaveBeenCalled();
});
it.each(["no", "unknown"] as const)("commits %s branch through the explicit eligibility boundary", async answer => {
  const initial = draft("legal-choice");
  const { commit, persist } = mount({ initialDraft: initial });
  act(() => mockLawyer.onChange({ ...mockLawyer.legal, hasLawyer: answer }));
  pressContinue();
  await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("legal-offer"));
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({ currentStep: "legal-offer" }), 4, "branch");
  expect(persist).not.toHaveBeenCalled();
});
it("awaits acceptance and opens intake without granting device permission or showing Next Steps", async () => {
  const { commit, props } = mount(); const pending = deferred<BasicPlanRecord>(); commit.mockReturnValueOnce(pending.promise);
  act(() => mockOffer.onChange("accepted")); pressContinue(); pressContinue();
  expect(commit).toHaveBeenCalledTimes(1); expect(screen.getByTestId("support-step")).toHaveTextContent("legal-offer");
  expect(commit.mock.calls[0][2]).toBe("offer"); expect(commit.mock.calls[0][0].stepStatus["legal-intake"]).toBe("unanswered");
  await act(async () => pending.resolve(record(commit.mock.calls[0][0])));
  expect(screen.getByTestId("support-step")).toHaveTextContent("legal-intake");
  expect(screen.queryByTestId("legal-support-next-steps")).toBeNull(); expect(props.requestLocation).not.toHaveBeenCalled();
});
it("declines durably before Heads Up while preserving inactive intake and exact messages", async () => {
  const initial = draft("legal-intake"); initial.currentStep = "legal-offer";
  const { commit, props } = mount({ initialDraft: initial });
  act(() => mockOffer.onChange("declined")); pressContinue();
  await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("heads-up"));
  const submitted = commit.mock.calls[0][0];
  expect(submitted.values.legal.intake).toEqual(initial.values.legal.intake); expect(submitted.messageDrafts).toEqual(initial.messageDrafts);
  expect(props.verifyLocation).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
});
it("keeps a failed decline on the offer and retries the same revision", async () => {
  const { commit } = mount(); commit.mockRejectedValueOnce(new Error("disk"));
  act(() => mockOffer.onChange("declined")); pressContinue();
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.getByTestId("support-step")).toHaveTextContent("legal-offer"); pressContinue();
  await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("heads-up"));
  expect(commit.mock.calls.map(call => call[1])).toEqual([4, 4]);
});
it("records a declined draft before leaving but does not call final intake activation", async () => {
  const { props, persist, commit } = mount();
  act(() => mockOffer.onChange("declined")); fireEvent.press(screen.getByTestId("faq"));
  await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
  expect(persist.mock.calls[0][0].values.legal.supportDecision).toBe("declined"); expect(commit).not.toHaveBeenCalled();
});
it.each(["denied", "unavailable", "error"] as const)("records %s authorization separately without activation", async authorization => {
  const initial = draft("legal-intake"); initial.values.legal.intake.locationAuthorization = "not-requested";
  const { props, persist, commit } = mount({ initialDraft: initial, requestLocation: jest.fn(async () => authorization) });
  await act(async () => mockIntake.onRequestLocation());
  expect(props.requestLocation).toHaveBeenCalledTimes(1); expect(mockIntake.intake.locationPermission).toBe("yes");
  expect(mockIntake.intake.locationAuthorization).toBe(authorization); expect(persist).toHaveBeenCalledTimes(1); expect(commit).not.toHaveBeenCalled();
});
it("requires explicit consent before requesting permission", async () => {
  const initial = draft("legal-intake"); initial.values.legal.intake.locationPermission = "no";
  const { props, persist } = mount({ initialDraft: initial });
  await expect(mockIntake.onRequestLocation()).rejects.toThrow(); expect(props.requestLocation).not.toHaveBeenCalled(); expect(persist).not.toHaveBeenCalled();
});
it("rechecks recorded OS permission before final save and handles revocation without activation", async () => {
  const { props, persist, commit } = mount({ initialDraft: draft("legal-intake"), verifyLocation: jest.fn(async () => "denied") });
  pressContinue(); await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  expect(props.verifyLocation).toHaveBeenCalledTimes(1); expect(commit).not.toHaveBeenCalled();
  expect(mockIntake.intake.locationAuthorization).toBe("denied"); expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
});
it("shows Next Steps only after durable intake save and awaits separate acknowledgement", async () => {
  const { props, persist, commit } = mount({ initialDraft: draft("legal-intake") });
  const pending = deferred<BasicPlanRecord>(); commit.mockReturnValueOnce(pending.promise);
  pressContinue(); await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
  expect(commit.mock.calls[0][2]).toBe("intake");
  await act(async () => pending.resolve(record(commit.mock.calls[0][0])));
  expect(screen.getByTestId("legal-support-next-steps")).toBeTruthy();
  fireEvent.press(screen.getByTestId("faq")); expect(props.onLeave).not.toHaveBeenCalled();
  const acknowledgement = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(acknowledgement.promise);
  pressContinue(); expect(screen.getByTestId("support-step")).toHaveTextContent("legal-intake");
  await act(async () => acknowledgement.resolve(record(persist.mock.calls[0][0], 6)));
  expect(screen.getByTestId("support-step")).toHaveTextContent("heads-up"); expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
});
it("retains Next Steps when acknowledgement fails and allows retry", async () => {
  const initial = draft("legal-intake"); initial.stepStatus["legal-intake"] = "answered";
  const { persist, commit } = mount({ initialDraft: initial }); persist.mockRejectedValueOnce(new Error("disk"));
  expect(screen.getByTestId("legal-support-next-steps")).toBeTruthy(); pressContinue();
  await waitFor(() => expect(screen.getByTestId("legal-support-next-steps")).toBeTruthy());
  await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  pressContinue(); await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("heads-up"));
  expect(commit).not.toHaveBeenCalled(); expect(persist.mock.calls.map(call => call[1])).toEqual([4, 4]);
});
it("gives a new intake contact stable identity without changing the book or message recipients", async () => {
  const initial = draft("legal-intake"); const { persist } = mount({ initialDraft: initial });
  act(() => mockIntake.onChange({ ...mockIntake.intake, emergencyContact: { contactId: "", name: "New Contact", phoneNumber: "2025550112", relationship: "" } }));
  fireEvent.press(screen.getByTestId("faq")); await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  const next = persist.mock.calls[0][0]; expect(next.values.legal.intake.emergencyContact?.contactId).toBe("basic-intake-contact:support-session");
  expect(next.values.contacts).toEqual(initial.values.contacts); expect(next.messageDrafts).toEqual(initial.messageDrafts);
});
it("retained callbacks cannot alter a later support step", async () => {
  const { persist } = mount(); const old = mockOffer.onChange;
  act(() => mockOffer.onChange("accepted")); pressContinue(); await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("legal-intake"));
  act(() => old("declined")); fireEvent.press(screen.getByTestId("back"));
  await waitFor(() => expect(persist).toHaveBeenCalledTimes(1)); expect(persist.mock.calls[0][0].values.legal.supportDecision).toBe("accepted");
});
it("rejects stale revisions and requires reload instead of replaying another branch", async () => {
  const { commit, props } = mount(); commit.mockRejectedValueOnce(new BasicPlanDraftConflictError());
  act(() => mockOffer.onChange("declined")); pressContinue();
  await waitFor(() => expect(screen.getByRole("button", { name: sourceCopy.en.reloadDraft })).toBeTruthy());
  fireEvent.press(screen.getByTestId("back")); fireEvent.press(screen.getByTestId("faq")); expect(commit).toHaveBeenCalledTimes(1); expect(props.onLeave).not.toHaveBeenCalled();
});
it.each(["resolve", "reject"] as const)("discards a late permission %s after session revocation", async outcome => {
  let active = true; const pending = deferred<"granted">();
  const { persist, commit } = mount({ initialDraft: draft("legal-intake"), requestLocation: () => pending.promise, assertCurrent: () => { if (!active) throw new Error("revoked"); } });
  let operation!: Promise<void>; act(() => { operation = mockIntake.onRequestLocation(); }); active = false;
  await act(async () => { if (outcome === "resolve") pending.resolve("granted"); else pending.reject(new Error("late")); await expect(operation).rejects.toThrow(); });
  expect(persist).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled();
});
it("lets authentication removal revoke dirty data without saving or opening links", async () => {
  let active = true; const { persist, commit } = mount({ assertCurrent: () => { if (!active) throw new Error("revoked"); } });
  act(() => mockOffer.onChange("accepted")); active = false;
  await act(async () => mockRemoval({ data: { action: { type: "RESET" } } }));
  expect(mockDispatch).toHaveBeenCalledWith({ type: "RESET" }); expect(persist).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled();
});
it.each(["authorization", "owner"] as const)("repairs an answered intake with invalid %s without a saved modal or navigation lock", async field => {
  const initial = draft("legal-intake"); initial.stepStatus["legal-intake"] = "answered";
  if (field === "authorization") delete initial.values.legal.intake.locationAuthorization;
  else initial.values.owner.firstName = "";
  const { props } = mount({ initialDraft: initial });
  expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
  expect(screen.getByTestId("support-step")).toHaveTextContent(field === "authorization" ? "legal-intake" : "owner");
  fireEvent.press(screen.getByTestId("faq")); await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
});
it("rejects an old offer Continue after opening retained valid intake", async () => {
  const initial = draft("legal-intake"); initial.currentStep = "legal-offer";
  const { props, commit } = mount({ initialDraft: initial });
  const retained = screen.UNSAFE_getAllByType(ActionButton).find(button => button.props.testID === "legal-support-continue")!.props.onPress;
  pressContinue(); await waitFor(() => expect(screen.getByTestId("support-step")).toHaveTextContent("legal-intake"));
  await act(async () => retained());
  expect(commit).toHaveBeenCalledTimes(1); expect(props.verifyLocation).not.toHaveBeenCalled(); expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
});
it("rejects retained Next Steps acknowledgement after the saved modal is dismissed", async () => {
  const initial = draft("legal-intake"); initial.stepStatus["legal-intake"] = "answered";
  const { persist } = mount({ initialDraft: initial });
  const retained = screen.UNSAFE_getAllByType(ActionButton).find(button => button.props.testID === "legal-support-acknowledge")!.props.onPress;
  fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.done }));
  await act(async () => retained()); expect(persist).not.toHaveBeenCalled(); expect(mockIntake.disabled).toBe(false);
});
it.each(["resolve", "reject"] as const)("ignores a late intake commit %s after session revocation", async outcome => {
  let active = true; const pending = deferred<BasicPlanRecord>();
  const { commit } = mount({ initialDraft: draft("legal-intake"), assertCurrent: () => { if (!active) throw new Error("revoked"); } });
  commit.mockReturnValueOnce(pending.promise); pressContinue(); await waitFor(() => expect(commit).toHaveBeenCalledTimes(1)); active = false;
  await act(async () => { if (outcome === "resolve") pending.resolve(record(commit.mock.calls[0][0])); else pending.reject(new Error("late")); });
  expect(screen.queryByTestId("legal-support-next-steps")).toBeNull(); expect(screen.queryByRole("alert")).toBeNull();
});
