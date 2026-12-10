import React, { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { PersonalMessageForm } from "../PersonalMessageForm";
import type { PersonalMessageFormProps } from "../PersonalMessageForm";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-personal.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const first = { id: "trusted-1", displayName: "Reviewed Friend", firstName: "Reviewed", lastName: "Friend", phoneNumber: "+14155550123", relationship: "Friend" };
const second = { ...first, id: "trusted-2", displayName: "Another Contact", phoneNumber: "+14155550124" };
const snapshot = { contactId: first.id, name: first.displayName, phoneNumber: first.phoneNumber, relationship: first.relationship };
const defaults = (): PersonalMessageFormProps => ({ language: "en", message: { generatedText: "Hello Given Name", customText: null, recipients: [] }, generated: { text: "Hello Given Name", segments: [{ text: "Hello " }, { text: "Given Name", source: true }] }, sourceChanged: false, contacts: [], onChange: jest.fn(), onRegenerate: jest.fn().mockResolvedValue(undefined), onApplyMessage: jest.fn().mockResolvedValue(undefined), onApplyContact: jest.fn().mockResolvedValue(undefined), onSelectExistingContact: jest.fn().mockResolvedValue(undefined) });
function Harness(props: PersonalMessageFormProps) {
  const [message, setMessage] = useState(props.message);
  return <PersonalMessageForm {...props} message={message} onChange={next => { props.onChange(next); setMessage(next); }} onApplyMessage={async text => { await props.onApplyMessage(text); setMessage(previous => ({ ...previous, customText: text })); }} />;
}

describe("Personal Message presentation", () => {
  it("highlights only explicit generator segments and never edits the message on mount", () => {
    const props = defaults(); render(<PersonalMessageForm {...props} />);
    expect(screen.getByTestId("personal-source-value-1").props.children).toBe("Given Name");
    expect(screen.queryByTestId("personal-source-value-0")).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onRegenerate).not.toHaveBeenCalled();
    expect(screen.getByText(copy.en.onlyWhenAlert)).toBeTruthy();
  });

  it("keeps stale generated text authoritative and does not highlight new source values", () => {
    const props = defaults(); props.sourceChanged = true; props.generated = { text: "Hello Updated Name", segments: [{ text: "Hello " }, { text: "Updated Name", source: true }] };
    render(<PersonalMessageForm {...props} />);
    expect(screen.getByTestId("personal-message-text").props.children).toBe(props.message.generatedText);
    expect(screen.queryAllByTestId(/^personal-source-value-/)).toHaveLength(0);
    expect(screen.getByText(copy.en.sourceChanged)).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onRegenerate).not.toHaveBeenCalled();
  });

  it("uses the real native editor and retains exact customized whitespace only on Save edits", async () => {
    const props = defaults(); render(<Harness {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.editMessage }));
    expect(screen.getByTestId("personal-message-editor-input").props.value).toBe(props.message.generatedText);
    const actual = "  First line\nSecond line\n\n ";
    fireEvent.changeText(screen.getByTestId("personal-message-editor-input"), actual);
    expect(props.onChange).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.saveEdits }));
    expect(props.onApplyMessage).toHaveBeenCalledWith(actual);
    await waitFor(() => expect(screen.getByTestId("personal-message-text").props.children).toBe(actual));
    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId(/^personal-source-value-/)).toHaveLength(0);
  });

  it("cancels message edits without changing custom prose or recipients", () => {
    const props = defaults(); props.message.customText = "Saved custom text"; props.message.recipients = [snapshot];
    render(<PersonalMessageForm {...props} contacts={[first]} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.editMessage }));
    fireEvent.changeText(screen.getByTestId("personal-message-editor-input"), "Unsaved text");
    fireEvent.press(screen.getAllByRole("button", { name: copy.en.cancel })[0]);
    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("personal-message-text").props.children).toBe("Saved custom text");
    expect(screen.getByTestId(`personal-selected-${first.id}`)).toBeTruthy();
  });

  it("keeps the editor open and prevents repeated save or cancel while its durable save is pending", async () => {
    const props = defaults(); let finish!: () => void;
    props.onApplyMessage = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<PersonalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.editMessage }));
    fireEvent.changeText(screen.getByTestId("personal-message-editor-input"), "  Exact draft\n ");
    fireEvent.press(screen.getByRole("button", { name: copy.en.saveEdits }));
    fireEvent.press(screen.getByRole("button", { name: copy.en.saveEdits }));
    fireEvent.press(screen.getAllByRole("button", { name: copy.en.cancel })[0]);
    expect(props.onApplyMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("personal-message-editor-input").props.editable).toBe(false);
    expect(props.onChange).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(screen.queryByTestId("personal-message-editor-input")).toBeNull();
  });

  it("retains exact editor content when the durable draft save fails", async () => {
    const props = defaults(); props.onApplyMessage = jest.fn().mockRejectedValueOnce(new Error("secret backend error")).mockResolvedValue(undefined);
    render(<PersonalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.editMessage }));
    fireEvent.changeText(screen.getByTestId("personal-message-editor-input"), "  Unsaved exact\n ");
    fireEvent.press(screen.getByRole("button", { name: copy.en.saveEdits }));
    await waitFor(() => expect(screen.getByText(copy.en.personalSaveError)).toBeTruthy());
    expect(screen.getByTestId("personal-message-editor-input").props.value).toBe("  Unsaved exact\n ");
    expect(screen.queryByText("secret backend error")).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: copy.en.saveEdits }));
    await waitFor(() => expect(screen.queryByTestId("personal-message-editor-input")).toBeNull());
    expect(props.onApplyMessage).toHaveBeenLastCalledWith("  Unsaved exact\n ");
  });

  it("keeps replace confirmation visible after failed regeneration and retries explicitly", async () => {
    const props = defaults(); props.message.customText = "Preserved custom prose";
    props.onRegenerate = jest.fn().mockRejectedValueOnce(new Error("not rendered")).mockResolvedValue(undefined);
    render(<PersonalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.regenerate }));
    fireEvent.press(screen.getByRole("button", { name: copy.en.replaceMessage }));
    await waitFor(() => expect(screen.getByText(copy.en.personalSaveError)).toBeTruthy());
    expect(screen.getByText(copy.en.regenerateBody)).toBeTruthy();
    expect(props.message.customText).toBe("Preserved custom prose");
    fireEvent.press(screen.getByRole("button", { name: copy.en.replaceMessage }));
    await waitFor(() => expect(screen.queryByText(copy.en.regenerateBody)).toBeNull());
    expect(props.onRegenerate).toHaveBeenCalledTimes(2);
  });

  it.each(["Customized prose", ""])("requires explicit replace confirmation for custom text %p", async customText => {
    const props = defaults(); props.message.customText = customText; props.sourceChanged = true;
    render(<PersonalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.regenerate }));
    expect(props.onRegenerate).not.toHaveBeenCalled();
    expect(screen.getByText(copy.en.regenerateBody)).toBeTruthy();
    fireEvent.press(screen.getAllByRole("button", { name: copy.en.cancel })[0]);
    expect(props.onRegenerate).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.regenerate }));
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: copy.en.replaceMessage })); });
    expect(props.onRegenerate).toHaveBeenCalledTimes(1);
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("regenerates uncustomized text only after the explicit new-version action", async () => {
    const props = defaults(); render(<PersonalMessageForm {...props} sourceChanged />);
    expect(props.onRegenerate).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: copy.en.regenerate })); });
    expect(props.onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("selects only the chosen contact snapshot and removes only the chosen recipient", () => {
    const props = defaults(); render(<Harness {...props} contacts={[first, second]} />);
    fireEvent.press(screen.getByTestId(`personal-available-${first.id}`));
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.message, recipients: [snapshot] });
    expect(screen.getByTestId(`personal-recipient-${first.id}`).props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId(`personal-available-${second.id}`).props.accessibilityState.checked).toBe(false);
    fireEvent.press(screen.getByRole("button", { name: `${copy.en.removeRecipient}: ${first.displayName}` }));
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.message, recipients: [] });
  });

  it("displays reviewed snapshots when the reusable contact was subsequently edited", () => {
    const props = defaults(); props.message.recipients = [snapshot];
    const changed = { ...first, displayName: "Changed book entry", phoneNumber: "+14155550199" };
    render(<PersonalMessageForm {...props} contacts={[changed]} />);
    expect(screen.getByRole("checkbox", { name: `${copy.en.selectContact}, ${snapshot.name}, ${snapshot.relationship} · ${snapshot.phoneNumber}` })).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("prevents selecting the same normalized phone under a second contact identity", () => {
    const props = defaults(); props.message.recipients = [snapshot];
    render(<PersonalMessageForm {...props} contacts={[first, { ...second, phoneNumber: "(415) 555-0123" }]} />);
    fireEvent.press(screen.getByTestId(`personal-available-${second.id}`));
    expect(screen.getByText(copy.en.personalRecipientsDuplicate)).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("opens contact edits with actual reusable fields and leaves the message unchanged until Apply", () => {
    const props = defaults(); props.message.recipients = [snapshot];
    render(<PersonalMessageForm {...props} contacts={[first]} />);
    fireEvent.press(screen.getByTestId(`personal-edit-${first.id}`));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe(first.firstName);
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "Local edit");
    fireEvent.press(screen.getAllByRole("button", { name: copy.en.cancel })[0]);
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onApplyContact).not.toHaveBeenCalled();
  });

  it("allows explicitly editing a reviewed legacy recipient without guessing name parts or creating a contact", () => {
    const props = defaults(); props.message.recipients = [snapshot];
    render(<PersonalMessageForm {...props} contacts={[]} />);
    fireEvent.press(screen.getByTestId(`personal-edit-${first.id}`));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe(snapshot.phoneNumber);
    expect(screen.getByRole("button", { name: copy.en.apply }).props.accessibilityState.disabled).toBe(true);
    expect(props.onApplyContact).not.toHaveBeenCalled(); expect(props.onChange).not.toHaveBeenCalled();
  });

  it("edits the invoking recipient's phone and relationship instead of stale same-ID book values", async () => {
    const props = defaults(); props.message.recipients = [{ ...snapshot, phoneNumber: "+14155550199", relationship: "Family" }];
    render(<PersonalMessageForm {...props} contacts={[first]} />);
    fireEvent.press(screen.getByTestId(`personal-edit-${first.id}`));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe(first.firstName);
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe(first.lastName);
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+14155550199");
    expect(screen.getByTestId("personal-contact-relationship").props.value).toBe("Family");
    fireEvent.changeText(screen.getByTestId("personal-contact-relationship"), "Sibling");
    fireEvent.press(screen.getByRole("button", { name: copy.en.apply }));
    await waitFor(() => expect(props.onApplyContact).toHaveBeenCalledWith({ id: first.id, firstName: first.firstName, lastName: first.lastName, phoneNumber: "+14155550199", relationship: "Sibling" }));
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("requires manual name parts when a canonical same-ID snapshot name differs from the address book", () => {
    const props = defaults(); props.message.recipients = [{ ...snapshot, name: "Canonical custom name", phoneNumber: "+14155550199", relationship: "Family" }];
    render(<PersonalMessageForm {...props} contacts={[first]} />);
    fireEvent.press(screen.getByTestId(`personal-edit-${first.id}`));
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("+14155550199");
    expect(screen.getByTestId("personal-contact-relationship").props.value).toBe("Family");
    expect(screen.getByRole("button", { name: copy.en.apply })).toBeDisabled();
    expect(props.onApplyContact).not.toHaveBeenCalled();
  });

  it("disables message and recipient controls during a parent save", () => {
    const props = defaults(); props.message.recipients = [snapshot];
    render(<PersonalMessageForm {...props} contacts={[first, second]} disabled sourceChanged />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.editMessage }));
    fireEvent.press(screen.getByRole("button", { name: copy.en.regenerate }));
    fireEvent.press(screen.getByTestId(`personal-recipient-${first.id}`));
    fireEvent.press(screen.getByTestId(`personal-available-${second.id}`));
    expect(screen.getByTestId(`personal-recipient-${first.id}`).props.accessibilityState.disabled).toBe(true);
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onRegenerate).not.toHaveBeenCalled();
    expect(screen.queryByTestId("personal-message-editor-input")).toBeNull();
  });

  it("announces validation only on explicit save attempts without reading sensitive text", () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const props = defaults(); props.message.customText = "";
    const { rerender } = render(<PersonalMessageForm {...props} />);
    expect(announce).not.toHaveBeenCalled();
    rerender(<PersonalMessageForm {...props} validationAttempt={1} />);
    expect(announce).toHaveBeenCalledWith(copy.en.personalMessageRequired);
    rerender(<PersonalMessageForm {...props} message={{ ...props.message, customText: "New text" }} validationAttempt={1} />);
    expect(announce).toHaveBeenCalledTimes(1); announce.mockRestore();
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders the %s message and native editor with the correct direction", language => {
    const props = defaults(); render(<PersonalMessageForm {...props} language={language} />);
    const direction = ["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr";
    expect(StyleSheet.flatten(screen.getByTestId("personal-message-form").props.style).direction).toBe(direction);
    fireEvent.press(screen.getByRole("button", { name: copy[language].editMessage }));
    expect(StyleSheet.flatten(screen.getByTestId("personal-message-editor-input").props.style).writingDirection).toBe(direction);
    expect(screen.getByTestId("personal-message-editor-input").props.multiline).toBe(true);
  });
});
