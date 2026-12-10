import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Keyboard } from "react-native";
import type { NavigationAction } from "@react-navigation/native";
import { BasicPlanSourceJourney } from "../BasicPlanSourceJourney";
import type { BasicPlanSourceJourneyProps } from "../BasicPlanSourceJourney";
import type { PersonalMessageFormProps } from "../PersonalMessageForm";
import { createEmptyBasicPlanDraft, getBasicPlanMessageText } from "../../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../../lib/plan/basic-plan-errors";
import { contactToRecipient, createPersonalContact, generatePersonalMessage } from "../../../lib/plan/personal-message";
import type { BasicPlanDraft, BasicPlanRecord, BasicPlanSavedMessageSnapshot } from "../../../types/basic-plan";
import personalCopy from "../../../app/translations/basic-plan-personal.json";
import sourceCopy from "../../../app/translations/basic-plan-source.json";

let mockForm: PersonalMessageFormProps;
let mockPreventRemoval = false;
let mockRemovalHandler: (event: { data: { action: NavigationAction } }) => void;
let mockHardwareBack: () => boolean | null | undefined;
const mockDispatch = jest.fn();
const mockRemoveBack = jest.fn();

jest.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: mockDispatch }),
  usePreventRemove: (prevent: boolean, handler: typeof mockRemovalHandler) => { mockPreventRemoval = prevent; mockRemovalHandler = handler; },
}));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: jest.fn(() => [true, null]), isLoaded: jest.fn(() => true), loadAsync: jest.fn(async () => undefined) }));
jest.mock("../BasicPlanShell", () => ({ BasicPlanShell: ({ children, footer, onBack, onNavigate, step }: {
  children: React.ReactNode; footer?: React.ReactNode; onBack?: () => void;
  onNavigate: (tab: "alert" | "plan" | "faq" | "settings") => void; step: string;
}) => {
  const { View, Text, Pressable } = jest.requireActual("react-native");
  return <View><Text testID="personal-journey-step">{step}</Text>
    <Pressable testID="personal-journey-back" onPress={onBack}><Text>Back</Text></Pressable>
    {children}{footer}
    {(["alert", "plan", "faq", "settings"] as const).map(tab => <Pressable key={tab} testID={`personal-journey-tab-${tab}`} onPress={() => onNavigate(tab)}><Text>{tab}</Text></Pressable>)}
  </View>;
} }));
jest.mock("../PersonalMessageForm", () => ({ PersonalMessageForm: (props: PersonalMessageFormProps) => {
  mockForm = props;
  const { Text } = jest.requireActual("react-native");
  return <Text testID="controller-personal-form">{props.message.customText ?? props.message.generatedText}</Text>;
} }));
jest.mock("../BasicPlanSourceForm", () => ({ BasicPlanSourceForm: ({ step }: { step: string }) => {
  const { Text } = jest.requireActual("react-native");
  return <Text testID="controller-source-form">{step}</Text>;
} }));

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const record = (draft: BasicPlanDraft, revision: number): BasicPlanRecord => ({
  schemaVersion: 1, ownerAccountId: "synthetic-p4-owner", revision, draft: clone(draft),
});
const firstContact = () => createPersonalContact("existing-a", { firstName: "Existing", lastName: "Person", phoneNumber: "+12025550101", relationship: "Friend" });
const secondContact = () => createPersonalContact("existing-b", { firstName: "Other", lastName: "Person", phoneNumber: "+12025550102", relationship: "Family" });

function personalDraft(): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("p4-controller-session", 4);
  draft.values.owner = { firstName: "Synthetic", middleName: "", lastName: "Owner", hasANumber: "no", aNumber: "", documents: "" };
  draft.values.medical.takesMedications = "no";
  draft.values.medical.hasDoctor = "no";
  draft.stepStatus.owner = "answered";
  draft.stepStatus["a-number"] = "answered";
  draft.stepStatus.documents = "skipped";
  draft.stepStatus.medications = "answered";
  draft.stepStatus.doctor = "answered";
  draft.stepStatus["medical-needs"] = "skipped";
  draft.currentStep = "personal-message";
  draft.values.contacts = [firstContact(), secondContact()];
  draft.messageDrafts.personal = {
    generatedText: generatePersonalMessage(draft, "en").text,
    customText: "  Authoritative custom body\nرسالة  ",
    recipients: [contactToRecipient(firstContact())],
  };
  return draft;
}

