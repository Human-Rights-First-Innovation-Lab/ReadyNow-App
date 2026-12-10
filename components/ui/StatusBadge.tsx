import React from "react";
import { Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

export interface StatusBadgeProps {
  label: string;
  tone?: "neutral" | "success" | "attention";
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const tones = {
  neutral: "text-ready-muted",
  success: "text-ready-success",
  attention: "text-ready-error",
};

/** A text-labelled status so meaning is conveyed independently of color. */
export function StatusBadge({ label, tone = "neutral", testID, style }: StatusBadgeProps) {
  return (
    <View className="self-start rounded-full bg-ready-surface px-3 py-1" testID={testID} style={style}>
      <Text className={`font-ready-medium text-ready-label ${tones[tone]}`}>{label}</Text>
    </View>
  );
}
