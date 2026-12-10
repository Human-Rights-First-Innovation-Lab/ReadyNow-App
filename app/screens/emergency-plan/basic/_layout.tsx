import React from "react";
import { Slot, Stack } from "expo-router";
import { BasicPlanAccessProvider } from "../../../../components/plan/BasicPlanAccessProvider";

/** Deep links pass the same owner/session/device gate as ordinary entry. */
export default function BasicPlanLayout() {
  return <BasicPlanAccessProvider>
    <Stack.Screen options={{ headerShown: false }} />
    <Slot />
  </BasicPlanAccessProvider>;
}
