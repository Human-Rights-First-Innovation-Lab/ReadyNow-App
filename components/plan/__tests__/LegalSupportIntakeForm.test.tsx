import React from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { LegalSupportIntakeForm } from "../LegalSupportIntakeForm";
import type { LegalSupportIntakeFormProps } from "../LegalSupportIntakeForm";
import { createEmptyBasicPlanDraft } from "../../../lib/plan/basic-plan-draft";
import type { AppLanguage } from "../../../app/utils/app-settings";
import copy from "../../../app/translations/basic-plan-support.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
const defaults = (): LegalSupportIntakeFormProps => {
  const { owner, legal } = createEmptyBasicPlanDraft("support-ui").values;
  return { language: "en", owner: { ...owner, firstName: "Amina", lastName: "Rivera" }, intake: legal.intake, onChange: jest.fn(), errors: {}, onRequestLocation: jest.fn().mockResolvedValue(undefined), onOpenPrivacy: jest.fn().mockResolvedValue(undefined), onEditOwner: jest.fn() };
};

describe("Legal support intake", () => {
  it("does not request permission, consent or write on mount", () => {
    const props = defaults(); render(<LegalSupportIntakeForm {...props} />);
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onRequestLocation).not.toHaveBeenCalled();
    expect(screen.getByTestId("support-location-consent").props.value).toBe(false);
    expect(screen.getByText(copy.en.locationNotRequested)).toBeTruthy();
    expect(screen.queryByTestId("support-allow-location")).toBeNull();
    expect(screen.getByTestId("support-owner-name").props.children).toBe("Amina Rivera");
  });
  it("changes consent separately from the OS permission request", async () => {
    const props = defaults(); const view = render(<LegalSupportIntakeForm {...props} />);
    fireEvent(screen.getByTestId("support-location-consent"), "valueChange", true);
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, locationPermission: "yes" });
    expect(props.onRequestLocation).not.toHaveBeenCalled();
    view.rerender(<LegalSupportIntakeForm {...props} intake={{ ...props.intake, locationPermission: "yes" }} />);
    fireEvent.press(screen.getByTestId("support-allow-location"));
    await act(async () => {});
    expect(props.onRequestLocation).toHaveBeenCalledTimes(1);
    expect(props.onChange).toHaveBeenCalledTimes(1);
  });
  it("updates exact field text while retaining unrelated intake fields and reviewed identity", () => {
    const props = defaults(); props.intake = { ...props.intake, emergencyContact: { contactId: "reviewed-contact", name: "Old Name", phoneNumber: "+14155550123", relationship: "Friend" }, email: "existing@example.org", locationPermission: "yes", locationAuthorization: "denied" };
    render(<LegalSupportIntakeForm {...props} />);
    fireEvent.changeText(screen.getByTestId("support-countryOfBirth"), "  Canada  ");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, countryOfBirth: "  Canada  " });
    fireEvent.changeText(screen.getByTestId("support-emergencyContactName"), " New Contact ");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, emergencyContact: { ...props.intake.emergencyContact, name: " New Contact " } });
    fireEvent.changeText(screen.getByTestId("support-email"), " contact@example.org ");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, email: " contact@example.org " });
    expect(screen.getByLabelText(copy.en.emergencyContactEmail)).toBeTruthy();
  });
  it("defers the new emergency-contact identity to the controller without updating a contact book", () => {
    const props = defaults(); render(<LegalSupportIntakeForm {...props} />);
    fireEvent.changeText(screen.getByTestId("support-emergencyContactPhone"), "4155550123");
    expect(props.onChange).toHaveBeenCalledWith({ ...props.intake, emergencyContact: { contactId: "", name: "", phoneNumber: "4155550123", relationship: "" } });
  });
  it("displays ISO birthdays in month/day/year and preserves incomplete and invalid entry", () => {
    const props = defaults(); props.intake.dateOfBirth = "1990-07-21"; render(<LegalSupportIntakeForm {...props} />);
    expect(screen.getByTestId("support-dateOfBirth").props.value).toBe("07/21/1990");
    fireEvent.changeText(screen.getByTestId("support-dateOfBirth"), "02/29/2000");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, dateOfBirth: "2000-02-29" });
    fireEvent.changeText(screen.getByTestId("support-dateOfBirth"), "02/31/2000");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, dateOfBirth: "02/31/2000" });
    fireEvent.changeText(screen.getByTestId("support-dateOfBirth"), "02/");
    expect(props.onChange).toHaveBeenLastCalledWith({ ...props.intake, dateOfBirth: "02/" });
  });
  it("shows field validation on blur and announces first error only on explicit submit", () => {
    const props = defaults(); props.errors = { countryOfBirth: "supportRequired", dateOfBirth: "supportInvalidDate" };
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const view = render(<LegalSupportIntakeForm {...props} />);
    expect(screen.queryByText(copy.en.supportRequired)).toBeNull();
    fireEvent(screen.getByTestId("support-dateOfBirth"), "blur");
    expect(screen.getByText(copy.en.supportInvalidDate)).toBeTruthy();
    view.rerender(<LegalSupportIntakeForm {...props} validationAttempt={1} />);
    expect(screen.getByText(copy.en.supportRequired)).toBeTruthy(); expect(announce).toHaveBeenCalledWith(copy.en.supportRequired);
  });
  it.each(["not-requested", "granted", "denied", "unavailable", "error"] as const)("shows truthful %s device permission separately from consent", locationAuthorization => {
    const props = defaults(); props.intake = { ...props.intake, locationPermission: "yes", locationAuthorization };
    render(<LegalSupportIntakeForm {...props} />);
    const key = ({ "not-requested": "locationNotRequested", granted: "locationGranted", denied: "locationDenied", unavailable: "locationUnavailable", error: "locationError" } as const)[locationAuthorization];
    expect(screen.getByText(copy.en[key])).toBeTruthy();
    expect(screen.getByTestId("support-location-consent").props.value).toBe(true);
    expect(Boolean(screen.queryByTestId("support-allow-location"))).toBe(locationAuthorization !== "granted");
  });
  it("deduplicates asynchronous permission requests and retains denial when they fail", async () => {
    const props = defaults(); props.intake = { ...props.intake, locationPermission: "yes", locationAuthorization: "denied" }; let fail!: (error: Error) => void;
    props.onRequestLocation = jest.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
    render(<LegalSupportIntakeForm {...props} />);
    fireEvent.press(screen.getByTestId("support-allow-location")); fireEvent.press(screen.getByTestId("support-allow-location"));
    fireEvent.changeText(screen.getByTestId("support-email"), "wrong@example.org");
    expect(props.onRequestLocation).toHaveBeenCalledTimes(1); expect(props.onChange).not.toHaveBeenCalled();
    await act(async () => { fail(new Error("private permission detail")); });
    expect(screen.getByText(copy.en.locationDenied)).toBeTruthy(); expect(screen.getByText(copy.en.locationError)).toBeTruthy();
    expect(screen.queryByText("private permission detail")).toBeNull();
  });
  it("awaits privacy and reports a translated open failure", async () => {
    const props = defaults(); props.onOpenPrivacy = jest.fn().mockRejectedValue(new Error("private link detail"));
    render(<LegalSupportIntakeForm {...props} />); fireEvent.press(screen.getByTestId("support-privacy"));
    await act(async () => {}); expect(screen.getByText(copy.en.supportLinkError)).toBeTruthy();
    expect(screen.queryByText("private link detail")).toBeNull();
  });
  it("lets the controller edit missing owner information without fabricating it", () => {
    const props = defaults(); props.owner.firstName = ""; props.errors = { firstName: "supportRequired" };
    render(<LegalSupportIntakeForm {...props} validationAttempt={1} />);
    expect(screen.getByText(copy.en.supportRequired)).toBeTruthy(); fireEvent.press(screen.getByTestId("support-edit-owner"));
    expect(props.onEditOwner).toHaveBeenCalledTimes(1); expect(props.onChange).not.toHaveBeenCalled();
  });
  it("blocks fields, edit, switch and permission while disabled", () => {
    const props = defaults(); props.intake.locationPermission = "yes";
    render(<LegalSupportIntakeForm {...props} disabled />);
    fireEvent.changeText(screen.getByTestId("support-countryOfBirth"), "Unexpected"); fireEvent(screen.getByTestId("support-location-consent"), "valueChange", false);
    fireEvent.press(screen.getByTestId("support-edit-owner")); fireEvent.press(screen.getByTestId("support-allow-location")); fireEvent.press(screen.getByTestId("support-privacy"));
    expect(props.onChange).not.toHaveBeenCalled(); expect(props.onEditOwner).not.toHaveBeenCalled(); expect(props.onRequestLocation).not.toHaveBeenCalled(); expect(props.onOpenPrivacy).not.toHaveBeenCalled();
    expect(screen.getByTestId("support-email").props.editable).toBe(false);
  });
  it("does not update a departed form after a delayed permission request", async () => {
    const props = defaults(); props.intake.locationPermission = "yes"; let finish!: () => void;
    props.onRequestLocation = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = render(<LegalSupportIntakeForm {...props} />); fireEvent.press(screen.getByTestId("support-allow-location")); view.unmount();
    await act(async () => { finish(); }); expect(props.onChange).not.toHaveBeenCalled();
  });
  it.each(Object.keys(copy) as AppLanguage[])("renders all required fields and LTR numeric/email values in %s", language => {
    render(<LegalSupportIntakeForm {...defaults()} language={language} />);
    expect(screen.getByText(copy[language].intakeTitle)).toBeTruthy(); expect(screen.getByLabelText(copy[language].emergencyContactEmail)).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("legal-support-intake-form").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    for (const name of ["support-dateOfBirth", "support-email", "support-emergencyContactPhone"]) expect(StyleSheet.flatten(screen.getByTestId(name).props.style).writingDirection).toBe("ltr");
  });
});
