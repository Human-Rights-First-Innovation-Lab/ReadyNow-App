import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Keyboard } from "react-native";
import type { NavigationAction } from "@react-navigation/native";
import { BasicPlanSourceJourney } from "../BasicPlanSourceJourney";
import type { BasicPlanSourceJourneyProps } from "../BasicPlanSourceJourney";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../../lib/plan/basic-plan-errors";
import type { BasicPlanDraft, BasicPlanRecord, BasicPlanStep } from "../../../types/basic-plan";
import copy from "../../../app/translations/basic-plan-source.json";
import basicCopy from "../../../app/translations/basic-plan.json";
import personalCopy from "../../../app/translations/basic-plan-personal.json";

const mockDispatch = jest.fn();
let mockPreventRemoval = false;
let mockRemovalHandler: (event: { data: { action: NavigationAction } }) => void;
let mockHardwareBack: () => boolean | null | undefined;
const mockRemoveHardwareBack = jest.fn();

jest.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: mockDispatch }),
  usePreventRemove: (prevent: boolean, handler: typeof mockRemovalHandler) => {
    mockPreventRemoval = prevent;
    mockRemovalHandler = handler;
  },
}));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: jest.fn(() => [true, null]), isLoaded: jest.fn(() => true), loadAsync: jest.fn(async () => undefined) }));
jest.mock("../../account/AccountScreen", () => ({ accountCopyStyle: (isRTL: boolean) => ({ writingDirection: isRTL ? "rtl" : "ltr", textAlign: "auto" }) }));
jest.mock("../BasicPlanShell", () => ({
  BasicPlanShell: ({ children, footer, onBack, onNavigate, step }: {
    children: React.ReactNode; footer?: React.ReactNode; onBack?: () => void;
    onNavigate: (tab: "alert" | "plan" | "faq" | "settings") => void; step: string;
  }) => {
    const { View, Text, Pressable } = jest.requireActual("react-native");
    return <View>
      <Text testID="journey-step">{step}</Text>
      {onBack && <Pressable testID="journey-back" onPress={onBack}><Text>Back</Text></Pressable>}
      {children}{footer}
      {(["alert", "plan", "faq", "settings"] as const).map(tab => <Pressable key={tab} testID={`journey-tab-${tab}`} onPress={() => onNavigate(tab)}><Text>{tab}</Text></Pressable>)}
    </View>;
  },
}));

const snapshot = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const savedRecord = (draft: BasicPlanDraft, revision: number): BasicPlanRecord => ({
  schemaVersion: 1, ownerAccountId: "synthetic-account", revision, draft: snapshot(draft),
});

function draftAt(step: BasicPlanStep): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("synthetic-journey", 4);
  draft.values.owner = { firstName: "Synthetic", middleName: "", lastName: "Owner", hasANumber: "yes", aNumber: "234567890", documents: "Exact document directions" };
  draft.values.medical = { takesMedications: "yes", medications: "Exact medication notes", hasDoctor: "yes", doctor: { firstName: "Synthetic", lastName: "Doctor", phoneNumber: "2025550102" }, otherNeeds: "Exact other needs" };
  for (const source of ["owner", "a-number", "documents", "medications", "doctor", "medical-needs"] as const) draft.stepStatus[source] = "answered";
  draft.currentStep = step;
  return draft;
}

function mount(overrides: Partial<BasicPlanSourceJourneyProps> = {}) {
  const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(async (draft, expectedRevision) => savedRecord(draft, (expectedRevision ?? 0) + 1));
  const props: BasicPlanSourceJourneyProps = {
    language: "en", initialDraft: createEmptyBasicPlanDraft("synthetic-journey"), initialRevision: null,
    persist, assertCurrent: jest.fn(), onLeave: jest.fn(async () => undefined), onReload: jest.fn(), ...overrides,
  };
  const result = render(<BasicPlanSourceJourney {...props} />);
  return { ...result, props, persist: props.persist as typeof persist };
}

function enterOwner() {
  fireEvent.changeText(screen.getByTestId("source-firstName"), "  Synthetic first  ");
  fireEvent.changeText(screen.getByTestId("source-middleName"), "Optional middle");
  fireEvent.changeText(screen.getByTestId("source-lastName"), "Synthetic last");
}

