import React from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { BasicPlanLegalForm } from "../BasicPlanLegalForm";
import type { BasicPlanLegalFormProps } from "../BasicPlanLegalForm";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-legal.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const defaults = (): BasicPlanLegalFormProps => ({ language: "en", step: "legal-choice", legal: createEmptyBasicPlanDraft("legal-ui").values.legal, onChange: jest.fn(), errors: {} });

describe("Basic Plan lawyer details", () => {
  it("starts without choosing or changing a lawyer answer", () => {
    const props = defaults(); render(<BasicPlanLegalForm {...props} />);
    expect(screen.queryByTestId("legal-lawyer-fields")).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: copy.en.unknown }).props.accessibilityState.checked).toBe(false);
  });

  it("changes the answer without erasing retained lawyer details or consent", () => {
    const props = defaults(); props.legal.hasLawyer = "yes"; props.legal.lawyer = { firstName: "Ana", lastName: "Ortiz", phoneNumber: "+14155550121", practice: "Firm" }; props.legal.supportDecision = "accepted";
    render(<BasicPlanLegalForm {...props} />);
    fireEvent.press(screen.getByRole("radio", { name: copy.en.no }));
    expect(props.onChange).toHaveBeenCalledWith({ ...props.legal, hasLawyer: "no" });
    fireEvent.press(screen.getByRole("radio", { name: copy.en.unknown }));
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.legal, hasLawyer: "unknown" });
  });

  it("keeps exact native field content and never edits a shared contact", () => {
    const props = defaults(); props.legal.hasLawyer = "yes";
    render(<BasicPlanLegalForm {...props} />);
    fireEvent.changeText(screen.getByTestId("legal-firstName"), "  First  ");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.legal, lawyer: { ...props.legal.lawyer, firstName: "  First  " } });
    fireEvent.changeText(screen.getByTestId("legal-practice"), " Optional firm ");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.legal, lawyer: { ...props.legal.lawyer, practice: " Optional firm " } });
    expect(screen.getByTestId("legal-phoneNumber").props.keyboardType).toBe("phone-pad");
  });

  it("shows validation only after blur or explicit invalid submission", () => {
    const props = defaults(); props.legal.hasLawyer = "yes"; props.errors = { lawyerFirstName: "legalRequired", lawyerPhoneNumber: "legalInvalidPhone" };
    const view = render(<BasicPlanLegalForm {...props} />);
    expect(screen.queryByText(copy.en.legalRequired)).toBeNull();
    fireEvent(screen.getByTestId("legal-firstName"), "blur");
    expect(screen.getByText(copy.en.legalRequired)).toBeTruthy();
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    view.rerender(<BasicPlanLegalForm {...props} validationAttempt={1} />);
    expect(screen.getByText(copy.en.legalInvalidPhone)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(copy.en.legalRequired);
  });

  it("blocks disabled native edits and answer callbacks", () => {
    const props = defaults(); props.legal.hasLawyer = "yes";
    render(<BasicPlanLegalForm {...props} disabled />);
    fireEvent.changeText(screen.getByTestId("legal-firstName"), "Unexpected");
    fireEvent.press(screen.getByRole("radio", { name: copy.en.no }));
    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("legal-phoneNumber").props.editable).toBe(false);
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders complete localized fields and numeric direction for %s", language => {
    const props = defaults(); props.legal.hasLawyer = "yes";
    render(<BasicPlanLegalForm {...props} language={language} step="lawyer-details" />);
    expect(screen.getByText(copy[language].title)).toBeTruthy();
    expect(screen.getByLabelText(copy[language].practice)).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-legal-form").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(StyleSheet.flatten(screen.getByTestId("legal-phoneNumber").props.style).writingDirection).toBe("ltr");
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every(value => value.trim().length > 0)).toBe(true);
  });
});
