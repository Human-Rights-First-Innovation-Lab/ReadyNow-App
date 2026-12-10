import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { KeyboardAvoidingView, Modal, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Sheet } from "../Sheet";
import { SensitiveContentPrivacyContext } from "../SensitiveContentPrivacy";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

const onClose = jest.fn();
function RetainedEditor() {
  const [text, setText] = useState("Private contact detail");
  return <TextInput testID="private-input" accessibilityLabel="Contact detail" value={text} onChangeText={setText} />;
}
const sheet = (covered = false, placement: "bottom" | "center" = "bottom", visible = true) =>
  <SensitiveContentPrivacyContext.Provider value={{ covered, label: "Loading" }}>
    <Sheet visible={visible} title="Private modal title" closeLabel="Close" onClose={onClose} testID="protected-sheet" placement={placement}>
      <RetainedEditor />
    </Sheet>
  </SensitiveContentPrivacyContext.Provider>;

beforeEach(() => jest.clearAllMocks());

describe("native modal sheet privacy", () => {
  it("keeps ordinary sheets visible by default outside a protected questionnaire", () => {
    render(<Sheet visible title="Title" closeLabel="Close" onClose={onClose}><Text>Visible content</Text></Sheet>);
    expect(screen.getByText("Visible content")).toBeTruthy();
    expect(screen.queryByTestId("sheet-privacy-cover")).toBeNull();
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
  });

  it("conceals content inside the native Modal without dismissing it or losing local edits", () => {
    const view = render(sheet());
    fireEvent.changeText(screen.getByTestId("private-input"), "Unsaved native edit");
    view.rerender(sheet(true));
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
    const host = screen.getByTestId("protected-sheet-content-host", { includeHiddenElements: true });
    expect(StyleSheet.flatten(host.props.style)).toMatchObject({ opacity: 0 });
    expect(host.props.pointerEvents).toBe("none");
    expect(host.props.accessibilityElementsHidden).toBe(true);
    expect(host.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(screen.UNSAFE_getByType(SafeAreaView).props.accessibilityViewIsModal).toBe(false);
    expect(screen.queryByTestId("private-input")).toBeNull();
    expect(screen.queryByText("Private modal title")).toBeNull();
    expect(screen.getByTestId("protected-sheet-privacy-cover")).toBeTruthy();
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.getByTestId("private-input", { includeHiddenElements: true }).props.value).toBe("Unsaved native edit");
    view.rerender(sheet(false));
    expect(screen.UNSAFE_getByType(SafeAreaView).props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByTestId("private-input").props.value).toBe("Unsaved native edit");
    expect(screen.queryByTestId("protected-sheet-privacy-cover")).toBeNull();
    expect(screen.getByText("Private modal title")).toBeTruthy();
  });

  it("releases the accessibility boundary before iOS finishes dismissing the native modal", () => {
    const view = render(sheet());
    expect(screen.UNSAFE_getByType(SafeAreaView).props.accessibilityViewIsModal).toBe(true);
    view.rerender(sheet(false, "bottom", false));
    // RN retains this subtree until its native onDismiss callback on iOS.
    const modal = screen.UNSAFE_getByType(Modal);
    expect(modal.props.visible).toBe(false);
    expect(modal.props.children.props.children[0].props.accessibilityElementsHidden).toBe(true);
    expect(modal.props.children.props.children[0].props.importantForAccessibility).toBe("no-hide-descendants");
    expect(modal.props.children.props.children[0].props.pointerEvents).toBe("none");
    expect(modal.props.children.props.children[0].props.children[1].props.accessibilityViewIsModal).toBe(false);
  });

  it("blocks native back/accessibility escape while the protected host is concealed", () => {
    const view = render(sheet(true));
    fireEvent(screen.UNSAFE_getByType(Modal), "requestClose");
    fireEvent(screen.UNSAFE_getByType(Modal), "accessibilityEscape");
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(sheet());
    fireEvent(screen.UNSAFE_getByType(Modal), "requestClose");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports a bounded centered confirmation without changing the default bottom sheet", () => {
    render(sheet(false, "center"));
    expect(StyleSheet.flatten(screen.UNSAFE_getByType(KeyboardAvoidingView).props.style)).toMatchObject({ justifyContent: "center", alignItems: "center", paddingHorizontal: 24 });
    expect(StyleSheet.flatten(screen.getByTestId("protected-sheet").props.style)).toMatchObject({ width: "100%", maxWidth: 400 });
  });
});