function publishedRecord(draft: BasicPlanDraft, revision: number): BasicPlanRecord {
  const next = clone(draft);
  const message = next.messageDrafts.personal!;
  const saved: BasicPlanSavedMessageSnapshot = {
    id: "basic-personal:p4-controller-session", topic: "Personal Emergency", message: getBasicPlanMessageText(message),
    contacts: message.recipients.map(recipient => ({ id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber })),
  };
  message.publication = { messageId: saved.id, partitionPhone: "+12025550999", lastSavedSnapshot: saved, pending: null };
  next.stepStatus["personal-message"] = "answered";
  next.currentStep = "personal-message";
  return record(next, revision);
}

function mount(overrides: Partial<BasicPlanSourceJourneyProps> = {}) {
  const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(async (draft, revision) => record(draft, (revision ?? 0) + 1));
  const publishPersonal = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number]>(async (draft, revision) => publishedRecord(draft, revision + 2));
  const props: BasicPlanSourceJourneyProps = {
    language: "en", initialDraft: personalDraft(), initialRevision: 4,
    persist, publishPersonal, reloadPersonal: jest.fn(), createContactId: jest.fn(() => "new-supplied-id"),
    assertCurrent: jest.fn(), onLeave: jest.fn(async () => undefined), onReload: jest.fn(), ...overrides,
  };
  return { ...render(<BasicPlanSourceJourney {...props} />), props,
    persist: props.persist as typeof persist, publish: props.publishPersonal as typeof publishPersonal,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPreventRemoval = false;
  jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => { mockHardwareBack = handler; return { remove: mockRemoveBack }; });
});
afterEach(() => { jest.restoreAllMocks(); });

