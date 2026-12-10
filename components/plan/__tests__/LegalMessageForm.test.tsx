import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { LegalMessageForm } from "../LegalMessageForm";
import type { LegalMessageFormProps } from "../LegalMessageForm";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-legal.json";
import personal from "../../../app/translations/basic-plan-personal.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const lawyer = { contactId: "lawyer-ui", name: "Ana Ortiz", phoneNumber: "+14155550121", relationship: "Lawyer" };
const defaults = (): LegalMessageFormProps => ({ language: "en", message: { generatedText: "Hello Owner Name", customText: null, recipients: [lawyer] }, generated: { text: "Hello Owner Name", segments: [{ text: "Hello " }, { text: "Owner Name", source: true }] }, sourceChanged: false, lawyerChanged: false, currentLawyer: lawyer, onApplyMessage: jest.fn().mockResolvedValue(undefined), onRegenerate: jest.fn().mockResolvedValue(undefined), onReviewLawyer: jest.fn().mockResolvedValue(undefined), onEditLawyer: jest.fn() });

describe("Legal Support Message presentation", () => {
  it("highlights only exact fresh source segments without mutating text or recipient on mount", () => {
    const props = defaults(); render(<LegalMessageForm {...props} />);
    expect(screen.getByTestId("legal-source-value-1").props.children).toBe("Owner Name");
    expect(props.onRegenerate).not.toHaveBeenCalled(); expect(props.onReviewLawyer).not.toHaveBeenCalled();
    expect(screen.getByTestId("legal-lawyer-recipient")).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: personal.en.addContact })).toBeNull();
    expect(screen.queryByRole("button", { name: personal.en.removeRecipient })).toBeNull();
  });

  it("preserves stale baseline and custom text without source highlighting", () => {
    const props = defaults(); props.generated.text = "New generated value"; props.sourceChanged = true;
    const view = render(<LegalMessageForm {...props} />);
    expect(screen.getByTestId("legal-message-text").props.children).toBe("Hello Owner Name");
    expect(screen.queryAllByTestId(/^legal-source-value-/)).toHaveLength(0);
    expect(screen.getByText(copy.en.sourceChanged)).toBeTruthy();
    view.rerender(<LegalMessageForm {...props} message={{ ...props.message, customText: " Exact custom\n " }} />);
    expect(screen.getByTestId("legal-message-text").props.children).toBe(" Exact custom\n ");
    expect(props.onRegenerate).not.toHaveBeenCalled();
  });

  it("cancels exact local native edits without saving", () => {
    const props = defaults(); render(<LegalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: personal.en.editMessage }));
    expect(screen.getByTestId("legal-message-editor-input").props.value).toBe(props.message.generatedText);
    fireEvent.changeText(screen.getByTestId("legal-message-editor-input"), "  Uncommitted\n\n ");
    fireEvent.press(screen.getAllByRole("button", { name: personal.en.cancel })[0]);
    expect(props.onApplyMessage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("legal-message-editor-input")).toBeNull();
  });

  it("awaits durable exact edit saving, rejects double save and keeps failed edits for retry", async () => {
    const props = defaults(); let finish!: () => void;
    props.onApplyMessage = jest.fn().mockRejectedValueOnce(new Error("sensitive details")).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<LegalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: personal.en.editMessage }));
    fireEvent.changeText(screen.getByTestId("legal-message-editor-input"), "  Exact\n\n ");
    fireEvent.press(screen.getByRole("button", { name: personal.en.saveEdits }));
    await waitFor(() => expect(screen.getByText(copy.en.legalSaveError)).toBeTruthy());
    expect(screen.getByTestId("legal-message-editor-input").props.value).toBe("  Exact\n\n ");
    expect(screen.queryByText("sensitive details")).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: personal.en.saveEdits }));
    fireEvent.press(screen.getByRole("button", { name: personal.en.saveEdits }));
    fireEvent.press(screen.getAllByRole("button", { name: personal.en.cancel })[0]);
    expect(props.onApplyMessage).toHaveBeenCalledTimes(2);
    expect(props.onApplyMessage).toHaveBeenLastCalledWith("  Exact\n\n ");
    expect(screen.getByTestId("legal-message-editor-input").props.editable).toBe(false);
    await act(async () => { finish(); });
    expect(screen.queryByTestId("legal-message-editor-input")).toBeNull();
  });

  it("requires explicit replacement of deliberate empty custom prose", async () => {
    const props = defaults(); props.message.customText = "";
    render(<LegalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: personal.en.regenerate }));
    expect(props.onRegenerate).not.toHaveBeenCalled();
    expect(screen.getByTestId("legal-regenerate-confirmation")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: personal.en.replaceMessage }));
    await waitFor(() => expect(screen.queryByTestId("legal-regenerate-confirmation")).toBeNull());
    expect(props.onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("keeps replacement confirmation open on regeneration failure", async () => {
    const props = defaults(); props.message.customText = "Saved exact custom"; props.onRegenerate = jest.fn().mockRejectedValue(new Error("private error"));
    render(<LegalMessageForm {...props} />);
    fireEvent.press(screen.getByRole("button", { name: personal.en.regenerate }));
    fireEvent.press(screen.getByRole("button", { name: personal.en.replaceMessage }));
    await waitFor(() => expect(screen.getByText(copy.en.legalSaveError)).toBeTruthy());
    expect(screen.getByTestId("legal-regenerate-confirmation")).toBeTruthy();
    expect(screen.getByTestId("legal-message-text").props.children).toBe("Saved exact custom");
  });

  it("shows both old recipient and current lawyer until explicit awaited review", async () => {
    const props = defaults(); props.lawyerChanged = true; props.currentLawyer = { ...lawyer, name: "New Lawyer", phoneNumber: "+14155550122" };
    render(<LegalMessageForm {...props} />);
    expect(screen.getByText(lawyer.name)).toBeTruthy(); expect(screen.getByText("New Lawyer")).toBeTruthy();
    expect(props.onReviewLawyer).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole("button", { name: copy.en.reviewLawyer }));
    await waitFor(() => expect(props.onReviewLawyer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: copy.en.editLawyer }).props.accessibilityState.disabled).toBe(false));
    fireEvent.press(screen.getByRole("button", { name: copy.en.editLawyer }));
    expect(props.onEditLawyer).toHaveBeenCalledTimes(1);
  });

  it("never offers an invalid missing lawyer for review and announces explicit validation", () => {
    const props = defaults(); props.lawyerChanged = true; props.currentLawyer = null; props.message.recipients = []; props.errors = { lawyer: "legalLawyerRequired" };
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    render(<LegalMessageForm {...props} validationAttempt={1} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.reviewLawyer }));
    expect(props.onReviewLawyer).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledWith(copy.en.legalLawyerRequired);
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders localized fixed recipient and numeric direction in %s", language => {
    const props = defaults(); render(<LegalMessageForm {...props} language={language} />);
    expect(screen.getByText(copy[language].messageTitle)).toBeTruthy();
    expect(screen.getByText(copy[language].recipientBody)).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("legal-message-form").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});
