import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { SharedLegalContactForm } from "../SharedLegalContactForm";
import type { SharedLegalContactFormProps } from "../SharedLegalContactForm";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-legal.json";
import personal from "../../../app/translations/basic-plan-personal.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const first = { id: "shared-1", displayName: "Friend One", firstName: "Friend", lastName: "One", phoneNumber: "+14155550123", relationship: "Friend" };
const second = { ...first, id: "shared-2", displayName: "Friend Two", lastName: "Two", phoneNumber: "+14155550124" };
const snapshot = { contactId: first.id, name: first.displayName, phoneNumber: first.phoneNumber, relationship: first.relationship };
const defaults = (): SharedLegalContactFormProps => ({ language: "en", sharedContact: null, contacts: [first, second], onSelectContact: jest.fn().mockResolvedValue(undefined), onApplyContact: jest.fn().mockResolvedValue(undefined), onSelectExistingContact: jest.fn().mockResolvedValue(undefined) });

describe("Shared legal emergency contact", () => {
  it("explains a restored invalid shared contact while allowing explicit deselection", async () => {
    const props = defaults(); props.sharedContact = { ...snapshot, phoneNumber: "invalid" };
    render(<SharedLegalContactForm {...props} error="legalSharedContactInvalid" />);
    expect(screen.getByText(copy.en.legalSharedContactInvalid).props.accessibilityRole).toBe("alert");
    fireEvent.press(screen.getByTestId(`legal-shared-${first.id}`));
    await waitFor(() => expect(props.onSelectContact).toHaveBeenCalledWith(null));
  });
  it("never selects a contact on mount and says sharing is optional content only", () => {
    const props = defaults(); render(<SharedLegalContactForm {...props} />);
    expect(props.onSelectContact).not.toHaveBeenCalled();
    expect(screen.getByText(copy.en.sharedOptional)).toBeTruthy();
    expect(screen.getByTestId(`legal-shared-${first.id}`).props.accessibilityState.checked).toBe(false);
    expect(screen.getByTestId(`legal-shared-${second.id}`).props.accessibilityState.checked).toBe(false);
  });

  it("passes exactly one replacement ID or null, awaiting the durable selection", async () => {
    const props = defaults(); props.sharedContact = snapshot; let finish!: () => void;
    props.onSelectContact = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = render(<SharedLegalContactForm {...props} />);
    fireEvent.press(screen.getByTestId(`legal-shared-${second.id}`));
    fireEvent.press(screen.getByTestId(`legal-shared-${first.id}`));
    expect(props.onSelectContact).toHaveBeenCalledTimes(1);
    expect(props.onSelectContact).toHaveBeenCalledWith(second.id);
    expect(screen.getByTestId(`legal-shared-${first.id}`).props.accessibilityState.checked).toBe(true);
    await act(async () => { finish(); });
    view.rerender(<SharedLegalContactForm {...props} sharedContact={{ ...snapshot, contactId: second.id, name: second.displayName, phoneNumber: second.phoneNumber }} />);
    fireEvent.press(screen.getByTestId(`legal-shared-${second.id}`));
    expect(props.onSelectContact).toHaveBeenLastCalledWith(null);
    await act(async () => { finish(); });
  });

  it("keeps reviewed snapshot visible after book changes and fills edits from that snapshot", () => {
    const props = defaults(); props.sharedContact = { ...snapshot, phoneNumber: "+14155550999", relationship: "Reviewed relation" };
    render(<SharedLegalContactForm {...props} />);
    expect(screen.getByText("Reviewed relation · +14155550999")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: copy.en.editContact }));
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+14155550999");
    expect(screen.getByTestId("personal-contact-relationship").props.value).toBe("Reviewed relation");
    expect(screen.getByText(copy.en.sharedContactEditorBody)).toBeTruthy();
    fireEvent.press(screen.getAllByRole("button", { name: personal.en.cancel })[0]);
    expect(props.onApplyContact).not.toHaveBeenCalled();
    expect(props.onSelectContact).not.toHaveBeenCalled();
  });

  it("preserves an orphaned reviewed shared snapshot without guessing name components", () => {
    const props = defaults(); props.sharedContact = { ...snapshot, name: "Reviewed Old Name" }; props.contacts = [];
    render(<SharedLegalContactForm {...props} />);
    expect(screen.getByText("Reviewed Old Name")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: copy.en.editContact }));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe(snapshot.phoneNumber);
  });

  it("keeps shared selection when save fails and displays only a translated error", async () => {
    const props = defaults(); props.sharedContact = snapshot; props.onSelectContact = jest.fn().mockRejectedValue(new Error("private details"));
    render(<SharedLegalContactForm {...props} />);
    fireEvent.press(screen.getByTestId(`legal-shared-${second.id}`));
    await waitFor(() => expect(screen.getByText(copy.en.legalSaveError)).toBeTruthy());
    expect(screen.getByTestId(`legal-shared-${first.id}`).props.accessibilityState.checked).toBe(true);
    expect(screen.queryByText("private details")).toBeNull();
  });

  it("adds through the reused local sheet only after explicit apply", async () => {
    const props = defaults(); props.contacts = [];
    render(<SharedLegalContactForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.addContact }));
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "New");
    fireEvent.changeText(screen.getByTestId("personal-contact-phoneNumber"), "4155550129");
    expect(props.onApplyContact).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: personal.en.add }));
    await waitFor(() => expect(screen.queryByTestId("personal-contact-firstName")).toBeNull());
    expect(props.onApplyContact).toHaveBeenCalledWith({ firstName: "New", lastName: "", phoneNumber: "4155550129", relationship: "" });
    expect(props.onSelectContact).not.toHaveBeenCalled();
  });

  it("keeps native import staged until explicit apply and Cancel discards it", async () => {
    const props = defaults(); props.onImportContacts = jest.fn().mockResolvedValue({ status: "picked", contact: { displayName: "Imported Person", firstName: "Imported", lastName: "Person", phoneNumbers: [{ label: "mobile", number: "+14155550128" }] } });
    render(<SharedLegalContactForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.addContact }));
    fireEvent.press(screen.getByRole("button", { name: personal.en.importFromPhone }));
    await waitFor(() => expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Imported"));
    fireEvent.press(screen.getAllByRole("button", { name: personal.en.cancel })[0]);
    expect(props.onApplyContact).not.toHaveBeenCalled(); expect(props.onSelectContact).not.toHaveBeenCalled();
  });

  it("blocks all selection while parent is disabled", () => {
    const props = defaults(); render(<SharedLegalContactForm {...props} disabled />);
    fireEvent.press(screen.getByTestId(`legal-shared-${first.id}`));
    fireEvent.press(screen.getByRole("button", { name: copy.en.addContact }));
    expect(props.onSelectContact).not.toHaveBeenCalled(); expect(screen.queryByTestId("personal-contact-firstName")).toBeNull();
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders content-only instructions and direction in %s", language => {
    render(<SharedLegalContactForm {...defaults()} language={language} />);
    expect(screen.getByText(copy[language].sharedTitle)).toBeTruthy(); expect(screen.getByText(copy[language].sharedOptional)).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("shared-legal-contact-form").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
  });
});
