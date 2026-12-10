import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { BasicPlanPreview } from "../BasicPlanPreview";
import copy from "../../../app/translations/basic-plan.json";
import sourceCopy from "../../../app/translations/basic-plan-source.json";
import personalCopy from "../../../app/translations/basic-plan-personal.json";
import legalCopy from "../../../app/translations/basic-plan-legal.json";
import supportCopy from "../../../app/translations/basic-plan-support.json";
import completionCopy from "../../../app/translations/basic-plan-completion.json";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: jest.fn(() => [true, null]), isLoaded: jest.fn(() => true), loadAsync: jest.fn(async () => undefined) }));
jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("@react-navigation/native", () => ({ useNavigation: () => ({ dispatch: jest.fn() }), usePreventRemove: jest.fn() }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
// Preview flows must remain usable without importing protected repositories,
// authentication, native contact helpers, or real persistent storage.
jest.mock("../../../lib/plan/legal-message-store", () => { throw new Error("Preview imported Legal publication storage"); });
jest.mock("../../../lib/plan/personal-message-store", () => { throw new Error("Preview imported Personal publication storage"); });
jest.mock("../../../lib/plan/owned-basic-plan-store", () => { throw new Error("Preview imported owned draft storage"); });
jest.mock("../../../app/utils/auth-service", () => { throw new Error("Preview imported authentication"); });
jest.mock("../../../app/utils/personal-contact-import", () => { throw new Error("Preview imported native contacts"); });
jest.mock("../../../lib/plan/legal-support-store", () => { throw new Error("Preview imported referral storage"); });
jest.mock("../../../app/utils/legal-support-location", () => { throw new Error("Preview imported native location"); });
jest.mock("../../../app/services/nilra-api", () => { throw new Error("Preview imported referral transport"); });
jest.mock("../../../lib/plan/basic-plan-completion-store", () => { throw new Error("Preview imported completion storage"); });
jest.mock("../../../app/utils/basic-plan-clipboard", () => { throw new Error("Preview imported native clipboard"); });
jest.mock("expo-secure-store", () => { throw new Error("Preview imported native persistent storage"); });

async function press(label: string) {
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: label })); });
}

