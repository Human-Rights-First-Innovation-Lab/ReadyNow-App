import { Platform } from "react-native";
import type { BasicPlanLegal } from "../../types/basic-plan";

type Authorization = NonNullable<BasicPlanLegal["intake"]["locationAuthorization"]>;

/** Setup records foreground authorization only; coordinates belong to alert time. */
export async function checkLegalSupportLocation(assertCurrent: () => void, request = false): Promise<Authorization> {
  assertCurrent();
  if (Platform.OS === "web") return "unavailable";
  try {
    // Do not initialize native location APIs in the isolated web preview.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const location: typeof import("expo-location") = await Promise.resolve().then(() => require("expo-location"));
    assertCurrent();
    let permission = await location.getForegroundPermissionsAsync();
    assertCurrent();
    if (request && permission.status !== "granted" && permission.canAskAgain) {
      permission = await location.requestForegroundPermissionsAsync();
      assertCurrent();
    }
    return permission.status === "granted" ? "granted" : permission.status === "denied" ? "denied" : "not-requested";
  } catch {
    assertCurrent();
    return "error";
  }
}
