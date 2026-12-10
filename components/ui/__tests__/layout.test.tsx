import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";

import { ActionButton, ChoiceGroup, Field, MenuCard, ProgressHeader, RecipientRow, Screen, StatusBadge } from "..";

jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("react-native-safe-area-context/jest/mock").default
);
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

// NativeWind 2 gap utilities clone these margins onto direct children. Custom
// controls must apply them to their outer native view to counter the parent's
// negative margins, otherwise the whole control escapes the screen gutter.
const parentLayout = { marginLeft: 24, marginTop: 24 };

describe("Native design controls inside NativeWind parent layouts", () => {
  it("retains checked and disabled native states when web aria states are supplied", () => {
    render(<View>
      <RecipientRow name="Shared friend" selected disabled onPress={() => {}} selectionLabel="Share" testID="shared" />
      <ChoiceGroup label="Lawyer" options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} value="yes" disabled onChange={() => {}} />
    </View>);
    const selected = screen.getByTestId("shared");
    expect(selected.props.accessibilityState).toEqual({ checked: true, disabled: true });
    // React Native consumes the aria props into its native state. Actual web
    // attribute behavior is verified separately in the browser acceptance run.
    for (const [label, checked] of [["Yes", true], ["No", false]] as const) {
      const radio = screen.getByRole("radio", { name: label });
      expect(radio.props.accessibilityState).toEqual({ checked, disabled: true });
    }
  });
  it("preserves injected layout styles on each inline control's outer native view", () => {
    render(
      <View>
        <ActionButton label="Action" onPress={() => {}} testID="action" style={parentLayout} />
        <ProgressHeader title="Plan" steps={["Profile"]} currentStep={0} backLabel="Back" testID="progress" style={parentLayout} />
        <ChoiceGroup label="Answer" options={[{ value: "yes", label: "Yes" }]} value={null} onChange={() => {}} testID="choice" style={parentLayout} />
        <StatusBadge label="Saved" testID="badge" style={parentLayout} />
        <MenuCard title="Profile" onPress={() => {}} testID="menu" style={parentLayout} />
        <RecipientRow name="Example" selected={false} onPress={() => {}} selectionLabel="Select" testID="recipient" style={parentLayout} />
      </View>
    );

    for (const id of ["action", "progress", "choice", "badge", "menu", "recipient"]) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style)).toMatchObject(parentLayout);
    }
  });

  it("keeps field layout margins outside its text input", () => {
    render(<Field label="Name" style={parentLayout} inputStyle={{ fontSize: 20 }} testID="input" />);

    expect(StyleSheet.flatten(screen.UNSAFE_getAllByType(View)[0].props.style)).toMatchObject(parentLayout);
    const inputStyle = StyleSheet.flatten(screen.getByTestId("input").props.style);
    expect(inputStyle).toMatchObject({ fontSize: 20 });
    expect(inputStyle?.marginLeft).toBeUndefined();
    expect(inputStyle?.marginTop).toBeUndefined();
  });

  it("reserves wrapped label height without moving a focused input or changing its value", () => {
    const onChangeText = jest.fn();
    render(<Field label="A translated label that wraps" value="Exact entered text" onChangeText={onChangeText} testID="input" />);
    const border = () => screen.UNSAFE_getAllByType(View).find(view => StyleSheet.flatten(view.props.style)?.borderWidth !== undefined);
    const inset = () => {
      const style = StyleSheet.flatten(border()?.props.style);
      return { top: style.borderWidth + style.paddingTop, bottom: style.paddingBottom };
    };
    const normal = inset();
    fireEvent(screen.getByText("A translated label that wraps", { includeHiddenElements: true }), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 64 } } });
    const wrapped = inset();
    expect(wrapped.top).toBeGreaterThan(normal.top);
    expect(wrapped.bottom).toBe(normal.bottom);
    fireEvent(screen.getByTestId("input"), "focus", {});
    expect(inset().top).toBe(wrapped.top);
    expect(screen.getByTestId("input").props.value).toBe("Exact entered text");
    expect(screen.getByTestId("input").props.selection).toBeUndefined();
    fireEvent.changeText(screen.getByTestId("input"), "Exact middle edit");
    expect(onChangeText).toHaveBeenCalledWith("Exact middle edit");
    fireEvent(screen.getByText("A translated label that wraps", { includeHiddenElements: true }), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 180, height: 16 } } });
    expect(inset().top).toBe(normal.top);
  });

  it("allows an outer layout style without discarding screen direction", () => {
    render(<Screen isRTL style={parentLayout} testID="screen"><View /></Screen>);
    expect(StyleSheet.flatten(screen.getByTestId("screen").props.style)).toMatchObject({ ...parentLayout, direction: "rtl" });
  });

  it.each([false, true])("keeps large-text progress labels full-width and selected semantics intact; RTL=%s", isRTL => {
    const onBack = jest.fn();
    const labels = ["Long translated My Info", "Long translated Medical", "Long translated Message", "Long translated Legal"];
    render(<ProgressHeader title="Basic Plan" steps={labels} currentStep={2} currentStepProgress={0.5}
      backLabel="Return" onBack={onBack} isRTL={isRTL} labelLayout="stacked" />);
    for (const [index, label] of labels.entries()) {
      const text = screen.getByText(label);
      expect(StyleSheet.flatten(text.props.style)).toMatchObject({ width: "100%", textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" });
      expect(StyleSheet.flatten(text.props.style).flex).toBeUndefined();
      expect(text.props.accessibilityState).toEqual({ selected: index === 2 });
    }
    expect(screen.getByRole("progressbar").props.accessibilityValue).toEqual({ min: 0, max: 100, now: 63 });
    fireEvent.press(screen.getByRole("button", { name: "Return" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("header", { name: "Basic Plan" })).toBeTruthy();
  });
});
