import React, { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { PhoneEntry } from "../PhoneEntry";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("@expo/vector-icons/Ionicons", () => () => null);
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../../../app/components/EnhancedTextInput", () => ({ EnhancedTextInput: jest.requireActual("react-native").TextInput }));
jest.mock("../../../app/utils/app-settings", () => ({}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

function PhoneHarness({ initial = "" }: { initial?: string }) {
  const [phone, setPhone] = useState(initial);
  return <PhoneEntry language="en" phoneNumber={phone} onPhoneChange={text => setPhone(text.replace(/\D/g, "").slice(0, 10))}
    onContinue={() => {}} onBack={() => {}} />;
}

function select(start: number, end = start) {
  fireEvent(screen.getByLabelText("Phone number"), "selectionChange", { nativeEvent: { selection: { start, end } } });
}

describe("Masked phone editing", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("keeps sequentially typed digits in order when the mask adds its prefix and separators", () => {
    render(<PhoneHarness />);
    let nativeText = "";
    let caret = 0;
    for (const digit of "4155550101") {
      select(caret);
      fireEvent.changeText(screen.getByLabelText("Phone number"), nativeText.slice(0, caret) + digit + nativeText.slice(caret));
      const input = screen.getByLabelText("Phone number");
      nativeText = input.props.value;
      caret = input.props.selection.start;
      expect(caret).toBe(nativeText.length);
      // Native applies the corrected selection before we release control.
      select(caret);
      act(() => { jest.advanceTimersByTime(20); });
      expect(screen.getByLabelText("Phone number").props.selection).toBeUndefined();
    }
    expect(nativeText).toBe("(415) 555-0101");
    expect(screen.getByTestId("phone-submit")).toBeEnabled();
  });

  it("preserves a middle selection when replacing repeated digits, rather than moving to the end", () => {
    render(<PhoneHarness initial="4155550101" />);
    select(7, 9);
    fireEvent.changeText(screen.getByLabelText("Phone number"), "(415) 500-0101");
    expect(screen.getByLabelText("Phone number").props.value).toBe("(415) 500-0101");
    expect(screen.getByLabelText("Phone number").props.selection).toEqual({ start: 9, end: 9 });
  });

  it("places the caret beside a middle deletion and lets backspace cross a restored separator", () => {
    render(<PhoneHarness initial="4155550101" />);
    select(10);
    fireEvent.changeText(screen.getByLabelText("Phone number"), "(415) 5550101");
    expect(screen.getByLabelText("Phone number").props.value).toBe("(415) 555-0101");
    expect(screen.getByLabelText("Phone number").props.selection).toEqual({ start: 9, end: 9 });
    select(9);
    fireEvent.changeText(screen.getByLabelText("Phone number"), "(415) 55-0101");
    expect(screen.getByLabelText("Phone number").props.value).toBe("(415) 550-101");
    expect(screen.getByLabelText("Phone number").props.selection).toEqual({ start: 8, end: 8 });
  });

  it("handles full-number paste and clear without retaining a stale caret", () => {
    render(<PhoneHarness />);
    fireEvent.changeText(screen.getByLabelText("Phone number"), "415-555-0101");
    expect(screen.getByLabelText("Phone number").props.value).toBe("(415) 555-0101");
    select(0, 14);
    fireEvent.changeText(screen.getByLabelText("Phone number"), "");
    expect(screen.getByLabelText("Phone number").props.value).toBe("");
    expect(screen.getByLabelText("Phone number").props.selection).toEqual({ start: 0, end: 0 });
  });
});
