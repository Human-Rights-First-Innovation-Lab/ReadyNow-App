import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BackHandler, Keyboard } from "react-native";
import type { NavigationAction } from "@react-navigation/native";
import { BasicPlanSourceJourney, type BasicPlanSourceJourneyProps } from "../BasicPlanSourceJourney";
import type { BasicPlanLegalFormProps } from "../BasicPlanLegalForm";
import type { SharedLegalContactFormProps } from "../SharedLegalContactForm";
import type { LegalMessageFormProps } from "../LegalMessageForm";
import { createEmptyBasicPlanDraft, getBasicPlanMessageText } from "../../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../../lib/plan/basic-plan-errors";
import { generateLegalMessage, getLegalLawyerRecipient } from "../../../lib/plan/basic-plan-legal";
import { contactToRecipient, createPersonalContact } from "../../../lib/plan/personal-message";
import type { BasicPlanDraft, BasicPlanRecord, BasicPlanSavedMessageSnapshot } from "../../../types/basic-plan";
import legalCopy from "../../../app/translations/basic-plan-legal.json";
import personalCopy from "../../../app/translations/basic-plan-personal.json";
import sourceCopy from "../../../app/translations/basic-plan-source.json";
import supportCopy from "../../../app/translations/basic-plan-support.json";

let mockLegalForm: BasicPlanLegalFormProps;
let mockSharedForm: SharedLegalContactFormProps;
let mockMessageForm: LegalMessageFormProps;
let mockPreventRemoval = false;
let mockRemovalHandler: (event: { data: { action: NavigationAction } }) => void;
let mockHardwareBack: () => boolean | null | undefined;
const mockDispatch = jest.fn();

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
  return <View><Text testID="legal-journey-step">{step}</Text>
    <Pressable testID="legal-journey-back" onPress={onBack}><Text>Back</Text></Pressable>
    {children}{footer}
    {(["alert", "plan", "faq", "settings"] as const).map(tab => <Pressable key={tab} testID={`legal-journey-tab-${tab}`} onPress={() => onNavigate(tab)}><Text>{tab}</Text></Pressable>)}
  </View>;
} }));
jest.mock("../BasicPlanLegalForm", () => ({ BasicPlanLegalForm: (props: BasicPlanLegalFormProps) => {
  mockLegalForm = props;
  const { Text } = jest.requireActual("react-native");
  return <Text testID="controller-legal-form">{props.legal.hasLawyer}</Text>;
} }));
jest.mock("../SharedLegalContactForm", () => ({ SharedLegalContactForm: (props: SharedLegalContactFormProps) => {
  mockSharedForm = props;
  const { Text } = jest.requireActual("react-native");
  return <Text testID="controller-shared-form">{props.sharedContact?.name ?? "No shared contact"}</Text>;
} }));
jest.mock("../LegalMessageForm", () => ({ LegalMessageForm: (props: LegalMessageFormProps) => {
  mockMessageForm = props;
  const { Text } = jest.requireActual("react-native");
  return <Text testID="controller-legal-message">{props.message.customText ?? props.message.generatedText}</Text>;
} }));
jest.mock("../PersonalMessageForm", () => ({ PersonalMessageForm: () => {
  const { Text } = jest.requireActual("react-native"); return <Text testID="controller-personal-form">Personal</Text>;
} }));
jest.mock("../BasicPlanSourceForm", () => ({ BasicPlanSourceForm: ({ step }: { step: string }) => {
  const { Text } = jest.requireActual("react-native"); return <Text testID="controller-source-form">{step}</Text>;
} }));

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const record = (draft: BasicPlanDraft, revision: number): BasicPlanRecord => ({ schemaVersion: 1, ownerAccountId: "synthetic-p5-owner", revision, draft: clone(draft) });
const firstContact = () => createPersonalContact("existing-a", { firstName: "Existing", lastName: "Person", phoneNumber: "+12025550101", relationship: "Friend" });
const secondContact = () => createPersonalContact("existing-b", { firstName: "Other", lastName: "Person", phoneNumber: "+12025550102", relationship: "Family" });

