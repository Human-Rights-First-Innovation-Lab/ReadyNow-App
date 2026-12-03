import React from "react";
import { render } from "@testing-library/react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { AccountPreview } from "../../components/account/AccountPreview";
import AccountPreviewRoute from "../account-preview";

jest.mock("expo-router", () => ({ Redirect: jest.fn(() => null), useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("../../components/account/AccountPreview", () => ({ AccountPreview: jest.fn(() => null) }));

const developmentGlobal = globalThis as typeof globalThis & { __DEV__: boolean };
const originalDevelopmentMode = developmentGlobal.__DEV__;

describe("Account preview route", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    developmentGlobal.__DEV__ = true;
    jest.mocked(useLocalSearchParams).mockReturnValue({});
  });
  afterEach(() => { developmentGlobal.__DEV__ = originalDevelopmentMode; });

  it("redirects release builds without mounting synthetic views or reading preview parameters", () => {
    developmentGlobal.__DEV__ = false;
    render(<AccountPreviewRoute />);
    expect(jest.mocked(Redirect).mock.calls[0]?.[0]).toEqual({ href: "/" });
    expect(AccountPreview).not.toHaveBeenCalled();
    expect(useLocalSearchParams).not.toHaveBeenCalled();
  });

  it("mounts the allowlisted development page and language in presentation mode", () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ page: "code", language: "ar", presentation: "1" });
    render(<AccountPreviewRoute />);
    expect(jest.mocked(AccountPreview).mock.calls[0]?.[0]).toEqual({ initialPage: "code", initialLanguage: "ar", presentation: true });
    expect(Redirect).not.toHaveBeenCalled();
  });

  it.each([
    [{}, { initialPage: "welcome", initialLanguage: "en", presentation: false }],
    [{ page: "/main", language: "unknown", presentation: "true" }, { initialPage: "welcome", initialLanguage: "en", presentation: false }],
    [{ page: ["create", "code"], language: ["ar", "en"], presentation: ["1"] }, { initialPage: "welcome", initialLanguage: "en", presentation: false }],
  ])("falls back safely for missing, invalid, or repeated query parameters: %j", (params, expected) => {
    jest.mocked(useLocalSearchParams).mockReturnValue(params);
    render(<AccountPreviewRoute />);
    expect(jest.mocked(AccountPreview).mock.calls[0]?.[0]).toEqual(expected);
  });
});
