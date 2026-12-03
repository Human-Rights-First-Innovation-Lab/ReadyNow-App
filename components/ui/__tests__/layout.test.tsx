import React from "react";
import { render, screen } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";

import { ActionButton, ChoiceGroup, Field, MenuCard, ProgressHeader, RecipientRow, Screen, StatusBadge } from "..";

jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("react-native-safe-area-context/jest/mock").default
);

// NativeWind 2 gap utilities clone these margins onto direct children. Custom
// controls must apply them to their outer native view to counter the parent's
// negative margins, otherwise the whole control escapes the screen gutter.
const parentLayout = { marginLeft: 24, marginTop: 24 };

describe("Native design controls inside NativeWind parent layouts", () => {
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

  it("allows an outer layout style without discarding screen direction", () => {
    render(<Screen isRTL style={parentLayout} testID="screen"><View /></Screen>);
    expect(StyleSheet.flatten(screen.getByTestId("screen").props.style)).toMatchObject({ ...parentLayout, direction: "rtl" });
  });
});
