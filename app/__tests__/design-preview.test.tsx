import React from "react";
import { render } from "@testing-library/react-native";
import { Redirect } from "expo-router";

import DesignPreview from "../../components/design-preview/DesignPreview";
import DesignPreviewRoute from "../design-preview";

jest.mock("expo-router", () => ({ Redirect: jest.fn(() => null), useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("../../components/design-preview/DesignPreview", () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));

const developmentGlobal = globalThis as typeof globalThis & { __DEV__: boolean };
const originalDevelopmentMode = developmentGlobal.__DEV__;

describe("Design preview route gate", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    developmentGlobal.__DEV__ = originalDevelopmentMode;
  });

  it("redirects release builds without mounting the preview", () => {
    developmentGlobal.__DEV__ = false;
    render(<DesignPreviewRoute />);

    expect(jest.mocked(Redirect).mock.calls[0]?.[0]).toEqual({ href: "/" });
    expect(DesignPreview).not.toHaveBeenCalled();
  });

  it("mounts the isolated preview in development builds", () => {
    developmentGlobal.__DEV__ = true;
    render(<DesignPreviewRoute />);

    expect(DesignPreview).toHaveBeenCalled();
    expect(Redirect).not.toHaveBeenCalled();
  });
});