function legalDraft(step: BasicPlanDraft["currentStep"] = "legal-message"): BasicPlanDraft {
  const draft = createEmptyBasicPlanDraft("p5-controller-session", 4);
  draft.values.owner = { firstName: "Synthetic", middleName: "", lastName: "Owner", hasANumber: "no", aNumber: "", documents: "" };
  draft.values.medical.takesMedications = "no";
  draft.values.medical.hasDoctor = "no";
  for (const source of ["owner", "a-number", "medications", "doctor", "personal-message"] as const) draft.stepStatus[source] = "answered";
  draft.stepStatus.documents = "skipped";
  draft.stepStatus["medical-needs"] = "skipped";
  draft.values.contacts = [firstContact(), secondContact()];
  draft.messageDrafts.personal = { generatedText: "Personal baseline", customText: "Exact Personal prose", recipients: [contactToRecipient(firstContact())] };
  draft.values.legal = { ...draft.values.legal, hasLawyer: "yes", lawyer: { firstName: "Synthetic", lastName: "Lawyer", phoneNumber: "2025550103", practice: "Practice" } };
  draft.stepStatus["legal-choice"] = "answered";
  draft.stepStatus["lawyer-details"] = "answered";
  draft.stepStatus["share-contact"] = "answered";
  draft.messageDrafts.legal = { generatedText: generateLegalMessage(draft, "en").text, customText: "  Exact Legal prose\nرسالة  ", recipients: [getLegalLawyerRecipient(draft)] };
  draft.currentStep = step;
  return draft;
}

function publishedRecord(draft: BasicPlanDraft, revision: number): BasicPlanRecord {
  const next = clone(draft);
  const message = next.messageDrafts.legal!;
  const saved: BasicPlanSavedMessageSnapshot = {
    id: "basic-legal:p5-controller-session", topic: "Legal Support", message: getBasicPlanMessageText(message),
    contacts: message.recipients.map(recipient => ({ id: recipient.contactId, name: recipient.name, phoneNumber: recipient.phoneNumber })),
  };
  message.publication = { messageId: saved.id, partitionPhone: "+12025550999", lastSavedSnapshot: saved, pending: null };
  next.stepStatus["legal-message"] = "answered";
  next.currentStep = "legal-message";
  return record(next, revision);
}

function mount(overrides: Partial<BasicPlanSourceJourneyProps> = {}) {
  const persist = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number | null]>(async (draft, revision) => record(draft, (revision ?? 0) + 1));
  const publishLegal = jest.fn<Promise<BasicPlanRecord>, [BasicPlanDraft, number]>(async (draft, revision) => publishedRecord(draft, revision + 2));
  const props: BasicPlanSourceJourneyProps = {
    language: "en", initialDraft: legalDraft(), initialRevision: 4, persist, publishLegal, publishPersonal: jest.fn(),
    commitSupport: (value, revision) => props.persist(value, revision),
    reloadLegal: jest.fn(), reloadPersonal: jest.fn(), createContactId: jest.fn(() => "new-supplied-id"),
    assertCurrent: jest.fn(), onLeave: jest.fn(async () => undefined), onReload: jest.fn(), ...overrides,
  };
  return { ...render(<BasicPlanSourceJourney {...props} />), props, persist: props.persist as typeof persist, publish: props.publishLegal as typeof publishLegal };
}

beforeEach(() => {
  jest.clearAllMocks(); mockPreventRemoval = false;
  jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => { mockHardwareBack = handler; return { remove: jest.fn() }; });
});
afterEach(() => { jest.restoreAllMocks(); });

