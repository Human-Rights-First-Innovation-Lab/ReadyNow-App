import React from "react";
import { render } from "@testing-library/react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { BasicPlanPreview } from "../../components/plan/BasicPlanPreview";
import BasicPlanPreviewRoute from "../basic-plan-preview";

jest.mock("expo-router", () => ({ Redirect: jest.fn(() => null), useLocalSearchParams: jest.fn(() => ({})), Stack: { Screen: jest.fn(() => null) } }));
jest.mock("../../components/plan/BasicPlanPreview", () => ({ BasicPlanPreview: jest.fn(() => null) }));
const developmentGlobal = globalThis as typeof globalThis & { __DEV__: boolean };
const originalMode = developmentGlobal.__DEV__;

describe("Basic Plan preview route gate", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    developmentGlobal.__DEV__ = true;
    jest.mocked(useLocalSearchParams).mockReturnValue({});
  });
  afterEach(() => { developmentGlobal.__DEV__ = originalMode; });

  it("redirects release builds before parameters or synthetic handlers mount", () => {
    developmentGlobal.__DEV__ = false;
    render(<BasicPlanPreviewRoute />);
    expect(jest.mocked(Redirect).mock.calls[0]?.[0]).toEqual({ href: "/" });
    expect(BasicPlanPreview).not.toHaveBeenCalled();
    expect(useLocalSearchParams).not.toHaveBeenCalled();
  });

  it.each([
    [{ language: "ar", step: "legal-intake" }, { initialLanguage: "ar", initialStep: "legal-intake", presentation: false }],
    [{}, { initialLanguage: "en", initialStep: "owner", presentation: false }],
    [{ language: "bogus", step: "../../main" }, { initialLanguage: "en", initialStep: "owner", presentation: false }],
    [{ language: ["ar"], step: ["doctor"] }, { initialLanguage: "en", initialStep: "owner", presentation: false }],
    [{ language: "ar", step: "doctor", presentation: "1" }, { initialLanguage: "ar", initialStep: "doctor", presentation: true }],
    [{ presentation: "true" }, { initialLanguage: "en", initialStep: "owner", presentation: false }],
    [{ presentation: ["1"] }, { initialLanguage: "en", initialStep: "owner", presentation: false }],
  ])("allowlists query values: %j", (params, expected) => {
    jest.mocked(useLocalSearchParams).mockReturnValue(params);
    render(<BasicPlanPreviewRoute />);
    expect(jest.mocked(BasicPlanPreview).mock.calls[0]?.[0]).toEqual(expected);
  });
});
