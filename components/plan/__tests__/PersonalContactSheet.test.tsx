import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { PersonalContactSheet } from "../PersonalContactSheet";
import type { PersonalContactSheetProps } from "../PersonalContactSheet";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-personal.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const existing = { id: "contact-1", displayName: "Trusted Person", firstName: "Trusted", lastName: "Person", phoneNumber: "+14155550123", relationship: "Friend" };
const defaults = (): PersonalContactSheetProps => ({ language: "en", visible: true, contacts: [], onClose: jest.fn(), onApply: jest.fn().mockResolvedValue(undefined), onSelectExisting: jest.fn().mockResolvedValue(undefined) });
const fill = () => {
  fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "New given name");
  fireEvent.changeText(screen.getByTestId("personal-contact-phoneNumber"), "+1 (415) 555-0123");
};
const cancel = () => fireEvent.press(screen.getAllByRole("button", { name: copy.en.cancel })[0]);

describe("Personal contact sheet", () => {
  it("requires only first name and phone and retains raw phone edits", () => {
    const props = defaults(); render(<PersonalContactSheet {...props} />);
    expect(screen.getByRole("button", { name: copy.en.add }).props.accessibilityState.disabled).toBe(true);
    fill();
    expect(screen.getByRole("button", { name: copy.en.add }).props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+1 (415) 555-0123");
    fireEvent.changeText(screen.getByTestId("personal-contact-phoneNumber"), "+1 (415) 555-01234");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+1 (415) 555-01234");
    fireEvent(screen.getByTestId("personal-contact-phoneNumber"), "blur");
    expect(screen.getByText(copy.en.personalContactInvalidPhone)).toBeTruthy();
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("cancels editing without changing the reusable contact or selections", () => {
    const props = defaults(); render(<PersonalContactSheet {...props} initialContact={existing} />);
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "Unsaved replacement");
    cancel();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onApply).not.toHaveBeenCalled(); expect(props.onSelectExisting).not.toHaveBeenCalled();
    expect(existing.firstName).toBe("Trusted");
  });

  it("awaits the durable parent save before closing and ignores duplicate taps", async () => {
    let finish!: () => void;
    const props = defaults(); props.onApply = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<PersonalContactSheet {...props} />); fill();
    fireEvent.press(screen.getByRole("button", { name: copy.en.add }));
    fireEvent.press(screen.getByRole("button", { name: copy.en.add }));
    expect(props.onApply).toHaveBeenCalledTimes(1);
    expect(props.onApply).toHaveBeenCalledWith({ firstName: "New given name", lastName: "", relationship: "", phoneNumber: "+1 (415) 555-0123" });
    expect(props.onClose).not.toHaveBeenCalled();
    cancel(); expect(props.onClose).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps failed contact edits in the sheet and retries the same explicit values", async () => {
    const props = defaults(); props.onApply = jest.fn().mockRejectedValueOnce(new Error("sensitive error should not be rendered")).mockResolvedValue(undefined);
    render(<PersonalContactSheet {...props} initialContact={existing} />);
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "Edited given name");
    fireEvent.press(screen.getByRole("button", { name: copy.en.apply }));
    await waitFor(() => expect(screen.getByText(copy.en.contactSaveError)).toBeTruthy());
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("sensitive error should not be rendered")).toBeNull();
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Edited given name");
    fireEvent.press(screen.getByRole("button", { name: copy.en.apply }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(props.onApply).toHaveBeenLastCalledWith({ id: existing.id, firstName: "Edited given name", lastName: existing.lastName, phoneNumber: existing.phoneNumber, relationship: existing.relationship });
  });

  it("offers explicit duplicate reuse and never silently merges entered names", async () => {
    const props = defaults(); render(<PersonalContactSheet {...props} contacts={[existing]} />); fill();
    expect(screen.getByText(copy.en.duplicateContact)).toBeTruthy();
    expect(screen.getByRole("button", { name: copy.en.add }).props.accessibilityState.disabled).toBe(true);
    expect(props.onSelectExisting).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.useExistingContact }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(props.onSelectExisting).toHaveBeenCalledWith(existing.id, undefined);
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("does not flag a contact's own phone as a duplicate", () => {
    render(<PersonalContactSheet {...defaults()} contacts={[existing]} initialContact={existing} />);
    expect(screen.queryByText(copy.en.duplicateContact)).toBeNull();
    expect(screen.getByRole("button", { name: copy.en.apply }).props.accessibilityState.disabled).toBe(false);
  });

  it("identifies the edited recipient when explicitly switching to an existing contact", async () => {
    const original = { ...existing, id: "original", phoneNumber: "+14155550199" };
    const props = defaults(); render(<PersonalContactSheet {...props} contacts={[existing, original]} initialContact={original} />);
    fireEvent.changeText(screen.getByTestId("personal-contact-phoneNumber"), existing.phoneNumber);
    fireEvent.press(screen.getByRole("button", { name: copy.en.useExistingContact }));
    await waitFor(() => expect(props.onSelectExisting).toHaveBeenCalledWith(existing.id, original.id));
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("requires choosing a raw imported phone and then Add before anything is saved", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "picked", contact: { displayName: "Display only", firstName: "Native given", lastName: "Native family", phoneNumbers: [{ label: "Home", number: "4155550101" }, { label: "Mobile", number: "+1 (415) 555-0123" }] } });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByText(copy.en.chooseNumber)).toBeTruthy());
    expect(props.onApply).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("personal-import-phone-1"));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Native given");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("Native family");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+1 (415) 555-0123");
    expect(props.onApply).not.toHaveBeenCalled();
    cancel(); expect(props.onApply).not.toHaveBeenCalled();
  });

  it("does not guess a first name from imported display names or phone numbers", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "picked", contact: { displayName: "Organization Display", firstName: "", lastName: "", phoneNumbers: [{ label: "Work", number: "4155550123" }] } });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("4155550123"));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(screen.getByRole("button", { name: copy.en.add }).props.accessibilityState.disabled).toBe(true);
  });

  it.each(["denied", "unavailable", "error"] as const)("allows manual entry after import %s", async status => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status });
    render(<PersonalContactSheet {...props} />); fill();
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByText(copy.en[status === "denied" ? "importDenied" : status === "unavailable" ? "importUnavailable" : "importError"])).toBeTruthy());
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("New given name");
    expect(screen.getByTestId("personal-contact-firstName").props.editable).toBe(true);
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("cancelled import preserves the current manual values", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "cancelled" });
    render(<PersonalContactSheet {...props} />); fill();
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-firstName").props.editable).toBe(true));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("New given name");
    expect(props.onApply).not.toHaveBeenCalled(); expect(props.onClose).not.toHaveBeenCalled();
  });

  it("keeps a contact without imported numbers editable without saving it", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "picked", contact: { displayName: "Native Name", firstName: "Native", lastName: "Name", phoneNumbers: [] } });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByText(copy.en.importEmpty)).toBeTruthy());
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Native");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("");
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("renders at most 50 choices but searches the entire returned address book", async () => {
    const choices = Array.from({ length: 60 }, (_, index) => ({ displayName: `Phone person ${index}`, firstName: `Native ${index}`, lastName: "", phoneNumbers: [{ label: "Mobile", number: `202555${String(100 + index).padStart(4, "0")}` }] }));
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: choices });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByText(copy.en.contactsTruncated)).toBeTruthy());
    expect(screen.queryAllByTestId(/^personal-import-contact-/)).toHaveLength(50);
    expect(screen.queryByRole("button", { name: "Phone person 59" })).toBeNull();
    fireEvent.changeText(screen.getByTestId("personal-contact-search"), "Phone person 59");
    expect(screen.queryAllByTestId(/^personal-import-contact-/)).toHaveLength(1);
    fireEvent.press(screen.getByRole("button", { name: "Phone person 59" }));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Native 59");
    expect(props.onApply).not.toHaveBeenCalled(); expect(props.onSelectExisting).not.toHaveBeenCalled();
  });

  it("cancels the local address book without changing manual values or contacts", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [{ displayName: "Native Display", firstName: "Native", lastName: "", phoneNumbers: [{ label: "Mobile", number: "2025550142" }] }] });
    render(<PersonalContactSheet {...props} />); fill();
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-search")).toBeTruthy());
    fireEvent.changeText(screen.getByTestId("personal-contact-search"), "No match");
    expect(screen.getByText(copy.en.contactsNoMatches)).toBeTruthy();
    fireEvent.press(screen.getByTestId("personal-contact-picker-cancel"));
    expect(screen.queryByTestId("personal-contact-person-options")).toBeNull();
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("New given name");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+1 (415) 555-0123");
    expect(props.onApply).not.toHaveBeenCalled(); expect(props.onSelectExisting).not.toHaveBeenCalled();
  });

  it("chooses a person then a raw phone before showing editable manual fields", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [{ displayName: "Native Display", firstName: "Native Given", lastName: "Native Family", phoneNumbers: [{ label: "Home", number: "2025550142" }, { label: "Mobile", number: "+1 (202) 555-0143" }] }] });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Native Display" })).toBeTruthy());
    fireEvent.press(screen.getByRole("button", { name: "Native Display" }));
    expect(screen.queryByTestId("personal-contact-person-options")).toBeNull();
    expect(screen.getByTestId("personal-contact-phone-options")).toBeTruthy();
    expect(props.onApply).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("personal-import-phone-1"));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Native Given");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("Native Family");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+1 (202) 555-0143");
    expect(props.onApply).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.add }));
    await waitFor(() => expect(props.onApply).toHaveBeenCalledWith({ firstName: "Native Given", lastName: "Native Family", phoneNumber: "+1 (202) 555-0143", relationship: "" }));
  });

  it("searches formatted raw phone values without using a display name as a first name", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [{ displayName: "Organization Name", firstName: "", lastName: "", phoneNumbers: [{ label: "Work", number: "+1 (202) 555-0142" }] }] });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-search")).toBeTruthy());
    fireEvent.changeText(screen.getByTestId("personal-contact-search"), "2025550142");
    fireEvent.press(screen.getByRole("button", { name: "Organization Name" }));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(screen.getByRole("button", { name: copy.en.add })).toBeDisabled();
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("clears local imported choices and search when the sheet closes and reopens", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [{ displayName: "Native Display", firstName: "Native", lastName: "", phoneNumbers: [{ label: "Mobile", number: "2025550142" }] }] });
    const { rerender } = render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-search")).toBeTruthy());
    fireEvent.changeText(screen.getByTestId("personal-contact-search"), "Native");
    rerender(<PersonalContactSheet {...props} visible={false} />);
    rerender(<PersonalContactSheet {...props} visible />);
    expect(screen.queryByTestId("personal-contact-person-options")).toBeNull();
    expect(screen.queryByTestId("personal-contact-search")).toBeNull();
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("offers manual entry for an empty imported address book", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [] });
    render(<PersonalContactSheet {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByText(copy.en.contactsEmpty)).toBeTruthy());
    fireEvent.press(screen.getByTestId("personal-contact-picker-cancel"));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("clears the previous manual phone when choosing a person with no numbers", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "choose", contacts: [{ displayName: "No Number", firstName: "Native", lastName: "", phoneNumbers: [] }] });
    render(<PersonalContactSheet {...props} />); fill();
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    await waitFor(() => expect(screen.getByRole("button", { name: "No Number" })).toBeTruthy());
    fireEvent.press(screen.getByRole("button", { name: "No Number" }));
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("");
    expect(screen.getByRole("button", { name: copy.en.add })).toBeDisabled();
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("allows cancelling a blocked parent draft after its contact operation ends", () => {
    const props = defaults(); render(<PersonalContactSheet {...props} disabled />);
    cancel();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("disables edits, selections and permission requests while the parent is busy", () => {
    const props = defaults(); props.onImportContacts = jest.fn();
    render(<PersonalContactSheet {...props} initialContact={existing} disabled />);
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "Blocked");
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe(existing.firstName);
    expect(screen.getByTestId("personal-contact-phoneNumber").props.editable).toBe(false);
    fireEvent.press(screen.getByRole("button", { name: copy.en.importFromPhone }));
    fireEvent.press(screen.getByRole("button", { name: copy.en.apply }));
    expect(props.onImportContacts).not.toHaveBeenCalled(); expect(props.onApply).not.toHaveBeenCalled(); expect(props.onClose).not.toHaveBeenCalled();
  });

  it.each(Object.keys(copy) as AppLanguage[])("has complete %s copy and LTR phone entry", language => {
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every(text => text.trim())).toBe(true);
    render(<PersonalContactSheet {...defaults()} language={language} />);
    expect(StyleSheet.flatten(screen.getByTestId("personal-contact-sheet").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(StyleSheet.flatten(screen.getByTestId("personal-contact-phoneNumber").props.style)).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
  });
});