describe("P5 legal choice and content-only sharing", () => {
  it("keeps Yes details inline, requires all required fields, and awaits one save before opening sharing", async () => {
    const initial = legalDraft("legal-choice");
    initial.values.legal.hasLawyer = "unanswered";
    initial.values.legal.lawyer = { firstName: "", lastName: "", phoneNumber: "", practice: "" };
    initial.stepStatus["legal-choice"] = "unanswered";
    initial.stepStatus["lawyer-details"] = "unanswered";
    const { persist, publish } = mount({ initialDraft: initial });
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, hasLawyer: "yes" }); });
    expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("legal-choice");
    expect(screen.getByRole("button", { name: sourceCopy.en.continue })).toBeDisabled();
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, lawyer: { firstName: "Entered", lastName: "Lawyer", phoneNumber: "(202) 555-0103", practice: "" } }); });
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    const submitted = persist.mock.calls[0][0];
    expect(submitted.currentStep).toBe("share-contact");
    expect(submitted.stepStatus["legal-choice"]).toBe("answered");
    expect(submitted.stepStatus["lawyer-details"]).toBe("answered");
    expect(screen.queryByTestId("controller-shared-form")).toBeNull();
    await act(async () => { save.resolve(record(submitted, 5)); });
    expect(screen.getByTestId("controller-shared-form")).toBeTruthy();
    expect(screen.queryByTestId("controller-legal-form")).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it.each(["no", "unknown"] as const)("retains inactive lawyer/intake/prose on %s and opens the P6 offer without publishing", async (answer) => {
    const initial = legalDraft("legal-choice");
    initial.values.legal.supportDecision = "accepted";
    initial.values.legal.intake.email = "retained@example.invalid";
    initial.values.legal.sharedContact = contactToRecipient(firstContact());
    initial.values.legal.lawyer.phoneNumber = "Retained malformed phone";
    const { persist, publish, props } = mount({ initialDraft: initial });
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, hasLawyer: answer }); });
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("legal-offer"));
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.legal).toEqual({ ...initial.values.legal, hasLawyer: answer });
    expect(submitted.messageDrafts).toEqual(initial.messageDrafts);
    expect(publish).not.toHaveBeenCalled();
    expect(props.publishPersonal).not.toHaveBeenCalled();
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(screen.getByText(supportCopy.en.offerTitle)).toBeTruthy();
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("allows empty optional sharing and initializes exactly the fixed lawyer destination", async () => {
    const initial = legalDraft("share-contact"); initial.messageDrafts.legal = null;
    const { persist, publish } = mount({ initialDraft: initial });
    expect(mockSharedForm.sharedContact).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    expect(mockMessageForm.message.recipients).toEqual([getLegalLawyerRecipient(initial)]);
    expect(mockMessageForm.generated.text).not.toContain("Existing Person");
    expect(persist.mock.calls[0][0].values.legal.sharedContact).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it("awaits explicit sharing selection and swaps one snapshot without changing Personal recipients or publishing", async () => {
    const initial = legalDraft("share-contact");
    const { persist, publish } = mount({ initialDraft: initial });
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    let operation!: Promise<void>;
    act(() => { operation = mockSharedForm.onSelectContact("existing-a"); });
    expect(mockSharedForm.sharedContact).toBeNull();
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.legal.sharedContact).toEqual(contactToRecipient(firstContact()));
    expect(submitted.messageDrafts).toEqual(initial.messageDrafts);
    await act(async () => { save.resolve(record(submitted, 5)); await operation; });
    await act(async () => { await mockSharedForm.onSelectContact("existing-b"); });
    expect(mockSharedForm.sharedContact).toEqual(contactToRecipient(secondContact()));
    expect(persist.mock.calls[1][0].messageDrafts.personal).toEqual(initial.messageDrafts.personal);
    await act(async () => { await mockSharedForm.onSelectContact(null); });
    expect(mockSharedForm.sharedContact).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it("edits the shared contact and owned address book only, retaining every message and intake snapshot", async () => {
    const initial = legalDraft("share-contact");
    initial.values.legal.sharedContact = contactToRecipient(firstContact());
    initial.values.legal.intake.emergencyContact = contactToRecipient(firstContact());
    const { persist, publish } = mount({ initialDraft: initial });
    await act(async () => { await mockSharedForm.onApplyContact({ id: "existing-a", firstName: "Edited", lastName: "Person", phoneNumber: "2025550108", relationship: "Reviewed" }); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.values.contacts[0]).toMatchObject({ id: "existing-a", displayName: "Edited Person", phoneNumber: "+12025550108" });
    expect(submitted.values.contacts[1]).toEqual(initial.values.contacts[1]);
    expect(submitted.values.legal.sharedContact).toMatchObject({ contactId: "existing-a", name: "Edited Person", phoneNumber: "+12025550108" });
    expect(submitted.values.legal.intake).toEqual(initial.values.legal.intake);
    expect(submitted.messageDrafts).toEqual(initial.messageDrafts);
    expect(publish).not.toHaveBeenCalled();
  });

  it("awaits add/import review save, rejects duplicate phone identities, and preserves visible selection on failure", async () => {
    const importContact = jest.fn(async () => ({ status: "cancelled" as const }));
    const { persist, props } = mount({ initialDraft: legalDraft("share-contact"), importContact });
    expect(mockSharedForm.onImportContacts).toBe(importContact);
    await act(async () => { await expect(mockSharedForm.onApplyContact({ firstName: "Distinct", lastName: "", phoneNumber: "2025550101", relationship: "" })).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    persist.mockRejectedValueOnce(new Error("Synthetic save failed"));
    await act(async () => { await expect(mockSharedForm.onApplyContact({ firstName: "New", lastName: "Person", phoneNumber: "2025550109", relationship: "" })).rejects.toThrow(); });
    expect(mockSharedForm.sharedContact).toBeNull();
    expect(mockSharedForm.contacts).toHaveLength(2);
    await act(async () => { await mockSharedForm.onApplyContact({ firstName: "New", lastName: "Person", phoneNumber: "2025550109", relationship: "" }); });
    expect(props.createContactId).toHaveBeenCalled();
    expect(mockSharedForm.contacts).toHaveLength(3);
    expect(mockSharedForm.sharedContact?.contactId).toBe("new-supplied-id");
  });

  it("Back follows shared contact to the merged lawyer form, then Personal while preserving raw work", async () => {
    const { persist } = mount({ initialDraft: legalDraft("share-contact") });
    fireEvent.press(screen.getByTestId("legal-journey-back"));
    await waitFor(() => expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("lawyer-details"));
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, lawyer: { ...mockLegalForm.legal.lawyer, phoneNumber: "partial" } }); });
    act(() => { mockHardwareBack(); });
    await waitFor(() => expect(screen.getByTestId("controller-personal-form")).toBeTruthy());
    expect(persist.mock.calls[1][0].values.legal.lawyer.phoneNumber).toBe("partial");
    expect(persist.mock.calls[1][0].stepStatus["lawyer-details"]).toBe("unanswered");
  });

  it("saves raw incomplete legal form work before a tab exit and fences concurrent exit actions", async () => {
    const { persist, props, publish } = mount({ initialDraft: legalDraft("legal-choice") });
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, lawyer: { ...mockLegalForm.legal.lawyer, phoneNumber: "partial" } }); });
    expect(mockPreventRemoval).toBe(true);
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    fireEvent.press(screen.getByTestId("legal-journey-tab-plan"));
    expect(persist).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("legal-journey-tab-faq"));
    fireEvent.press(screen.getByTestId("legal-journey-tab-settings"));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(props.onLeave).not.toHaveBeenCalled();
    expect(persist.mock.calls[0][0].values.legal.lawyer.phoneNumber).toBe("partial");
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 5)); });
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
    expect(publish).not.toHaveBeenCalled();
  });

  it("ignores a prior lawyer-form callback after sharing has explicitly saved a different snapshot", async () => {
    const { persist } = mount({ initialDraft: legalDraft("legal-choice") });
    const staleForm = mockLegalForm;
    const staleValue = clone(staleForm.legal);
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-shared-form")).toBeTruthy());
    await act(async () => { await mockSharedForm.onSelectContact("existing-a"); });
    expect(mockSharedForm.sharedContact).toEqual(contactToRecipient(firstContact()));
    act(() => { staleForm.onChange({ ...staleValue, lawyer: { ...staleValue.lawyer, firstName: "Late stale input" } }); });
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    expect(persist.mock.calls[2][0].values.legal.sharedContact).toEqual(contactToRecipient(firstContact()));
    expect(persist.mock.calls[2][0].values.legal.lawyer.firstName).toBe("Synthetic");
  });

  it("rejects a stale shared-contact callback after the legal-message step opens", async () => {
    const { persist, publish } = mount({ initialDraft: legalDraft("share-contact") });
    const stale = mockSharedForm;
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    await act(async () => { await expect(stale.onApplyContact({ firstName: "Late picker", lastName: "", phoneNumber: "2025550109", relationship: "" })).rejects.toThrow(); });
    await act(async () => { await expect(stale.onSelectContact("existing-b")).rejects.toThrow(); });
    expect(persist).toHaveBeenCalledTimes(1); expect(publish).not.toHaveBeenCalled();
  });
});

