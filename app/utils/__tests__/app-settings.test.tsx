import React from "react";
import type { ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { AppSettingsProvider, saveSetting, useAppSettings } from "../app-settings";

jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

const initialSettings = { language: "en", theme: "dark", notifications: false };
const wrapper = ({ children }: { children: ReactNode }) => <AppSettingsProvider>{children}</AppSettingsProvider>;

function deferredWrite() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function mountSettings() {
  const settings = renderHook(() => useAppSettings(), { wrapper });
  await waitFor(() => expect(settings.result.current.isLoading).toBe(false));
  expect(settings.result.current.settings).toEqual(initialSettings);
  return settings;
}

describe("App settings persistence options", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(AsyncStorage.getItem).mockImplementation(async (key) => {
      const values: Record<string, string> = {
        app_language: JSON.stringify(initialSettings.language),
        app_theme: JSON.stringify(initialSettings.theme),
        app_notifications: JSON.stringify(initialSettings.notifications),
      };
      return values[key] ?? null;
    });
    jest.mocked(AsyncStorage.setItem).mockReset().mockResolvedValue(undefined);
  });

  it("propagates a required language-save failure without changing memory, then commits a successful retry only after persistence", async () => {
    const failure = new Error("Storage unavailable");
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(failure);
    const { result } = await mountSettings();
    let caught: unknown;

    await act(async () => {
      try {
        await result.current.updateSetting("language", "es", { requirePersistence: true });
      } catch (error) {
        caught = error;
      }
    });
    expect(caught).toBe(failure);
    expect(result.current.settings).toEqual(initialSettings);
    expect(AsyncStorage.setItem).toHaveBeenNthCalledWith(1, "app_language", '"es"');

    const retry = deferredWrite();
    jest.mocked(AsyncStorage.setItem).mockReturnValueOnce(retry.promise);
    let saving!: Promise<void>;
    act(() => { saving = result.current.updateSetting("language", "es", { requirePersistence: true }); });
    expect(AsyncStorage.setItem).toHaveBeenNthCalledWith(2, "app_language", '"es"');
    expect(result.current.settings).toEqual(initialSettings);

    await act(async () => { retry.resolve(); await saving; });
    expect(result.current.settings).toEqual({ ...initialSettings, language: "es" });
    expect(AsyncStorage.setItem).toHaveBeenCalledTimes(2);
    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    expect(AsyncStorage.clear).not.toHaveBeenCalled();
  });

  it("preserves legacy optimistic updates and swallowed write errors when no persistence option is supplied", async () => {
    const write = deferredWrite();
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.mocked(AsyncStorage.setItem).mockReturnValueOnce(write.promise);
    const { result } = await mountSettings();
    let saving!: Promise<void>;

    try {
      act(() => { saving = result.current.updateSetting("language", "fr"); });
      expect(result.current.settings).toEqual({ ...initialSettings, language: "fr" });
      expect(AsyncStorage.setItem).toHaveBeenCalledWith("app_language", '"fr"');
      await act(async () => { write.reject(new Error("Storage unavailable")); await saving; });
      expect(result.current.settings).toEqual({ ...initialSettings, language: "fr" });
      expect(consoleError).toHaveBeenCalledWith("Error saving setting language:", "Storage unavailable");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("keeps the exported best-effort save API and existing key/JSON format", async () => {
    await saveSetting("notifications", false);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith("app_notifications", "false");
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error("Write failed"));
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(saveSetting("theme", "dark")).resolves.toBeUndefined();
      expect(AsyncStorage.setItem).toHaveBeenLastCalledWith("app_theme", '"dark"');
      expect(consoleError).toHaveBeenCalledWith("Error saving setting theme:", "Write failed");
    } finally {
      consoleError.mockRestore();
    }
  });
});