async function continueTo(step: BasicPlanStep) {
  fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
  await waitFor(() => expect(screen.getByTestId("journey-step")).toHaveTextContent(step));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPreventRemoval = false;
  jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    mockHardwareBack = handler;
    return { remove: mockRemoveHardwareBack };
  });
});
afterEach(() => { jest.restoreAllMocks(); });

describe("Basic Plan functional source journey", () => {
  it("does not create or save a draft on mount or typing; the first explicit Continue captures raw fields", async () => {
    const { persist } = mount();
    expect(persist).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: copy.en.continue })).toBeDisabled();
    expect(screen.queryByRole("button", { name: copy.en.skip })).toBeNull();
    enterOwner();
    expect(persist).not.toHaveBeenCalled();
    expect(mockPreventRemoval).toBe(true);
    await continueTo("a-number");
    expect(persist).toHaveBeenCalledTimes(1);
    const [draft, expected] = persist.mock.calls[0];
    expect(expected).toBeNull();
    expect(draft.values.owner).toMatchObject({ firstName: "  Synthetic first  ", middleName: "Optional middle", lastName: "Synthetic last" });
    expect(draft.stepStatus.owner).toBe("answered");
    expect(draft.messageDrafts).toEqual({ personal: null, legal: null });
  });

  it("waits for the durable save, blocks duplicate actions and ignores input changes during that save", async () => {
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    mount({ persist });
    enterOwner();
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("journey-step")).toHaveTextContent("owner");
    expect(screen.getByTestId("source-firstName").props.editable).toBe(false);
    fireEvent.changeText(screen.getByTestId("source-firstName"), "Late keystroke");
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][0].values.owner.firstName).toBe("  Synthetic first  ");
    await act(async () => { save.resolve(savedRecord(persist.mock.calls[0][0], 2)); });
    expect(screen.getByTestId("journey-step")).toHaveTextContent("a-number");
  });

  it("keeps unsaved values and the current position on failure, then retries with the same expected revision", async () => {
    const { persist } = mount({ initialDraft: draftAt("documents"), initialRevision: 8 });
    persist.mockRejectedValueOnce(new Error("Synthetic storage failure"));
    fireEvent.changeText(screen.getByTestId("source-documents"), "  Exact retry text\n原本  ");
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.sourceSaveError));
    expect(screen.getByTestId("journey-step")).toHaveTextContent("documents");
    expect(screen.getByTestId("source-documents").props.value).toBe("  Exact retry text\n原本  ");
    await continueTo("medications");
    expect(persist.mock.calls.map(call => call[1])).toEqual([8, 8]);
    expect(persist.mock.calls[1][0].values.owner.documents).toBe("  Exact retry text\n原本  ");
  });

  it("uses each returned revision for the next action instead of replaying the initial revision", async () => {
    const { persist } = mount({ initialDraft: draftAt("a-number"), initialRevision: 11 });
    persist.mockImplementation(async (draft, expected) => savedRecord(draft, (expected ?? 0) + 3));
    await continueTo("documents");
    await continueTo("medications");
    expect(persist.mock.calls.map(call => call[1])).toEqual([11, 14]);
  });

  it("locks a conflicting editor, preserves unsaved values and requires reload before any more writes or exits", async () => {
    const { persist, props } = mount({ initialDraft: draftAt("doctor"), initialRevision: 8 });
    persist.mockRejectedValueOnce(new BasicPlanDraftConflictError());
    fireEvent.changeText(screen.getByTestId("source-doctorFirstName"), "Unsaved doctor edit");
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.sourceConflictError));
    expect(screen.getByTestId("source-doctorFirstName").props.value).toBe("Unsaved doctor edit");
    expect(screen.getByTestId("source-doctorFirstName").props.editable).toBe(false);
    expect(screen.queryByRole("button", { name: copy.en.continue })).toBeNull();
    fireEvent.changeText(screen.getByTestId("source-doctorFirstName"), "Stale overwrite");
    fireEvent.press(screen.getByTestId("journey-back"));
    fireEvent.press(screen.getByTestId("journey-tab-settings"));
    act(() => { mockHardwareBack(); mockRemovalHandler({ data: { action: { type: "GO_BACK" } } }); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockPreventRemoval).toBe(true);
    fireEvent.press(screen.getByRole("button", { name: copy.en.reloadDraft }));
    expect(props.onReload).toHaveBeenCalledTimes(1);
  });

  it("does not publish a malformed or different-session save result", async () => {
    const { persist } = mount({ initialDraft: draftAt("documents"), initialRevision: 7 });
    persist.mockResolvedValueOnce(savedRecord(createEmptyBasicPlanDraft("different-session"), 8));
    fireEvent.changeText(screen.getByTestId("source-documents"), "Unsaved own text");
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.sourceConflictError));
    expect(screen.getByTestId("source-documents").props.value).toBe("Unsaved own text");
    expect(screen.getByTestId("journey-step")).toHaveTextContent("documents");
  });

  it("persists an explicit No and retains inactive details without affecting custom messages", async () => {
    const initialDraft = draftAt("medications");
    initialDraft.messageDrafts.personal = { generatedText: "Original generated", customText: "Exact customized prose", recipients: [] };
    const { persist } = mount({ initialDraft, initialRevision: 4 });
    fireEvent.press(screen.getByRole("radio", { name: copy.en.no }));
    expect(screen.queryByTestId("source-medications")).toBeNull();
    await continueTo("doctor");
    const saved = persist.mock.calls[0][0];
    expect(saved.values.medical.takesMedications).toBe("no");
    expect(saved.values.medical.medications).toBe("Exact medication notes");
    expect(saved.messageDrafts.personal).toEqual(initialDraft.messageDrafts.personal);
  });

  it("Skip saves partial conditional values and the explicit skipped status before advancing", async () => {
    const { persist } = mount({ initialDraft: draftAt("a-number"), initialRevision: 4 });
    fireEvent.changeText(screen.getByTestId("source-aNumber"), "partial 23");
    expect(screen.getByRole("button", { name: copy.en.continue })).toBeDisabled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.skip }));
    await waitFor(() => expect(screen.getByTestId("journey-step")).toHaveTextContent("documents"));
    const saved = persist.mock.calls[0][0];
    expect(saved.values.owner.hasANumber).toBe("yes");
    expect(saved.values.owner.aNumber).toBe("partial 23");
    expect(saved.stepStatus["a-number"]).toBe("skipped");
  });

  it("Back saves unfinished work, demotes a now-invalid answer and returns to the preceding source form", async () => {
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    mount({ initialDraft: draftAt("doctor"), initialRevision: 4, persist });
    fireEvent.changeText(screen.getByTestId("source-doctorPhoneNumber"), "unfinished");
    fireEvent.press(screen.getByTestId("journey-back"));
    expect(screen.getByTestId("journey-step")).toHaveTextContent("doctor");
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.medical.doctor.phoneNumber).toBe("unfinished");
    expect(submitted.stepStatus.doctor).toBe("unanswered");
    expect(submitted.currentStep).toBe("medications");
    await act(async () => { save.resolve(savedRecord(submitted, 5)); });
    expect(screen.getByTestId("journey-step")).toHaveTextContent("medications");
  });

  it("saves dirty raw work before a tab exit and keeps position if that save fails", async () => {
    const { persist, props } = mount({ initialDraft: draftAt("documents"), initialRevision: 4 });
    persist.mockRejectedValueOnce(new Error("Synthetic write rejection"));
    fireEvent.changeText(screen.getByTestId("source-documents"), "  Partial work\n  ");
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.sourceSaveError));
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(screen.getByTestId("journey-step")).toHaveTextContent("documents");
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
    expect(persist.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(persist.mock.calls[1][0].currentStep).toBe("documents");
    expect(persist.mock.calls[1][0].values.owner.documents).toBe("  Partial work\n  ");
    expect(mockPreventRemoval).toBe(false);
  });

  it("does not write for a clean tab exit or an already selected Plan tab", async () => {
    const { persist, props } = mount({ initialDraft: draftAt("documents"), initialRevision: 4 });
    fireEvent.press(screen.getByTestId("journey-tab-plan"));
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("journey-tab-settings"));
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("settings"));
    expect(persist).not.toHaveBeenCalled();
  });

  it("does not queue competing exits while a previous tab exit is still pending", async () => {
    const exit = deferred<void>();
    const onLeave = jest.fn(() => exit.promise);
    const { persist } = mount({ initialDraft: draftAt("documents"), initialRevision: 4, onLeave });
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    await waitFor(() => expect(onLeave).toHaveBeenCalledWith("faq"));
    fireEvent.press(screen.getByTestId("journey-tab-settings"));
    fireEvent.press(screen.getByTestId("journey-tab-alert"));
    await act(async () => { await Promise.resolve(); });
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(persist).not.toHaveBeenCalled();
    await act(async () => { exit.resolve(); });
  });

  it("recovers an unsuccessful tab exit and allows retry without rewriting clean source data", async () => {
    const onLeave = jest.fn<Promise<void>, [Parameters<BasicPlanSourceJourneyProps["onLeave"]>[0]]>()
      .mockRejectedValueOnce(new Error("Synthetic navigation rejection"))
      .mockResolvedValue(undefined);
    const { persist } = mount({ initialDraft: draftAt("documents"), initialRevision: 4, onLeave });
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(copy.en.sourceSaveError));
    expect(screen.getByTestId("source-documents").props.editable).toBe(true);
    fireEvent.press(screen.getByTestId("journey-tab-settings"));
    await waitFor(() => expect(onLeave).toHaveBeenLastCalledWith("settings"));
    expect(onLeave).toHaveBeenCalledTimes(2);
    expect(persist).not.toHaveBeenCalled();
  });

  it.each([
    ["preparation", "preparation"], ["import", "importPlan"], ["saved-messages", "savedMessages"],
  ] as const)("saves source edits before using the %s plan option", async (destination, labelKey) => {
    const { persist, props } = mount({ initialDraft: draftAt("documents"), initialRevision: 4 });
    fireEvent.changeText(screen.getByTestId("source-documents"), "Exact work before options");
    fireEvent.press(screen.getByRole("button", { name: copy.en.planOptions }));
    fireEvent.press(screen.getByRole("button", { name: basicCopy.en[labelKey] }));
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith(destination));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][0].currentStep).toBe("documents");
    expect(persist.mock.calls[0][0].values.owner.documents).toBe("Exact work before options");
  });

  it("ignores an exit rejection after its session is revoked", async () => {
    let current = true;
    const exit = deferred<void>();
    const onLeave = jest.fn(() => exit.promise);
    mount({ initialDraft: draftAt("documents"), initialRevision: 4, onLeave, assertCurrent: () => { if (!current) throw new Error("Revoked"); } });
    fireEvent.press(screen.getByTestId("journey-tab-faq"));
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1));
    current = false;
    await act(async () => { exit.reject(new Error("Revoked exit")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("routes hardware Back through the awaited source save and cleans up its subscription", async () => {
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    const { unmount } = mount({ initialDraft: draftAt("documents"), initialRevision: 4, persist });
    fireEvent.changeText(screen.getByTestId("source-documents"), "Hardware Back raw text");
    act(() => { expect(mockHardwareBack()).toBe(true); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("journey-step")).toHaveTextContent("documents");
    await act(async () => { save.resolve(savedRecord(persist.mock.calls[0][0], 5)); });
    expect(screen.getByTestId("journey-step")).toHaveTextContent("a-number");
    expect(persist.mock.calls[0][0].values.owner.documents).toBe("Hardware Back raw text");
    unmount();
    expect(mockRemoveHardwareBack).toHaveBeenCalledTimes(1);
  });

  it("saves owner work before hardware Back leaves for the introduction without answering it", async () => {
    const { persist, props } = mount();
    fireEvent.changeText(screen.getByTestId("source-firstName"), "Unfinished owner");
    act(() => { mockHardwareBack(); });
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("introduction"));
    expect(persist.mock.calls[0][0].stepStatus.owner).toBe("unanswered");
    expect(persist.mock.calls[0][0].values.owner.firstName).toBe("Unfinished owner");
  });

  it("holds an external removal until dirty work is saved, then disables the guard before dispatching", async () => {
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    mount({ initialDraft: draftAt("documents"), initialRevision: 4, persist });
    fireEvent.changeText(screen.getByTestId("source-documents"), "Removal text");
    const action: NavigationAction = { type: "GO_BACK" };
    expect(mockPreventRemoval).toBe(true);
    act(() => { mockRemovalHandler({ data: { action } }); });
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(1);
    mockDispatch.mockImplementation(() => { expect(mockPreventRemoval).toBe(false); });
    await act(async () => { save.resolve(savedRecord(persist.mock.calls[0][0], 5)); });
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("allows authentication-driven removal after revocation without replaying private work", async () => {
    let current = true;
    const { persist } = mount({ assertCurrent: () => { if (!current) throw new Error("Revoked"); } });
    fireEvent.changeText(screen.getByTestId("source-firstName"), "Private unfinished value");
    current = false;
    const action: NavigationAction = { type: "RESET", payload: { routes: [{ name: "phone-auth" }] } };
    await act(async () => { mockRemovalHandler({ data: { action } }); });
    expect(mockDispatch).toHaveBeenCalledWith(action);
    expect(persist).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)("ignores a late save %s after unmount", async settlement => {
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    const { props, unmount } = mount({ persist });
    enterOwner();
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    unmount();
    await act(async () => {
      if (settlement === "resolve") save.resolve(savedRecord(persist.mock.calls[0][0], 2));
      else save.reject(new Error("Late synthetic failure"));
    });
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(props.onReload).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)("does not publish or retry a late save %s after session revocation", async settlement => {
    let current = true;
    const save = deferred<BasicPlanRecord>();
    const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(() => save.promise);
    const { props } = mount({ persist, assertCurrent: () => { if (!current) throw new Error("Revoked"); } });
    enterOwner();
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    current = false;
    await act(async () => {
      if (settlement === "resolve") save.resolve(savedRecord(persist.mock.calls[0][0], 2));
      else save.reject(new Error("Late synthetic failure"));
    });
    expect(screen.getByTestId("journey-step")).toHaveTextContent("owner");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(props.onLeave).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.continue }));
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("completes six functional forms into Personal Message review without publishing or setting readiness", async () => {
    const initialDraft = createEmptyBasicPlanDraft("full-synthetic-journey");
    const before = snapshot(initialDraft);
    const { persist, props } = mount({ initialDraft });
    enterOwner();
    await continueTo("a-number");
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    fireEvent.changeText(screen.getByTestId("source-aNumber"), "234567890");
    await continueTo("documents");
    fireEvent.changeText(screen.getByTestId("source-documents"), "Exact document access\n原本");
    await continueTo("medications");
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    fireEvent.changeText(screen.getByTestId("source-medications"), "Exact medication details\nدواء");
    await continueTo("doctor");
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    fireEvent.changeText(screen.getByTestId("source-doctorFirstName"), "Synthetic");
    fireEvent.changeText(screen.getByTestId("source-doctorLastName"), "Doctor");
    fireEvent.changeText(screen.getByTestId("source-doctorPhoneNumber"), "+1 (202) 555-0102");
    await continueTo("medical-needs");
    fireEvent.changeText(screen.getByTestId("source-otherNeeds"), "Exact other needs\n보조 기구");
    await continueTo("personal-message");
    expect(screen.getByTestId("personal-message-form")).toBeTruthy();
    expect(screen.getByTestId("personal-message-text")).toHaveTextContent(/Synthetic first Optional middle Synthetic last/);
    expect(screen.getByRole("button", { name: personalCopy.en.saveMessage })).toBeDisabled();
    expect(persist.mock.calls.map(call => call[1])).toEqual([null, 1, 2, 3, 4, 5]);
    const submitted = persist.mock.calls[5][0];
    expect(submitted.currentStep).toBe("personal-message");
    expect(submitted.values.medical.doctor.phoneNumber).toBe("+1 (202) 555-0102");
    expect(submitted.messageDrafts).toEqual({ personal: null, legal: null });
    expect(submitted.values.contacts).toEqual([]);
    expect(submitted.values.legal).toEqual(before.values.legal);
    expect(submitted.stepStatus["personal-message"]).toBe("unanswered");
    expect(initialDraft).toEqual(before);
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(6);
  });
});