describe("P5 reviewed Legal Message durability and compatibility boundaries", () => {
  it("captures an initially generated Legal review as a draft before lawyer editing and retains its old recipient on reentry", async () => {
    const initial = legalDraft(); initial.messageDrafts.legal = null;
    const { persist, publish } = mount({ initialDraft: initial });
    const displayed = clone(mockMessageForm.message);
    expect(persist).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(initial.messageDrafts.legal).toBeNull();
    act(() => { mockMessageForm.onEditLawyer(); });
    await waitFor(() => expect(screen.getByTestId("controller-legal-form")).toBeTruthy());
    expect(persist.mock.calls[0][0].currentStep).toBe("lawyer-details");
    expect(persist.mock.calls[0][0].messageDrafts.legal).toEqual(displayed);
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, lawyer: { ...mockLegalForm.legal.lawyer, phoneNumber: "2025550109" } }); });
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-shared-form")).toBeTruthy());
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    expect(mockMessageForm.message).toEqual(displayed);
    expect(mockMessageForm.lawyerChanged).toBe(true);
    expect(mockMessageForm.currentLawyer?.phoneNumber).toBe("+12025550109");
    expect(screen.getByRole("button", { name: personalCopy.en.saveMessage })).toBeDisabled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("captures the initial Legal review before Back and preserves its baseline after shared-contact source changes", async () => {
    const initial = legalDraft(); initial.messageDrafts.legal = null;
    const { persist, publish } = mount({ initialDraft: initial });
    const displayed = clone(mockMessageForm.message);
    fireEvent.press(screen.getByTestId("legal-journey-back"));
    await waitFor(() => expect(screen.getByTestId("controller-shared-form")).toBeTruthy());
    expect(persist.mock.calls[0][0].messageDrafts.legal).toEqual(displayed);
    expect(persist.mock.calls[0][0].currentStep).toBe("share-contact");
    await act(async () => { await mockSharedForm.onSelectContact("existing-a"); });
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    expect(mockMessageForm.message).toEqual(displayed);
    expect(mockMessageForm.sourceChanged).toBe(true);
    expect(mockMessageForm.generated.text).toContain("Existing Person");
    expect(mockMessageForm.message.generatedText).not.toContain("Existing Person");
    expect(publish).not.toHaveBeenCalled();
  });

  it("awaits draft capture of a clean initial Legal review before a tab exit without publishing", async () => {
    const initial = legalDraft(); initial.messageDrafts.legal = null;
    const { persist, publish, props } = mount({ initialDraft: initial });
    const displayed = clone(mockMessageForm.message);
    expect(persist).not.toHaveBeenCalled();
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    fireEvent.press(screen.getByTestId("legal-journey-tab-faq"));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][0].currentStep).toBe("legal-message");
    expect(persist.mock.calls[0][0].messageDrafts.legal).toEqual(displayed);
    expect(props.onLeave).not.toHaveBeenCalled();
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 5)); });
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith("faq"));
    expect(publish).not.toHaveBeenCalled();
  });

  it("guards external removal of a clean initial Legal review and saves its baseline before dispatch", async () => {
    const initial = legalDraft(); initial.messageDrafts.legal = null;
    const { persist, publish } = mount({ initialDraft: initial });
    const displayed = clone(mockMessageForm.message);
    expect(mockPreventRemoval).toBe(true);
    expect(persist).not.toHaveBeenCalled();
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    const action: NavigationAction = { type: "GO_BACK" };
    act(() => { mockRemovalHandler({ data: { action } }); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0][0].messageDrafts.legal).toEqual(displayed);
    expect(mockDispatch).not.toHaveBeenCalled();
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 5)); });
    await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(action));
    expect(publish).not.toHaveBeenCalled();
  });

  it("keeps initial review and cursor visible when capture before lawyer editing fails, then retries the same snapshot", async () => {
    const initial = legalDraft(); initial.messageDrafts.legal = null;
    const { persist, publish } = mount({ initialDraft: initial });
    const displayed = clone(mockMessageForm.message);
    persist.mockRejectedValueOnce(new Error("Synthetic draft capture failure"));
    act(() => { mockMessageForm.onEditLawyer(); });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(sourceCopy.en.sourceSaveError));
    expect(screen.getByTestId("controller-legal-message")).toBeTruthy();
    expect(mockMessageForm.message).toEqual(displayed);
    expect(screen.queryByTestId("controller-legal-form")).toBeNull();
    act(() => { mockMessageForm.onEditLawyer(); });
    await waitFor(() => expect(screen.getByTestId("controller-legal-form")).toBeTruthy());
    expect(persist.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(persist.mock.calls[1][0].messageDrafts.legal).toEqual(displayed);
    expect(publish).not.toHaveBeenCalled();
  });

  it("opens exact existing prose without publishing or silently refreshing a changed lawyer/source", () => {
    const initial = legalDraft();
    initial.values.owner.firstName = "Updated";
    initial.values.legal.lawyer.phoneNumber = "2025550109";
    const before = clone(initial);
    const { persist, publish } = mount({ initialDraft: initial });
    expect(mockMessageForm.message).toEqual(before.messageDrafts.legal);
    expect(mockMessageForm.sourceChanged).toBe(true);
    expect(mockMessageForm.lawyerChanged).toBe(true);
    expect(mockMessageForm.currentLawyer?.phoneNumber).toBe("+12025550109");
    expect(screen.getByRole("button", { name: personalCopy.en.saveMessage })).toBeDisabled();
    expect(persist).not.toHaveBeenCalled(); expect(publish).not.toHaveBeenCalled();
    expect(initial).toEqual(before);
  });

  it("awaits exact Unicode/whitespace draft prose edits and uses the durable revision for later publication", async () => {
    const { persist, publish } = mount();
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    let operation!: Promise<void>;
    const exact = "  Exact changed Legal prose\n原本\nرسالة  ";
    act(() => { operation = mockMessageForm.onApplyMessage(exact); });
    expect(persist.mock.calls[0][1]).toBe(4);
    expect(persist.mock.calls[0][0].messageDrafts.legal?.customText).toBe(exact);
    expect(mockMessageForm.message.customText).toBe(legalDraft().messageDrafts.legal?.customText);
    expect(mockMessageForm.disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    await act(async () => { save.resolve(record(persist.mock.calls[0][0], 9)); await operation; });
    expect(mockMessageForm.message.customText).toBe(exact);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0][1]).toBe(9);
    expect(publish.mock.calls[0][0].messageDrafts.personal).toEqual(legalDraft().messageDrafts.personal);
  });

  it("retains authoritative text after failed draft edit, permits exact retry, and does not claim publication", async () => {
    const { persist, publish } = mount(); persist.mockRejectedValueOnce(new Error("Synthetic native failure"));
    const exact = "Uncommitted Legal edit\n  ";
    await act(async () => { await expect(mockMessageForm.onApplyMessage(exact)).rejects.toThrow(); });
    expect(mockMessageForm.message.customText).toBe(legalDraft().messageDrafts.legal?.customText);
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    await act(async () => { await mockMessageForm.onApplyMessage(exact); });
    expect(persist.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(mockMessageForm.message.customText).toBe(exact);
    expect(publish).not.toHaveBeenCalled();
  });

  it("requires explicit durable recipient review after a lawyer change without altering prose or shared content", async () => {
    const initial = legalDraft();
    initial.values.legal.lawyer = { ...initial.values.legal.lawyer, firstName: "Changed", phoneNumber: "2025550109" };
    initial.values.legal.sharedContact = contactToRecipient(firstContact());
    const { persist, publish } = mount({ initialDraft: initial });
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    let operation!: Promise<void>;
    act(() => { operation = mockMessageForm.onReviewLawyer(); });
    const submitted = persist.mock.calls[0][0];
    expect(submitted.messageDrafts.legal?.recipients).toEqual([getLegalLawyerRecipient(initial)]);
    expect(submitted.messageDrafts.legal?.customText).toBe(initial.messageDrafts.legal?.customText);
    expect(submitted.messageDrafts.legal?.generatedText).toBe(initial.messageDrafts.legal?.generatedText);
    expect(submitted.values.legal.sharedContact).toEqual(initial.values.legal.sharedContact);
    expect(mockMessageForm.lawyerChanged).toBe(true);
    await act(async () => { save.resolve(record(submitted, 5)); await operation; });
    expect(mockMessageForm.lawyerChanged).toBe(false);
    expect(mockMessageForm.message.customText).toBe(initial.messageDrafts.legal?.customText);
    expect(publish).not.toHaveBeenCalled();
  });

  it("regenerates current source prose only explicitly and preserves the reviewed old lawyer until separately reviewed", async () => {
    const initial = legalDraft(); initial.values.owner.firstName = "Changed"; initial.values.legal.lawyer.phoneNumber = "2025550109";
    const { persist, publish } = mount({ initialDraft: initial });
    await act(async () => { await mockMessageForm.onRegenerate(); });
    expect(persist.mock.calls[0][0].messageDrafts.legal?.customText).toBeNull();
    expect(mockMessageForm.message.generatedText).toBe(generateLegalMessage(initial, "en").text);
    expect(mockMessageForm.message.recipients).toEqual(initial.messageDrafts.legal?.recipients);
    expect(mockMessageForm.lawyerChanged).toBe(true);
    expect(publish).not.toHaveBeenCalled();
  });

  it("awaits publication, prevents duplicate saves and navigation, and only then shows Legal success", async () => {
    const { persist, publish, props } = mount();
    const publication = deferred<BasicPlanRecord>(); publish.mockReturnValueOnce(publication.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    fireEvent.press(screen.getByTestId("legal-journey-back"));
    fireEvent.press(screen.getByTestId("legal-journey-tab-faq"));
    expect(publish).toHaveBeenCalledTimes(1); expect(persist).not.toHaveBeenCalled(); expect(props.onLeave).not.toHaveBeenCalled();
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    expect(mockMessageForm.disabled).toBe(true);
    await act(async () => { publication.resolve(publishedRecord(publish.mock.calls[0][0], 6)); });
    expect(screen.getByText(legalCopy.en.savedTitle)).toBeTruthy();
    expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("legal-message");
    expect(props.publishPersonal).not.toHaveBeenCalled();
  });

  it("retains the saved modal on failed acknowledgement and durably advances to Heads Up on retry", async () => {
    const { publish, persist, props } = mount();
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByText(legalCopy.en.savedTitle)).toBeTruthy());
    const stale = mockMessageForm;
    persist.mockRejectedValueOnce(new Error("Synthetic cursor failure"));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.gotIt }));
    await waitFor(() => expect(screen.getAllByRole("alert").some(item => item.props.children === sourceCopy.en.sourceSaveError)).toBe(true));
    expect(screen.getByText(legalCopy.en.savedTitle)).toBeTruthy();
    const save = deferred<BasicPlanRecord>(); persist.mockReturnValueOnce(save.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.gotIt }));
    expect(persist.mock.calls[1][1]).toBe(6);
    expect(persist.mock.calls[1][0].currentStep).toBe("heads-up");
    await act(async () => { save.resolve(record(persist.mock.calls[1][0], 7)); });
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("heads-up");
    await act(async () => { await expect(stale.onApplyMessage("Late prior-step edit")).rejects.toThrow(); });
    expect(persist).toHaveBeenCalledTimes(2); expect(publish).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("basic-plan-heads-up")).toBeTruthy();
    expect(screen.getByTestId("basic-plan-finish")).toBeDisabled();
    expect(props.onLeave).not.toHaveBeenCalled();
  });

  it("keeps uncertain publication review immutable, offers unchanged retry, and never claims success before retry", async () => {
    const { publish, persist } = mount(); publish.mockRejectedValueOnce(new Error("Synthetic publication failure"));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(personalCopy.en.publicationSaveError));
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    await act(async () => { await expect(mockMessageForm.onApplyMessage("New uncertain text")).rejects.toThrow(); });
    await act(async () => { await expect(mockMessageForm.onReviewLawyer()).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByText(legalCopy.en.savedTitle)).toBeTruthy());
    expect(publish.mock.calls.map(call => call[1])).toEqual([4, 4]);
    expect(publish.mock.calls[1][0]).toEqual(publish.mock.calls[0][0]);
  });

  it("requires explicit saved-version reload on canonical Legal conflict and adopts only that returned snapshot", async () => {
    const { publish, persist, props } = mount();
    publish.mockRejectedValueOnce(Object.assign(new Error("Synthetic canonical conflict"), { code: "legal-message-conflict" }));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByRole("button", { name: personalCopy.en.reloadSavedVersion })).toBeTruthy());
    expect(mockMessageForm.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: personalCopy.en.saveMessage })).toBeNull();
    const refresh = deferred<BasicPlanRecord>(); jest.mocked(props.reloadLegal!).mockReturnValueOnce(refresh.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.reloadSavedVersion }));
    expect(props.reloadLegal).toHaveBeenCalledWith(4);
    const reloaded = legalDraft(); reloaded.messageDrafts.legal!.customText = "  External canonical Legal edit\n  ";
    await act(async () => { refresh.resolve(publishedRecord(reloaded, 7)); });
    expect(mockMessageForm.message.customText).toBe("  External canonical Legal edit\n  ");
    expect(screen.getByText(legalCopy.en.legalReloadNotice)).toBeTruthy();
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    expect(persist).not.toHaveBeenCalled(); expect(publish).toHaveBeenCalledTimes(1);
  });

  it("exposes pending Legal recovery ahead of malformed source without automatic publication or editing", async () => {
    const initial = publishedRecord(legalDraft(), 5).draft!;
    const binding = initial.messageDrafts.legal!.publication!;
    binding.pending = { before: binding.lastSavedSnapshot, after: { ...binding.lastSavedSnapshot!, message: "Prepared review" } };
    initial.values.owner.firstName = "";
    const { publish, persist } = mount({ initialDraft: initial, initialRevision: 5 });
    expect(screen.getByTestId("legal-journey-step")).toHaveTextContent("legal-message");
    expect(mockMessageForm.message).toEqual(initial.messageDrafts.legal);
    expect(mockMessageForm.disabled).toBe(true);
    expect(screen.getByRole("button", { name: personalCopy.en.reloadSavedVersion })).toBeTruthy();
    await act(async () => { await expect(mockMessageForm.onApplyMessage("Forbidden pending edit")).rejects.toThrow(); });
    expect(persist).not.toHaveBeenCalled(); expect(publish).not.toHaveBeenCalled();
  });

  it("blocks stale record edits/Back/tabs until a draft reload", async () => {
    const { persist, props } = mount(); persist.mockRejectedValueOnce(new BasicPlanDraftConflictError());
    await act(async () => { await expect(mockMessageForm.onApplyMessage("Conflicting edit")).rejects.toThrow(); });
    expect(mockMessageForm.disabled).toBe(true);
    fireEvent.press(screen.getByTestId("legal-journey-back"));
    fireEvent.press(screen.getByTestId("legal-journey-tab-faq"));
    act(() => { mockHardwareBack(); });
    expect(persist).toHaveBeenCalledTimes(1); expect(props.onLeave).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.reloadDraft }));
    expect(props.onReload).toHaveBeenCalledTimes(1);
  });

  it("rejects a success record from another editing session without showing Legal saved confirmation", async () => {
    const { publish, props } = mount();
    const foreign = legalDraft(); foreign.sessionId = "different-session";
    publish.mockResolvedValueOnce(publishedRecord(foreign, 6));
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    await waitFor(() => expect(screen.getByRole("button", { name: sourceCopy.en.reloadDraft })).toBeTruthy());
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    expect(mockMessageForm.message.publication).toBeUndefined();
    expect(props.onLeave).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)("ignores a late publication %s after account revocation or wipe", async settlement => {
    let active = true;
    const { publish, props } = mount({ assertCurrent: () => { if (!active) throw new Error("Session revoked"); } });
    const publication = deferred<BasicPlanRecord>(); publish.mockReturnValueOnce(publication.promise);
    fireEvent.press(screen.getByRole("button", { name: personalCopy.en.saveMessage }));
    active = false;
    await act(async () => {
      if (settlement === "resolve") publication.resolve(publishedRecord(publish.mock.calls[0][0], 6));
      else publication.reject(new Error("Late storage failure"));
    });
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    expect(mockMessageForm.message.publication).toBeUndefined();
    expect(screen.queryByRole("alert")).toBeNull(); expect(props.onLeave).not.toHaveBeenCalled();
  });

  it("does not save dirty legal source work during an authentication-driven removal", async () => {
    let active = true;
    const { persist } = mount({ initialDraft: legalDraft("legal-choice"), assertCurrent: () => { if (!active) throw new Error("Revoked"); } });
    act(() => { mockLegalForm.onChange({ ...mockLegalForm.legal, lawyer: { ...mockLegalForm.legal.lawyer, phoneNumber: "partial" } }); });
    active = false;
    const action: NavigationAction = { type: "RESET", payload: { routes: [{ name: "phone-auth" }] } };
    await act(async () => { mockRemovalHandler({ data: { action } }); });
    expect(mockDispatch).toHaveBeenCalledWith(action); expect(persist).not.toHaveBeenCalled();
  });

  it("saves cursor Back from Legal Message to sharing and then follows branch-aware progression", async () => {
    const { persist, publish } = mount();
    fireEvent.press(screen.getByTestId("legal-journey-back"));
    await waitFor(() => expect(screen.getByTestId("controller-shared-form")).toBeTruthy());
    expect(persist.mock.calls[0][0].currentStep).toBe("share-contact");
    expect(persist.mock.calls[0][0].messageDrafts.legal).toEqual(legalDraft().messageDrafts.legal);
    fireEvent.press(screen.getByRole("button", { name: sourceCopy.en.continue }));
    await waitFor(() => expect(screen.getByTestId("controller-legal-message")).toBeTruthy());
    expect(mockMessageForm.message.customText).toBe(legalDraft().messageDrafts.legal?.customText);
    expect(publish).not.toHaveBeenCalled();
  });
});
