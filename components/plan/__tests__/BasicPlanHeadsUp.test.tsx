import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import type { AppLanguage } from "../../../app/utils/app-settings";
import { BasicPlanHeadsUp } from "../BasicPlanHeadsUp";
import type { BasicPlanHeadsUpProps } from "../BasicPlanHeadsUp";
import copy from "../../../app/translations/basic-plan-completion.json";
import approved from "../../../app/translations/confirmation.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/utils/app-settings", () => ({}));
const contact = { contactId: "contact-1", name: "Alex Example", phoneNumber: "+14155550121", relationship: "Friend" };
const defaults = (): BasicPlanHeadsUpProps => ({ language: "en", recipients: [contact], permission: false, copyInvitation: jest.fn().mockResolvedValue(true), onPermissionChange: jest.fn() });

describe("Basic Plan Heads Up presentation", () => {
  it("presents the complete approved invitation and manual selectable content without any mount side effect", () => {
    const props = defaults(); render(<BasicPlanHeadsUp {...props} />);
    expect(screen.getByTestId("heads-up-invitation").props.children).toBe(approved.en.predefinedMessage);
    expect(screen.getByTestId("heads-up-invitation").props.selectable).toBe(true);
    expect(screen.getByText(approved.en.msgDataRates)).toBeTruthy();
    expect(props.copyInvitation).not.toHaveBeenCalled(); expect(props.onPermissionChange).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox").props.accessibilityState.checked).toBe(false);
  });

  it("awaits verified clipboard success, rejects duplicate copy and leaves permission unchanged", async () => {
    const props = defaults(); let finish!: (value: boolean) => void;
    props.copyInvitation = jest.fn().mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve; }));
    render(<BasicPlanHeadsUp {...props} />);
    fireEvent.press(screen.getByTestId("heads-up-copy")); fireEvent.press(screen.getByTestId("heads-up-copy"));
    expect(props.copyInvitation).toHaveBeenCalledTimes(1); expect(props.copyInvitation).toHaveBeenCalledWith(approved.en.predefinedMessage);
    expect(screen.queryByText(approved.en.copied)).toBeNull();
    await act(async () => { finish(true); });
    expect(screen.getByText(approved.en.copied)).toBeTruthy();
    expect(screen.getByTestId("heads-up-copied").props.accessibilityLiveRegion).toBe("polite");
    expect(props.onPermissionChange).not.toHaveBeenCalled();
  });

  it.each([false, undefined, new Error("sensitive platform failure")])("offers manual fallback when copy is unverified or throws (%s)", async outcome => {
    const props = defaults(); props.copyInvitation = outcome instanceof Error ? jest.fn().mockRejectedValue(outcome) : jest.fn().mockResolvedValue(outcome);
    render(<BasicPlanHeadsUp {...props} />); fireEvent.press(screen.getByTestId("heads-up-copy"));
    await waitFor(() => expect(screen.getByText(copy.en.copyFailed)).toBeTruthy());
    expect(screen.queryByText(approved.en.copied)).toBeNull(); expect(screen.queryByText("sensitive platform failure")).toBeNull();
    expect(screen.getByTestId("heads-up-invitation").props.selectable).toBe(true);
    // Copy failure does not prevent the independent permission control.
    fireEvent.press(screen.getByRole("checkbox")); expect(props.onPermissionChange).toHaveBeenCalledWith(true);
  });

  it("allows retry after failed copy without persisting a false success", async () => {
    const props = defaults(); props.copyInvitation = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<BasicPlanHeadsUp {...props} />); fireEvent.press(screen.getByTestId("heads-up-copy"));
    await waitFor(() => expect(screen.getByText(copy.en.copyFailed)).toBeTruthy());
    fireEvent.press(screen.getByTestId("heads-up-copy"));
    await waitFor(() => expect(screen.getByText(approved.en.copied)).toBeTruthy());
    expect(screen.queryByTestId("heads-up-copy-error")).toBeNull();
  });

  it("does not apply a previous-language clipboard result to a new invitation", async () => {
    const props = defaults(); let finish!: (value: boolean) => void;
    props.copyInvitation = jest.fn().mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const view = render(<BasicPlanHeadsUp {...props} />); fireEvent.press(screen.getByTestId("heads-up-copy"));
    view.rerender(<BasicPlanHeadsUp {...props} language="ar" />);
    await act(async () => { finish(true); });
    expect(screen.queryByTestId("heads-up-copied")).toBeNull();
    expect(screen.getByTestId("heads-up-invitation").props.children).toBe(approved.ar.predefinedMessage);
  });

  it("permits permission without copying and shows the exact reviewed recipient list", () => {
    const props = defaults(); props.recipients = [contact, { ...contact, contactId: "lawyer", name: "Lawyer Example", phoneNumber: "+14155550122" }];
    const view = render(<BasicPlanHeadsUp {...props} />);
    expect(screen.getByText("Alex Example")).toBeTruthy(); expect(screen.getByText("Lawyer Example")).toBeTruthy();
    fireEvent.press(screen.getByRole("checkbox")); expect(props.onPermissionChange).toHaveBeenCalledWith(true);
    expect(props.copyInvitation).not.toHaveBeenCalled();
    view.rerender(<BasicPlanHeadsUp {...props} permission />); fireEvent.press(screen.getByRole("checkbox"));
    expect(props.onPermissionChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("checkbox").props.accessibilityState.checked).toBe(true);
  });

  it("blocks disabled actions, and prevents permission with an empty reviewed set", () => {
    const props = defaults(); const view = render(<BasicPlanHeadsUp {...props} disabled />);
    fireEvent.press(screen.getByTestId("heads-up-copy")); fireEvent.press(screen.getByRole("checkbox"));
    expect(props.copyInvitation).not.toHaveBeenCalled(); expect(props.onPermissionChange).not.toHaveBeenCalled();
    view.rerender(<BasicPlanHeadsUp {...props} recipients={[]} permissionError />);
    expect(screen.getByText(copy.en.noRecipients)).toBeTruthy(); expect(screen.getByText(copy.en.permissionRequired)).toBeTruthy();
    fireEvent.press(screen.getByRole("checkbox")); expect(props.onPermissionChange).not.toHaveBeenCalled();
  });

  it("ignores a successful clipboard result after unmount", async () => {
    const props = defaults(); let finish!: (value: boolean) => void;
    props.copyInvitation = jest.fn().mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const view = render(<BasicPlanHeadsUp {...props} />); fireEvent.press(screen.getByTestId("heads-up-copy")); view.unmount();
    await act(async () => { finish(true); }); expect(props.onPermissionChange).not.toHaveBeenCalled();
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders localized invitation, permission and numeric direction for %s", language => {
    render(<BasicPlanHeadsUp {...defaults()} language={language} />);
    expect(screen.getByText(copy[language].title)).toBeTruthy();
    expect(screen.getByTestId("heads-up-invitation").props.children).toBe(approved[language].predefinedMessage);
    expect(screen.getByRole("checkbox", { name: copy[language].permissionLabel })).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-heads-up").props.style).direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(StyleSheet.flatten(screen.getByText(contact.phoneNumber).props.style)).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every(value => value.trim().length > 0)).toBe(true);
  });
});