describe("P4 Personal Message controller boundaries", () => {
  it("opens existing authoritative text without saving or publishing on entry/source changes", () => {
    const initialDraft = personalDraft();
    initialDraft.values.owner.firstName = "Updated source";
    const before = clone(initialDraft);
    const view = mount({ initialDraft });
    expect(mockForm.message).toEqual(before.messageDrafts.personal);
    expect(mockForm.sourceChanged).toBe(true);
    expect(mockForm.generated.text).toContain("Updated source Owner");
    expect(view.persist).not.toHaveBeenCalled();
    expect(view.publish).not.toHaveBeenCalled();
    expect(initialDraft).toEqual(before);
  });

  it("durably saves exact edited prose before replacing the visible baseline and uses the returned revision next", async () => {
    const save = deferred<BasicPlanRecord>();
    const { persist, publish } = mount();
    persist.mockReturnValueOnce(save.promise);
    let operation!: Promise<void>;
    const exact = "  Exact edited body\n原本\nرسالة  ";
    act(() => { operation = mockForm.onApplyMessage(exact); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][1]).toBe(4);
    expect(persist.mock.calls[0][0].messageDrafts.personal?.customText).toBe(exact);
    expect(mockForm.message.customText).toBe(personalDraft().messageDrafts.personal?.customText);
    expect(mockForm.disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 9)); await operation; });
    expect(mockForm.message.customText).toBe(exact);
    expect(mockForm.disabled).toBe(false);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0][1]).toBe(9);
    expect(publish.mock.calls[0][0].messageDrafts.personal?.customText).toBe(exact);
  });

  it("keeps old text on a failed edit save and allows exact retry without advancing or publishing", async () => {
    const { persist, publish } = mount();
    persist.mockRejectedValueOnce(new Error("Synthetic native save failure"));
    const exact = "Uncommitted exact editor text\n  ";
    await act(async () => { await expect(mockForm.onApplyMessage(exact)).rejects.toThrow(); });
    expect(mockForm.message.customText).toBe(personalDraft().messageDrafts.personal?.customText);
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    await act(async () => { await mockForm.onApplyMessage(exact); });
    expect(persist.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(mockForm.message.customText).toBe(exact);
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("personal-message");
    expect(publish).not.toHaveBeenCalled();
  });

  it("replaces custom edits only through explicit regeneration and only after its draft save", async () => {
    const initialDraft = personalDraft();
    initialDraft.values.owner.firstName = "Changed source";
    const save = deferred<BasicPlanRecord>();
    const { persist, publish } = mount({ initialDraft });
    persist.mockReturnValueOnce(save.promise);
    let operation!: Promise<void>;
    act(() => { operation = mockForm.onRegenerate(); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.messageDrafts.personal?.customText).toBeNull();
    expect(submitted.messageDrafts.personal?.generatedText).toBe(generatePersonalMessage(initialDraft, "en").text);
    expect(submitted.messageDrafts.personal?.recipients).toEqual(initialDraft.messageDrafts.personal?.recipients);
    expect(mockForm.message.customText).toBe(initialDraft.messageDrafts.personal?.customText);
    await act(async () => { save.resolve(record(submitted, 5)); await operation; });
    expect(mockForm.message.customText).toBeNull();
    expect(mockForm.sourceChanged).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });

  it("awaits publication, blocks duplicate saves and shows success only after the committed result", async () => {
    const publication = deferred<BasicPlanRecord>();
    const { publish, persist, props } = mount();
    publish.mockReturnValueOnce(publication.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    fireEvent.press(screen.getByTestId("personal-journey-back"));
    fireEvent.press(screen.getByTestId("personal-journey-tab-faq"));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(persist).not.toHaveBeenCalled();
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(mockForm.disabled).toBe(true);
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    await act(async () => { publication.resolve(publishedRecord(publish.mock.calls[0][0], 6)); });
    expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy();
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("personal-message");
    expect(mockForm.message.publication?.lastSavedSnapshot?.message).toBe(personalDraft().messageDrafts.personal?.customText);
  });

  it("advances to legal only after Got It durably saves the cursor, retaining the modal on failure", async () => {
    const { publish, persist } = mount();
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy());
    const stalePersonalForm = mockForm;
    persist.mockRejectedValueOnce(new Error("Synthetic cursor save failure"));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.gotIt }));
    await waitFor(() => expect(screen.getAllByRole("alert").some(item => item.props.children === sourceCopy.en.sourceSaveError)).toBe(true));
    expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy();
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("personal-message");
    const next = deferred<BasicPlanRecord>();
    persist.mockReturnValueOnce(next.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.gotIt }));
    expect(persist.mock.calls[1][1]).toBe(6);
    expect(persist.mock.calls[1][0].currentStep).toBe("legal-choice");
    expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy();
    await act(async () => { next.resolve(record(persist.mock.calls[1][0], 7)); });
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("legal-choice");
    expect(publish).toHaveBeenCalledTimes(1);
    await act(async () => { await expect(stalePersonalForm.onApplyMessage("Late prior-step edit")).rejects.toThrow(); });
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it("does not claim success or advance after publication failure, and retries the same review", async () => {
    const { publish, persist } = mount();
    publish.mockRejectedValueOnce(new Error("Synthetic publication failure"));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(personalCopy.en.publicationSaveError));
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("personal-message");
    expect(mockForm.disabled).toBe(true);
    await act(async () => { await expect(mockForm.onApplyMessage("New text after uncertain publication")).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy());
    expect(publish.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(publish.mock.calls[1][0]).toEqual(publish.mock.calls[0][0]);
  });

  it("locks a conflicting saved message until explicit reload and adopts only the returned reviewed version", async () => {
    const { publish, persist, props } = mount();
    publish.mockRejectedValueOnce(Object.assign(new Error("Synthetic saved-message conflict"), { code: "personal-message-conflict" }));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(personalCopy.en.personalConflictError));
    expect(mockForm.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: personalCopy.en.saveMessage })).toBeNull();
    await act(async () => { await expect(mockForm.onApplyMessage("Stale sheet callback")).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    const reload = deferred<BasicPlanRecord>();
    jest.mocked(props.reloadPersonal!).mockReturnValueOnce(reload.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.reloadSavedVersion }));
    expect(props.reloadPersonal).toHaveBeenCalledWith(4);
    const refreshed = personalDraft();
    refreshed.messageDrafts.personal!.customText = "Exact external edit\n  ";
    await act(async () => { reload.resolve(publishedRecord(refreshed, 7)); });
    expect(mockForm.message.customText).toBe("Exact external edit\n  ");
    expect(mockForm.disabled).toBe(false);
    expect(screen.getByText(personalCopy.en.personalReloadNotice)).toBeTruthy();
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("keeps prepared publication contents read-only while permitting explicit retry/reload", async () => {
    const initial = publishedRecord(personalDraft(), 5).draft!;
    const binding = initial.messageDrafts.personal!.publication!;
    binding.pending = { before: binding.lastSavedSnapshot, after: { ...binding.lastSavedSnapshot!, message: "Prepared exact review" } };
    const { publish, persist, props } = mount({ initialDraft: initial, initialRevision: 5 });
    expect(mockForm.disabled).toBe(true);
    expect(screen.getByText(personalCopy.en.pendingSave)).toBeTruthy();
    expect(screen.getByRole("button", { name: personalCopy.en.reloadSavedVersion })).toBeTruthy();
    await act(async () => { await expect(mockForm.onApplyMessage("Forbidden stale edit")).rejects.toThrow(); });
    await act(async () => { await expect(mockForm.onRegenerate()).rejects.toThrow(); });
    await act(async () => { await expect(mockForm.onSelectExistingContact("existing-b")).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(mockForm.message.customText).toBe(initial.messageDrafts.personal!.customText);
  });

  it("requires a draft reload after a record conflict and ignores stale callbacks/Back/tab writes", async () => {
    const { persist, props } = mount();
    persist.mockRejectedValueOnce(new BasicPlanDraftConflictError());
    await act(async () => { await expect(mockForm.onApplyMessage("Unsaved conflicting prose")).rejects.toThrow(); });
    expect(mockForm.disabled).toBe(true);
    fireEvent.press(screen.getByTestId("personal-journey-back"));
    fireEvent.press(screen.getByTestId("personal-journey-tab-faq"));
    act(() => { mockHardwareBack(); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(props.onLeave).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.reloadDraft }));
    expect(props.onReload).toHaveBeenCalledTimes(1);
  });

  it("saves a new reusable contact and explicit assignment together before acknowledging Add", async () => {
    const { persist, props, publish } = mount();
    const save = deferred<BasicPlanRecord>();
    persist.mockReturnValueOnce(save.promise);
    let acknowledged = false;
    let operation!: Promise<void>;
    act(() => { operation = mockForm.onApplyContact({ firstName: "New First", lastName: "New Last", phoneNumber: "(202) 555-0103", relationship: "Trusted" }).then(() => { acknowledged = true; }); });
    const submitted = persist.mock.calls[0][0];
    expect(props.createContactId).toHaveBeenCalledTimes(1);
    expect(submitted.values.contacts).toHaveLength(3);
    expect(submitted.messageDrafts.personal?.recipients.map(recipient => recipient.contactId)).toEqual(["existing-a", "new-supplied-id"]);
    expect(submitted.messageDrafts.personal?.recipients[1].phoneNumber).toBe("+12025550103");
    expect(acknowledged).toBe(false);
    expect(mockForm.contacts).toHaveLength(2);
    await act(async () => { save.resolve(record(submitted, 5)); await operation; });
    expect(acknowledged).toBe(true);
    expect(mockForm.contacts).toHaveLength(3);
    expect(mockForm.message.recipients).toHaveLength(2);
    expect(publish).not.toHaveBeenCalled();
  });

  it("edits only the invoking Personal snapshot while retaining legal snapshots, other contacts and prose", async () => {
    const initial = personalDraft();
    initial.messageDrafts.legal = { generatedText: "Legal baseline", customText: "Exact legal prose", recipients: [contactToRecipient(firstContact())] };
    initial.values.legal.sharedContact = contactToRecipient(firstContact());
    initial.values.legal.intake.emergencyContact = contactToRecipient(firstContact());
    const before = clone(initial);
    const { persist, publish } = mount({ initialDraft: initial });
    await act(async () => { await mockForm.onApplyContact({ id: "existing-a", firstName: "Edited", lastName: "Name", phoneNumber: "2025550108", relationship: "Edited relationship" }); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.contacts[0].displayName).toBe("Edited Name");
    expect(submitted.values.contacts[1]).toEqual(before.values.contacts[1]);
    expect(submitted.messageDrafts.personal?.recipients[0]).toMatchObject({ contactId: "existing-a", name: "Edited Name", phoneNumber: "+12025550108" });
    expect(submitted.messageDrafts.personal?.customText).toBe(before.messageDrafts.personal?.customText);
    expect(submitted.messageDrafts.legal).toEqual(before.messageDrafts.legal);
    expect(submitted.values.legal).toEqual(before.values.legal);
    expect(publish).not.toHaveBeenCalled();
  });

  it("persists an explicit existing-contact choice without creating or merging a new identity", async () => {
    const { persist, props } = mount();
    await act(async () => { await mockForm.onSelectExistingContact("existing-b"); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.contacts).toEqual(personalDraft().values.contacts);
    expect(submitted.messageDrafts.personal?.recipients.map(recipient => recipient.contactId)).toEqual(["existing-a", "existing-b"]);
    expect(props.createContactId).not.toHaveBeenCalled();
  });

  it("explicitly replaces only the invoking recipient when reusing a same-number ReadyNow contact", async () => {
    const initial = personalDraft();
    initial.values.legal.sharedContact = contactToRecipient(firstContact());
    const { persist, props } = mount({ initialDraft: initial });
    await act(async () => { await mockForm.onSelectExistingContact("existing-b", "existing-a"); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.messageDrafts.personal?.recipients).toEqual([contactToRecipient(secondContact())]);
    expect(submitted.values.contacts).toEqual(initial.values.contacts);
    expect(submitted.values.legal.sharedContact).toEqual(initial.values.legal.sharedContact);
    expect(props.createContactId).not.toHaveBeenCalled();
  });

  it("does not acknowledge a failed contact assignment or change the displayed address book", async () => {
    const { persist, publish } = mount();
    persist.mockRejectedValueOnce(new Error("Synthetic contact save failure"));
    await act(async () => { await expect(mockForm.onApplyContact({ firstName: "New", lastName: "Contact", phoneNumber: "2025550103", relationship: "Trusted" })).rejects.toThrow(); });
    expect(mockForm.contacts).toEqual(personalDraft().values.contacts);
    expect(mockForm.message.recipients).toEqual(personalDraft().messageDrafts.personal!.recipients);
    expect(publish).not.toHaveBeenCalled();
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
  });

  it("rejects a duplicate number instead of silently merging a new contact", async () => {
    const { persist } = mount();
    await act(async () => { await expect(mockForm.onApplyContact({ firstName: "Different identity", lastName: "", phoneNumber: "202-555-0101", relationship: "Different" })).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    expect(mockForm.contacts).toEqual(personalDraft().values.contacts);
    expect(mockForm.message.recipients).toEqual(personalDraft().messageDrafts.personal!.recipients);
  });

  it("saves unsaved recipient removal before Back and tab exit without publishing or selecting every contact", async () => {
    const { persist, publish, props } = mount();
    act(() => { mockForm.onChange({ ...mockForm.message, recipients: [] }); });
    expect(mockPreventRemoval).toBe(true);
    fireEvent.press(screen.getByTestId("personal-journey-tab-plan"));
    expect(persist).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("personal-journey-tab-faq"));
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
    expect(persist.mock.calls[0][0].messageDrafts.personal?.recipients).toEqual([]);
    expect(persist.mock.calls[0][0].values.contacts).toHaveLength(2);
    expect(persist.mock.calls[0][0].currentStep).toBe("personal-message");
    expect(publish).not.toHaveBeenCalled();
  });

  it("uses awaited Back to retain reviewed text/selection and return to Medical Needs", async () => {
    const { persist } = mount();
    const save = deferred<BasicPlanRecord>();
    persist.mockReturnValueOnce(save.promise);
    act(() => { mockForm.onChange({ ...mockForm.message, recipients: [] }); });
    fireEvent.press(screen.getByTestId("personal-journey-back"));
    expect(persist.mock.calls[0][0].currentStep).toBe("medical-needs");
    expect(persist.mock.calls[0][0].messageDrafts.personal?.recipients).toEqual([]);
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("personal-message");
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 5)); });
    expect(screen.getByTestId("personal-journey-step")).toHaveTextContent("medical-needs");
  });

  it.each(["resolve", "reject"] as const)("does not apply a late publication %s after session revocation", async settlement => {
    let current = true;
    const publication = deferred<BasicPlanRecord>();
    const { publish, props } = mount({ assertCurrent: () => { if (!current) throw new Error("Session revoked"); } });
    publish.mockReturnValueOnce(publication.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    current = false;
    await act(async () => {
      if (settlement === "resolve") publication.resolve(publishedRecord(publish.mock.calls[0][0], 6));
      else publication.reject(new Error("Late native failure"));
    });
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(mockForm.message.publication).toBeUndefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not replay an unsaved recipient selection during authentication-driven removal", async () => {
    let current = true;
    const { persist } = mount({ assertCurrent: () => { if (!current) throw new Error("Revoked"); } });
    act(() => { mockForm.onChange({ ...mockForm.message, recipients: [] }); });
    current = false;
    const action: NavigationAction = { type: "RESET", payload: { routes: [{ name: "phone-auth" }] } };
    await act(async () => { mockRemovalHandler({ data: { action } }); });
    expect(mockDispatch).toHaveBeenCalledWith(action);
    expect(persist).not.toHaveBeenCalled();
  });
});
