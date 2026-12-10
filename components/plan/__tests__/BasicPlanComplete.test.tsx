import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Modal, StyleSheet } from "react-native";
import type { AppLanguage } from "../../../app/utils/app-settings";
import { BasicPlanComplete } from "../BasicPlanComplete";
import type { BasicPlanCompleteProps } from "../BasicPlanComplete";
import copy from "../../../app/translations/basic-plan-completion.json";

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/utils/app-settings", () => ({}));
const defaults = (): BasicPlanCompleteProps => ({ visible: true, language: "en", onClose: jest.fn(), onPractice: jest.fn(), onMoreMessages: jest.fn() });

describe("durable Basic Plan completion presentation", () => {
  it("shows no completion until the parent explicitly supplies durable visibility", () => {
    const props = defaults(); render(<BasicPlanComplete {...props} visible={false} />);
    expect(screen.queryByText(copy.en.completeTitle)).toBeNull();
    expect(props.onPractice).not.toHaveBeenCalled(); expect(props.onMoreMessages).not.toHaveBeenCalled(); expect(props.onClose).not.toHaveBeenCalled();
  });

  it("offers explicit practice and working message navigation without mount actions", () => {
    const props = defaults(); render(<BasicPlanComplete {...props} />);
    expect(screen.getByText(copy.en.completeBody)).toBeTruthy(); expect(props.onPractice).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("basic-plan-practice")); expect(props.onPractice).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId("basic-plan-more-messages")); expect(props.onMoreMessages).toHaveBeenCalledTimes(1);
    fireEvent(screen.UNSAFE_getByType(Modal), "requestClose"); expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("blocks modal dismissal and navigation during durable acknowledgement", () => {
    const props = defaults(); render(<BasicPlanComplete {...props} disabled />);
    fireEvent.press(screen.getByTestId("basic-plan-practice")); fireEvent.press(screen.getByTestId("basic-plan-more-messages"));
    fireEvent.press(screen.getByRole("button", { name: copy.en.close })); fireEvent(screen.UNSAFE_getByType(Modal), "requestClose");
    expect(props.onPractice).not.toHaveBeenCalled(); expect(props.onMoreMessages).not.toHaveBeenCalled(); expect(props.onClose).not.toHaveBeenCalled();
  });

  it("retains completed confirmation with a recoverable acknowledgement error", () => {
    render(<BasicPlanComplete {...defaults()} error={copy.en.acknowledgeError} />);
    expect(screen.getByText(copy.en.completeTitle)).toBeTruthy(); expect(screen.getByRole("alert").props.children).toBe(copy.en.acknowledgeError);
    expect(screen.getByTestId("basic-plan-practice").props.accessibilityState.disabled).toBe(false);
  });

  it("exposes explicit conflict reload inside the modal and blocks duplicate recovery while busy", () => {
    const props = { ...defaults(), error: copy.en.acknowledgeError, onReload: jest.fn() };
    const view = render(<BasicPlanComplete {...props} />);
    fireEvent.press(screen.getByTestId("basic-plan-complete-reload")); expect(props.onReload).toHaveBeenCalledTimes(1);
    view.rerender(<BasicPlanComplete {...props} disabled />); fireEvent.press(screen.getByTestId("basic-plan-complete-reload"));
    expect(props.onReload).toHaveBeenCalledTimes(1);
    view.rerender(<BasicPlanComplete {...props} error={undefined} />); expect(screen.queryByTestId("basic-plan-complete-reload")).toBeNull();
  });

  it.each(Object.keys(copy) as AppLanguage[])("renders a centered, scrollable native modal in %s", language => {
    render(<BasicPlanComplete {...defaults()} language={language} />);
    expect(screen.getByText(copy[language].completeTitle)).toBeTruthy(); expect(screen.getByRole("button", { name: copy[language].practice })).toBeTruthy();
    expect(screen.getByRole("button", { name: copy[language].moreMessages })).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-complete").props.style)).toMatchObject({ direction: ["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr", width: "100%", maxWidth: 400 });
    expect(screen.getByTestId("basic-plan-complete").props.accessibilityViewIsModal).toBe(true);
  });
});
