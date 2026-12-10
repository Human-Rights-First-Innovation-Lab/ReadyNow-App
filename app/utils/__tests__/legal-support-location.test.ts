import { Platform } from "react-native";
import * as Location from "expo-location";
import { checkLegalSupportLocation } from "../legal-support-location";

jest.mock("expo-location", () => ({ getForegroundPermissionsAsync: jest.fn(), requestForegroundPermissionsAsync: jest.fn(), getCurrentPositionAsync: jest.fn(), getLastKnownPositionAsync: jest.fn() }));
const originalOS = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks(); Platform.OS = "ios";
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: "undetermined", granted: false, canAskAgain: true, expires: "never" } as Location.LocationPermissionResponse);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: "granted", granted: true, canAskAgain: true, expires: "never" } as Location.LocationPermissionResponse);
});
afterEach(() => { Platform.OS = originalOS; });
afterEach(() => {
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled(); expect(Location.getLastKnownPositionAsync).not.toHaveBeenCalled();
});
it("does not initialize native permission APIs on web", async () => {
  Platform.OS = "web"; await expect(checkLegalSupportLocation(() => {}, true)).resolves.toBe("unavailable");
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled(); expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});
it("verification checks recorded permission without opening a prompt", async () => {
  await expect(checkLegalSupportLocation(() => {})).resolves.toBe("not-requested"); expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});
it.each(["ios", "android"] as const)("requests foreground permission explicitly on %s", async os => {
  Platform.OS = os; await expect(checkLegalSupportLocation(() => {}, true)).resolves.toBe("granted"); expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
});
it("reports permanent denial without another prompt", async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: "denied", canAskAgain: false } as Location.LocationPermissionResponse);
  await expect(checkLegalSupportLocation(() => {}, true)).resolves.toBe("denied"); expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});
it("reports permission errors without claiming consent or permission", async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockRejectedValue(new Error("native"));
  await expect(checkLegalSupportLocation(() => {}, true)).resolves.toBe("error");
});
it("does not prompt after the session is revoked during permission lookup", async () => {
  let active = true;
  jest.mocked(Location.getForegroundPermissionsAsync).mockImplementation(async () => { active = false; return { status: "undetermined", canAskAgain: true } as Location.LocationPermissionResponse; });
  await expect(checkLegalSupportLocation(() => { if (!active) throw new Error("revoked"); }, true)).rejects.toThrow("revoked");
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});
