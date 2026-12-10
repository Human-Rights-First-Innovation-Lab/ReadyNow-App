import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import { KeyboardAvoidingView, StyleSheet, Text, TextInput, useWindowDimensions } from "react-native";
import { useFonts } from "expo-font";
import { BasicPlanShell } from "../BasicPlanShell";
import copy from "../../../app/translations/basic-plan.json";
import { getTranslation } from "../../../app/translations";
import type { AppLanguage } from "../../../app/utils/app-settings";
import { ProgressHeader } from "../../ui";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-font", () => ({ useFonts: jest.fn(() => [true, null]), isLoaded: jest.fn(() => true), loadAsync: jest.fn(async () => undefined) }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true, default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

describe("Basic Plan scaffold", () => {
  const dimensions = jest.mocked(useWindowDimensions);
  beforeEach(() => {
    jest.mocked(useFonts).mockReturnValue([true, null]);
    dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  });

  it("loads all four bundled typefaces before mounting controls or children", () => {
    jest.mocked(useFonts).mockReturnValue([false, null]);
    const child = jest.fn(() => <Text>Private child</Text>);
    const Child = child;
    const onNavigate = jest.fn();
    render(<BasicPlanShell language="ar" step="owner" onNavigate={onNavigate} footer={<Text>Action</Text>}><Child /></BasicPlanShell>);
    expect(jest.mocked(useFonts).mock.calls.at(-1)?.[0]).toEqual({
      ReadyRobotoRegular: expect.anything(), ReadyRobotoMedium: expect.anything(),
      ReadyRobotoBold: expect.anything(), ReadyInterBold: expect.anything(),
    });
    expect(screen.getByTestId("basic-plan-loading").props.accessibilityState).toEqual({ busy: true });
    expect(screen.getByText(copy.ar.loading)).toBeTruthy();
    expect(screen.queryByTestId("basic-plan-navigation")).toBeNull();
    expect(screen.queryByText("Action")).toBeNull();
    expect(child).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("shows usable fallback content when bundled fonts fail to load", () => {
    jest.mocked(useFonts).mockReturnValue([false, new Error("Font unavailable")]);
    render(<BasicPlanShell language="en" step="owner" onNavigate={() => {}}><Text>Content</Text></BasicPlanShell>);
    expect(screen.getByText("Content")).toBeTruthy();
    expect(screen.getByTestId("basic-plan-navigation")).toBeTruthy();
    expect(screen.queryByTestId("basic-plan-loading")).toBeNull();
  });
  it.each(Object.keys(copy) as AppLanguage[])("uses complete %s copy and matching direction", (language) => {
    render(<BasicPlanShell language={language} step="owner" onNavigate={() => {}}><Text>Child</Text></BasicPlanShell>);
    expect(screen.getByText(copy[language].title)).toBeTruthy();
    const style = StyleSheet.flatten(screen.getByTestId("basic-plan-shell").props.style);
    expect(style.direction).toBe(["ar", "dr", "ps"].includes(language) ? "rtl" : "ltr");
    expect(Object.keys(copy[language]).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.values(copy[language]).every((value) => value.trim().length > 0)).toBe(true);
  });

  it("dispatches all real destinations through its caller, preserving Plan selection", () => {
    const onNavigate = jest.fn();
    const onBack = jest.fn();
    render(<BasicPlanShell language="en" step="doctor" onNavigate={onNavigate} onBack={onBack}><Text>Content</Text></BasicPlanShell>);
    for (const tab of ["alert", "plan", "faq", "settings"]) fireEvent.press(screen.getByTestId(`basic-plan-nav-${tab}`));
    expect(onNavigate.mock.calls).toEqual([["alert"], ["plan"], ["faq"], ["settings"]]);
    expect(screen.getByTestId("basic-plan-nav-plan").props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(screen.getByLabelText(copy.en.back));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("keeps scrollable content, keyboard-safe actions and navigation separate with 32-point gutters", () => {
    render(<BasicPlanShell language="en" step="owner" onNavigate={() => {}} footer={<Text>Action</Text>}><Text>Content</Text></BasicPlanShell>);
    const scroll = screen.getByTestId("basic-plan-content");
    expect(scroll.findAll((element) => element.props.children === "Action")).toHaveLength(0);
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingHorizontal).toBe(32);
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-action-scroll").props.contentContainerStyle).paddingHorizontal).toBe(32);
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-actions").props.style).maxHeight).toBe("45%");
    const keyboard = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(keyboard.findAll((element) => element.props.testID === "basic-plan-actions").length).toBeGreaterThan(0);
    expect(keyboard.findAll((element) => element.props.testID === "basic-plan-navigation")).toHaveLength(0);
    expect(screen.getByLabelText(getTranslation("main", "en", "navPlan"))).toBeTruthy();
  });

  it.each([1.5, 2, 3.12])("keeps content, actions, Back and all navigation in one keyboard-aware scroll at OS font scale %s", fontScale => {
    dimensions.mockReturnValue({ width: 390, height: 568, scale: 3, fontScale });
    const onNavigate = jest.fn(); const onBack = jest.fn(); const onFinish = jest.fn();
    render(<BasicPlanShell language="ar" step="heads-up" onNavigate={onNavigate} onBack={onBack}
      footer={<ReactNative.Pressable accessibilityRole="button" onPress={onFinish}><Text>Finish test</Text></ReactNative.Pressable>}>
      <Text>Heads Up form</Text>
    </BasicPlanShell>);
    const scroll = screen.getByTestId("basic-plan-content");
    for (const id of ["basic-plan-actions", "basic-plan-navigation", "basic-plan-nav-alert", "basic-plan-nav-plan", "basic-plan-nav-faq", "basic-plan-nav-settings"]) {
      expect(scroll.findAll(element => element.props.testID === id).length).toBeGreaterThan(0);
    }
    expect(scroll.findAll(element => element.props.children === "Heads Up form").length).toBeGreaterThan(0);
    expect(scroll.findAll(element => element.props.accessibilityLabel === copy.ar.back).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("basic-plan-action-scroll")).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId("basic-plan-actions").props.style).maxHeight).toBeUndefined();
    expect(screen.UNSAFE_getByType(ProgressHeader).props.labelLayout).toBe("stacked");
    const keyboard = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(keyboard.findAll(element => element.props.testID === "basic-plan-navigation").length).toBeGreaterThan(0);
    fireEvent.press(screen.getByText("Finish test"));
    fireEvent.press(screen.getByLabelText(copy.ar.back));
    for (const tab of ["alert", "plan", "faq", "settings"]) fireEvent.press(screen.getByTestId(`basic-plan-nav-${tab}`));
    expect(onFinish).toHaveBeenCalledTimes(1); expect(onBack).toHaveBeenCalledTimes(1);
    expect(onNavigate.mock.calls).toEqual([["alert"], ["plan"], ["faq"], ["settings"]]);
    expect(screen.getByTestId("basic-plan-nav-plan").props.accessibilityState).toEqual({ selected: true });
  });

  it("does not remount a focused form when normal text and Android keyboard resize reduce the viewport height", () => {
    const form = <BasicPlanShell language="en" step="owner" onNavigate={() => {}} footer={<Text>Action</Text>}>
      <TextInput testID="retained-input" value="Exact typed value" />
    </BasicPlanShell>;
    const rendered = render(form);
    const input = screen.getByTestId("retained-input");
    fireEvent(input, "focus");
    dimensions.mockReturnValue({ width: 390, height: 360, scale: 3, fontScale: 1 });
    rendered.rerender(form);
    expect(screen.getByTestId("retained-input")).toBe(input);
    expect(screen.getByTestId("retained-input").props.value).toBe("Exact typed value");
    expect(screen.getByTestId("basic-plan-action-scroll")).toBeTruthy();
    expect(screen.UNSAFE_getByType(ProgressHeader).props.labelLayout).toBe("row");
  });
});