describe("Synthetic Basic Plan layout preview", () => {
  it("runs the same six functional forms using only local synthetic persistence", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="owner" />);
    expect(screen.getByTestId("source-firstName").props.value).toBe("");
    expect(screen.getByTestId("source-lastName").props.value).toBe("");
    expect(screen.getByRole("button", { name: sourceCopy.en.continue })).toBeDisabled();
    fireEvent.changeText(screen.getByTestId("source-firstName"), "Preview first");
    fireEvent.changeText(screen.getByTestId("source-lastName"), "Preview last");
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("basic-plan-source-a-number")).toBeTruthy();
    fireEvent.press(screen.getByRole("radio", { name: sourceCopy.en.no }));
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("source-documents").props.value).toBe("");
    await press(sourceCopy.en.skip);
    expect(screen.getByTestId("basic-plan-source-medications")).toBeTruthy();
    fireEvent.press(screen.getByRole("radio", { name: sourceCopy.en.no }));
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("basic-plan-source-doctor")).toBeTruthy();
    await press(sourceCopy.en.skip);
    expect(screen.getByTestId("source-otherNeeds").props.value).toBe("");
    await press(sourceCopy.en.skip);
    expect(screen.getByTestId("personal-message-form")).toBeTruthy();
    expect(screen.getByText("Preview first Preview last")).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId("basic-plan-nav-alert")); });
    await waitFor(() => expect(screen.getByTestId("preview-selected-tab").props.children).toBe("Alert"));
    expect(screen.getByTestId("preview-selected-tab").props.children).toBe("Alert");
    expect(screen.getByText(copy.en.previewNotice)).toBeTruthy();
    expect(screen.getByTestId("personal-message-form")).toBeTruthy();
  });

  it.each(["a-number", "documents", "medications", "doctor", "medical-needs"] as const)("opens the requested %s empty form without forcing earlier synthetic skips", step => {
    render(<BasicPlanPreview initialLanguage="en" initialStep={step} />);
    expect(screen.getByTestId(`basic-plan-source-${step}`)).toBeTruthy();
    if (step === "documents") expect(screen.getByTestId("source-documents").props.value).toBe("");
    if (step === "medical-needs") expect(screen.getByTestId("source-otherNeeds").props.value).toBe("");
    expect(screen.getByRole("button", { name: sourceCopy.en.continue })).toBeDisabled();
  });

  it("hides only the synthetic banner for a development visual comparison", () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="owner" presentation />);
    expect(screen.queryByText(copy.en.previewNotice)).toBeNull();
    expect(screen.queryByText(copy.en.previewTitle)).toBeNull();
    expect(screen.getByTestId("source-firstName").props.value).toBe("");
  });

  it("opens an actual Personal Message draft with synthetic source values and no auto-selected contacts", () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="personal-message" />);
    expect(screen.getByTestId("personal-message-form")).toBeTruthy();
    expect(screen.getByText("Synthetic Example")).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByRole("button", { name: personalCopy.en.saveMessage })).toBeDisabled();
  });

  it("locally edits, adds a recipient and confirms a saved synthetic Personal Message before the actual legal form", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="personal-message" />);
    await press(personalCopy.en.editMessage);
    fireEvent.changeText(screen.getByTestId("personal-message-editor-input"), "  Exact synthetic message\nSecond line ");
    await press(personalCopy.en.saveEdits);
    expect(screen.queryByTestId("personal-message-editor-input")).toBeNull();
    expect(screen.getByTestId("personal-message-text").props.children).toBe("  Exact synthetic message\nSecond line ");
    await press(personalCopy.en.addContact);
    fireEvent.changeText(screen.getByTestId("personal-contact-firstName"), "Synthetic trusted");
    fireEvent.changeText(screen.getByTestId("personal-contact-phoneNumber"), "2025550142");
    await press(personalCopy.en.add);
    expect(screen.queryByTestId("personal-contact-firstName")).toBeNull();
    expect(screen.getByTestId("personal-recipient-synthetic-contact-1").props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole("button", { name: personalCopy.en.saveMessage })).toBeEnabled();
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    await press(personalCopy.en.saveMessage);
    expect(screen.getByTestId("personal-message-saved")).toBeTruthy();
    expect(screen.getByText(personalCopy.en.savedTitle)).toBeTruthy();
    expect(screen.queryByText(personalCopy.en.legalHandoffTitle)).toBeNull();
    await press(personalCopy.en.gotIt);
    expect(screen.queryByText(personalCopy.en.savedTitle)).toBeNull();
    expect(screen.getByTestId("basic-plan-legal-form")).toBeTruthy();
    expect(screen.getByText(legalCopy.en.title)).toBeTruthy();
    expect(screen.getByRole("button", { name: sourceCopy.en.continue })).toBeDisabled();
  });

  it("runs the Yes lawyer flow through exact prose editing, explicit save and Heads Up using only local state", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="legal-choice" />);
    expect(screen.getByTestId("basic-plan-legal-form")).toBeTruthy();
    expect(screen.queryByTestId("legal-lawyer-fields")).toBeNull();
    fireEvent.press(screen.getByRole("radio", { name: legalCopy.en.yes }));
    expect(screen.getByRole("button", { name: sourceCopy.en.continue })).toBeDisabled();
    fireEvent.changeText(screen.getByTestId("legal-firstName"), "Synthetic");
    fireEvent.changeText(screen.getByTestId("legal-lastName"), "Counsel");
    fireEvent.changeText(screen.getByTestId("legal-phoneNumber"), "+1 (202) 555-0149");
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("shared-legal-contact-form")).toBeTruthy();
    expect(screen.getByTestId("legal-shared-synthetic-friend").props.accessibilityState.checked).toBe(false);
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("legal-message-form")).toBeTruthy();
    expect(screen.getByTestId("legal-lawyer-recipient")).toHaveTextContent(/Synthetic Counsel/);
    expect(screen.getByTestId("legal-lawyer-recipient")).toHaveTextContent(/\+12025550149/);
    expect(screen.queryByText(legalCopy.en.savedTitle)).toBeNull();
    await press(personalCopy.en.editMessage);
    fireEvent.changeText(screen.getByTestId("legal-message-editor-input"), "  Exact legal draft\nSecond line 🧡 ");
    await press(personalCopy.en.saveEdits);
    expect(screen.queryByTestId("legal-message-editor-input")).toBeNull();
    expect(screen.getByTestId("legal-message-text").props.children).toBe("  Exact legal draft\nSecond line 🧡 ");
    await press(legalCopy.en.saveMessage);
    expect(screen.getByTestId("legal-message-saved")).toBeTruthy();
    expect(screen.getByText(legalCopy.en.savedTitle)).toBeTruthy();
    expect(screen.queryByTestId("basic-plan-heads-up")).toBeNull();
    await press(legalCopy.en.gotIt);
    expect(screen.queryByTestId("legal-message-saved")).toBeNull();
    expect(screen.getByTestId("basic-plan-heads-up")).toBeTruthy();
    expect(screen.getByTestId("basic-plan-finish")).toBeDisabled();
    fireEvent.press(screen.getByRole("checkbox", { name: completionCopy.en.permissionLabel }));
    await press(completionCopy.en.finish);
    expect(screen.getByTestId("basic-plan-complete")).toBeTruthy();
    await press(completionCopy.en.moreMessages);
    expect(screen.queryByTestId("basic-plan-complete")).toBeNull();
    expect(screen.getByTestId("preview-selected-tab").props.children).toBe(completionCopy.en.moreMessages);
  });

  it.each(["no", "unknown"] as const)("routes the %s branch through the local offer and decline without creating a lawyer message", async answer => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="legal-choice" />);
    fireEvent.press(screen.getByRole("radio", { name: legalCopy.en[answer] }));
    expect(screen.queryByTestId("legal-lawyer-fields")).toBeNull();
    await press(sourceCopy.en.continue);
    expect(screen.getByText(supportCopy.en.offerTitle)).toBeTruthy();
    expect(screen.queryByTestId("legal-message-form")).toBeNull();
    expect(screen.queryByTestId("legal-message-saved")).toBeNull();
    fireEvent.press(screen.getByRole("radio", { name: supportCopy.en.noThanks }));
    await press(supportCopy.en.continue);
    expect(screen.getByTestId("basic-plan-heads-up")).toBeTruthy();
  });

  it("includes the explicitly shared contact in message content while the lawyer remains the only recipient", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="share-contact" />);
    await act(async () => { fireEvent.press(screen.getByTestId("legal-shared-synthetic-friend")); });
    expect(screen.getByTestId("legal-shared-synthetic-friend").props.accessibilityState.checked).toBe(true);
    await press(sourceCopy.en.continue);
    expect(screen.getByTestId("legal-message-form")).toBeTruthy();
    expect(screen.getByTestId("legal-message-text")).toHaveTextContent(/Synthetic Friend/);
    expect(screen.getByTestId("legal-lawyer-recipient")).toHaveTextContent(/Synthetic Lawyer/);
    expect(screen.getByTestId("legal-lawyer-recipient")).not.toHaveTextContent(/Synthetic Friend/);
    expect(screen.queryByTestId("personal-recipient-synthetic-friend")).toBeNull();
    await press(legalCopy.en.saveMessage);
    expect(screen.getByTestId("legal-message-saved")).toBeTruthy();
  });

  it("opens a requested Legal Message directly with a synthetic reviewed lawyer and no real persistence", () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="legal-message" />);
    expect(screen.getByTestId("legal-message-form")).toBeTruthy();
    expect(screen.getByTestId("legal-lawyer-recipient")).toHaveTextContent(/Synthetic Lawyer/);
    expect(screen.getByRole("button", { name: legalCopy.en.saveMessage })).toBeEnabled();
    expect(screen.queryByTestId("legal-message-saved")).toBeNull();
  });

  it("previews the searchable in-app import list with explicit person and phone choices", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="personal-message" />);
    await press(personalCopy.en.addContact);
    await press(personalCopy.en.importFromPhone);
    expect(screen.getByTestId("personal-contact-person-options")).toBeTruthy();
    fireEvent.changeText(screen.getByTestId("personal-contact-search"), "Synthetic Friend");
    expect(screen.queryAllByTestId(/^personal-import-contact-/)).toHaveLength(1);
    await press("Synthetic Friend");
    expect(screen.getByTestId("personal-contact-phone-options")).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId("personal-import-phone-1")); });
    expect(screen.getByTestId("personal-contact-firstName").props.value).toBe("Synthetic");
    expect(screen.getByTestId("personal-contact-lastName").props.value).toBe("Friend");
    expect(screen.getByTestId("personal-contact-phoneNumber").props.value).toBe("2025550143");
    expect(screen.queryByTestId("personal-recipient-synthetic-contact-1")).toBeNull();
    await press(personalCopy.en.add);
    expect(screen.getByTestId("personal-recipient-synthetic-contact-1").props.accessibilityState.checked).toBe(true);
  });

  it("presents the real intake in the requested locale with separate ungranted permission", () => {
    render(<BasicPlanPreview initialLanguage="ar" initialStep="legal-intake" />);
    expect(screen.getByText(supportCopy.ar.intakeTitle)).toBeTruthy();
    expect(screen.getByTestId("support-countryOfBirth").props.value).toBe("");
    expect(screen.getByTestId("support-location-consent").props.value).toBe(false);
    expect(screen.getByRole("button", { name: supportCopy.ar.continue })).toBeDisabled();
    expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
  });

  it("runs the complete synthetic acceptance, permission, saved Next Steps and acknowledgement", async () => {
    render(<BasicPlanPreview initialLanguage="en" initialStep="legal-offer" />);
    fireEvent.press(screen.getByRole("radio", { name: supportCopy.en.yes }));
    await press(supportCopy.en.continue);
    for (const [key, value] of [["countryOfBirth", "Guatemala"], ["dateOfBirth", "04/03/1990"], ["emergencyContactName", "Synthetic Contact"], ["emergencyContactPhone", "2025550112"], ["email", "contact@example.test"]]) {
      fireEvent.changeText(screen.getByTestId(`support-${key}`), value);
    }
    expect(screen.getByTestId("support-dateOfBirth").props.value).toBe("04/03/1990");
    fireEvent(screen.getByTestId("support-location-consent"), "valueChange", true);
    expect(screen.getByRole("button", { name: supportCopy.en.continue })).toBeDisabled();
    await press(supportCopy.en.allowLocation);
    expect(screen.getByText(supportCopy.en.locationGranted)).toBeTruthy();
    await press(supportCopy.en.continue);
    expect(screen.getByTestId("legal-support-next-steps")).toBeTruthy();
    expect(screen.queryByTestId("basic-plan-heads-up")).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId("legal-support-acknowledge")));
    expect(screen.queryByTestId("legal-support-next-steps")).toBeNull();
    expect(screen.getByTestId("basic-plan-heads-up")).toBeTruthy();
    fireEvent.press(screen.getByRole("checkbox", { name: completionCopy.en.permissionLabel }));
    await press(completionCopy.en.finish);
    expect(screen.getByTestId("basic-plan-complete")).toBeTruthy();
  });
});
