import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { BasicPlanSourceForm } from "../BasicPlanSourceForm";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import { BASIC_PLAN_SOURCE_STEPS, getBasicPlanSourceErrors, type BasicPlanSourceStep } from "../../../lib/plan/basic-plan-source";
import type { BasicPlanValues } from "../../../types/basic-plan";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-source.json";
import accountCopy from "../../../app/translations/account-flow.json";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

const emptyValues = () => createEmptyBasicPlanDraft("source-form-test").values;

function Harness({ step, initial = emptyValues(), language = "en", disabled = false, onChange = () => {} }: {
  step: BasicPlanSourceStep; initial?: BasicPlanValues; language?: AppLanguage; disabled?: boolean;
  onChange?: (values: BasicPlanValues) => void;
}) {
  const [values, setValues] = useState(initial);
  return <BasicPlanSourceForm language={language} step={step} values={values}
    errors={getBasicPlanSourceErrors(step, values)} disabled={disabled}
    onChange={next => { onChange(next); setValues(next); }} />;
}

describe("Basic Plan source forms", () => {
  it("keeps owner fields empty and localizes required hints without making middle name required", () => {
    render(<Harness step="owner" />);
    for (const key of ["firstName", "middleName", "lastName"] as const) expect(screen.getByTestId(`source-${key}`).props.value).toBe("");
    expect(screen.getByLabelText(copy.en.firstName).props.accessibilityHint).toBe(copy.en.requiredHint);
    expect(screen.getByLabelText(copy.en.lastName).props.accessibilityHint).toBe(copy.en.requiredHint);
    expect(screen.getByLabelText(copy.en.middleName).props.accessibilityHint).toBeUndefined();
    expect(screen.queryAllByText(copy.en.sourceRequired)).toHaveLength(0);
    expect(screen.queryByText(copy.en.skip)).toBeNull();
  });

  it("updates exactly the edited owner field and preserves unrelated values", () => {
    const values = emptyValues();
    values.owner.lastName = "Existing family name";
    values.medical.otherNeeds = "Existing care note";
    const onChange = jest.fn();
    render(<Harness step="owner" initial={values} onChange={onChange} />);
    fireEvent.changeText(screen.getByTestId("source-firstName"), "New given name");
    expect(onChange).toHaveBeenLastCalledWith({ ...values, owner: { ...values.owner, firstName: "New given name" } });
    expect(values.owner.firstName).toBe("");
    expect(screen.getByTestId("source-lastName").props.value).toBe("Existing family name");
  });

  it.each(["a-number", "medications", "doctor"] as const)("shows %s details only after Yes and retains them through No then Yes", step => {
    const values = emptyValues();
    const field = step === "a-number" ? "aNumber" : step === "medications" ? "medications" : "doctorFirstName";
    const retained = step === "a-number" ? "987654321" : step === "medications" ? "Previously entered instructions" : "Previously entered given name";
    values.owner.aNumber = step === "a-number" ? retained : "";
    values.medical.medications = step === "medications" ? retained : "";
    values.medical.doctor.firstName = step === "doctor" ? retained : "";
    render(<Harness step={step} initial={values} />);
    expect(screen.queryByTestId(`source-${field}`)).toBeNull();
    expect(screen.getByRole("radio", { name: copy.en.yes }).props.accessibilityState.checked).toBe(false);
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    expect(screen.getByTestId(`source-${field}`).props.value).toBe(retained);
    fireEvent.press(screen.getByRole("radio", { name: copy.en.no }));
    expect(screen.queryByTestId(`source-${field}`)).toBeNull();
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    expect(screen.getByTestId(`source-${field}`).props.value).toBe(retained);
  });

  it.each(["a-number", "doctor"] as const)("preserves raw %s paste, excess digits and middle edits for validation", step => {
    const values = emptyValues();
    values.owner.hasANumber = "yes";
    values.medical.hasDoctor = "yes";
    const field = step === "a-number" ? "aNumber" : "doctorPhoneNumber";
    render(<Harness step={step} initial={values} />);
    for (const text of step === "a-number" ? ["9876543210", "A987654321", "987604321"] : ["+1 (415) 555-0123", "+1 (415) 555-01234", "+1 (415) 505-0123"]) {
      fireEvent.changeText(screen.getByTestId(`source-${field}`), text);
      expect(screen.getByTestId(`source-${field}`).props.value).toBe(text);
      expect(screen.getByTestId(`source-${field}`).props.selection).toBeUndefined();
    }
  });

  it("shows a field error on blur, clears it when corrected and does not announce while typing", () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const values = emptyValues(); values.owner.hasANumber = "yes";
    render(<Harness step="a-number" initial={values} />);
    fireEvent.changeText(screen.getByTestId("source-aNumber"), "123");
    expect(screen.queryByText(copy.en.sourceInvalidANumber)).toBeNull();
    fireEvent(screen.getByTestId("source-aNumber"), "blur", {});
    expect(screen.getByText(copy.en.sourceInvalidANumber)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId("source-aNumber"), "987654321");
    expect(screen.queryByText(copy.en.sourceInvalidANumber)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    announce.mockRestore();
  });

  it("announces only explicit invalid attempts, using translated errors without source values", () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const values = emptyValues();
    const { rerender } = render(<BasicPlanSourceForm language="ar" step="doctor" values={values} onChange={() => {}} errors={{ hasDoctor: "sourceRequired" }} />);
    expect(announce).not.toHaveBeenCalled();
    rerender(<BasicPlanSourceForm language="ar" step="doctor" values={values} onChange={() => {}} errors={{ hasDoctor: "sourceRequired" }} validationAttempt={1} />);
    expect(announce).toHaveBeenCalledWith(copy.ar.sourceRequired);
    rerender(<BasicPlanSourceForm language="ar" step="doctor" values={values} onChange={() => {}} errors={{ doctorPhoneNumber: "sourceInvalidPhone" }} validationAttempt={1} />);
    expect(announce).toHaveBeenCalledTimes(1);
    announce.mockRestore();
  });

  it.each(["documents", "medications", "medical-needs"] as const)("uses multiline %s instructions without persisting example content", step => {
    const values = emptyValues(); values.medical.takesMedications = "yes";
    const field = step === "medical-needs" ? "otherNeeds" : step;
    const onChange = jest.fn();
    render(<Harness step={step} initial={values} onChange={onChange} />);
    const input = screen.getByTestId(`source-${field}`);
    expect(input.props.multiline).toBe(true);
    expect(input.props.value).toBe("");
    expect(typeof input.props.placeholder).toBe("string");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.changeText(input, "Line one\nLine two");
    expect(screen.getByTestId(`source-${field}`).props.value).toBe("Line one\nLine two");
  });

  it("opens and dismisses the document guide without changing answers", () => {
    const onChange = jest.fn();
    render(<Harness step="documents" onChange={onChange} />);
    expect(screen.queryByText(copy.en.guideBody)).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: copy.en.documentGuideAction }));
    expect(screen.getByText(copy.en.guideBody)).toBeTruthy();
    expect(screen.getByText(copy.en.guideAccess)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: copy.en.close }));
    expect(screen.queryByText(copy.en.guideBody)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens the existing privacy explanation without changing answers", () => {
    const onChange = jest.fn();
    render(<Harness step="a-number" onChange={onChange} />);
    fireEvent.press(screen.getByRole("button", { name: copy.en.privacyLink }));
    expect(screen.getByText(accountCopy.en.privacyTitle)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: accountCopy.en.close }));
    expect(screen.queryByText(accountCopy.en.privacyTitle)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(BASIC_PLAN_SOURCE_STEPS)("disables all %s inputs and choices while persistence is pending", step => {
    const values = emptyValues(); values.owner.hasANumber = "yes"; values.medical.hasDoctor = "yes"; values.medical.takesMedications = "yes";
    const onChange = jest.fn();
    render(<Harness step={step} initial={values} disabled onChange={onChange} />);
    for (const input of screen.queryAllByTestId(/^source-(firstName|middleName|lastName|aNumber|documents|medications|doctorFirstName|doctorLastName|doctorPhoneNumber|otherNeeds)$/)) {
      expect(input.props.editable).toBe(false);
      fireEvent.changeText(input, "Late edit");
    }
    for (const radio of screen.queryAllByRole("radio")) {
      expect(radio.props.accessibilityState.disabled).toBe(true);
      fireEvent.press(radio);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders all six forms with complete %s copy and matching direction", language => {
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every(value => value.trim().length > 0)).toBe(true);
    const values = emptyValues();
    const { rerender } = render(<BasicPlanSourceForm language={language} step="owner" values={values} errors={{}} onChange={() => {}} />);
    for (const step of BASIC_PLAN_SOURCE_STEPS) {
      rerender(<BasicPlanSourceForm language={language} step={step} values={values} errors={{}} onChange={() => {}} />);
      expect(StyleSheet.flatten(screen.getByTestId(`basic-plan-source-${step}`).props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
      expect(screen.getByRole("header")).toBeTruthy();
    }
  });

  it.each(["ar", "dr", "ps"] as const)("keeps raw numeric inputs LTR inside the %s form", language => {
    const values = emptyValues(); values.owner.hasANumber = "yes"; values.medical.hasDoctor = "yes";
    const { rerender } = render(<Harness step="a-number" initial={values} language={language} />);
    expect(StyleSheet.flatten(screen.getByTestId("source-aNumber").props.style)).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
    rerender(<Harness step="doctor" initial={values} language={language} />);
    expect(StyleSheet.flatten(screen.getByTestId("source-doctorPhoneNumber").props.style)).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
  });
});
