import React from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { LegalSupportOfferForm } from "../LegalSupportOfferForm";
import type { LegalSupportOfferFormProps } from "../LegalSupportOfferForm";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-support.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const defaults = (): LegalSupportOfferFormProps => ({ language: "en", decision: "unanswered", onChange: jest.fn(), errors: {}, onOpenAbout: jest.fn().mockResolvedValue(undefined) });

describe("Optional legal support offer", () => {
  it("does not opt in or open an external link on mount", () => {
    const props = defaults(); render(<LegalSupportOfferForm {...props} />);
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onOpenAbout).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: copy.en.yes }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByRole("radio", { name: copy.en.noThanks }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByText(copy.en.offerPermission)).toBeTruthy();
  });
  it("requires explicit accept or decline and preserves the controlled answer", () => {
    const props = defaults(); render(<LegalSupportOfferForm {...props} decision="accepted" />);
    fireEvent.press(screen.getByRole("radio", { name: copy.en.noThanks }));
    expect(props.onChange).toHaveBeenLastCalledWith("declined");
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes }));
    expect(props.onChange).toHaveBeenLastCalledWith("accepted");
    expect(screen.getByRole("radio", { name: copy.en.yes }).props.accessibilityState.checked).toBe(true);
  });
  it("announces validation only on an invalid submission", () => {
    const props = defaults(); props.errors = { supportDecision: "supportRequired" };
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const view = render(<LegalSupportOfferForm {...props} />);
    expect(screen.queryByText(copy.en.supportRequired)).toBeNull();
    view.rerender(<LegalSupportOfferForm {...props} validationAttempt={1} />);
    expect(screen.getByText(copy.en.supportRequired).props.accessibilityRole).toBe("alert");
    expect(announce).toHaveBeenCalledWith(copy.en.supportRequired);
  });
  it("awaits one About request and translates failures without revealing details", async () => {
    const props = defaults(); let fail!: (error: Error) => void;
    props.onOpenAbout = jest.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
    render(<LegalSupportOfferForm {...props} />);
    fireEvent.press(screen.getByTestId("support-about")); fireEvent.press(screen.getByTestId("support-about"));
    expect(props.onOpenAbout).toHaveBeenCalledTimes(1);
    await act(async () => { fail(new Error("private transport detail")); });
    expect(screen.getByText(copy.en.supportLinkError)).toBeTruthy();
    expect(screen.queryByText("private transport detail")).toBeNull();
    props.onOpenAbout = jest.fn().mockResolvedValue(undefined);
  });
  it("blocks disabled answer and About callbacks", () => {
    const props = defaults(); render(<LegalSupportOfferForm {...props} disabled />);
    fireEvent.press(screen.getByRole("radio", { name: copy.en.yes })); fireEvent.press(screen.getByTestId("support-about"));
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onOpenAbout).not.toHaveBeenCalled();
  });
  it("does not update the departed offer after a delayed About request", async () => {
    const props = defaults(); let finish!: () => void;
    props.onOpenAbout = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = render(<LegalSupportOfferForm {...props} />); fireEvent.press(screen.getByTestId("support-about")); view.unmount();
    await act(async () => { finish(); }); expect(props.onChange).not.toHaveBeenCalled();
  });
  it.each(Object.keys(copy) as AppLanguage[])("renders translated consent and choices in %s", language => {
    render(<LegalSupportOfferForm {...defaults()} language={language} />);
    expect(screen.getByText(copy[language].offerTitle)).toBeTruthy(); expect(screen.getByText(copy[language].offerPermission)).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("legal-support-offer-form").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every(value => value.trim().length > 0)).toBe(true);
  });
});
