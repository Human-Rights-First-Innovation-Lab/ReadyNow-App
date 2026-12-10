import React, { forwardRef } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import readyTheme from "../../theme/tokens.json";

export interface ActionButtonProps {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "text" | "success";
  /** Entry actions use the Figma four-point corners; wizard actions stay rounded. */
  corner?: "rounded" | "square";
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const backgrounds = {
  primary: "bg-ready-primary border-ready-primary",
  secondary: "bg-ready-background border-ready-outline",
  text: "bg-transparent border-transparent",
  success: "bg-ready-success border-ready-success",
};
const foregrounds = {
  primary: "text-ready-background",
  secondary: "text-ready-primary",
  text: "text-ready-link",
  success: "text-ready-background",
};

/** A scalable, 56-point minimum action with translated labels supplied by callers. */
export const ActionButton = forwardRef<View, ActionButtonProps>(function ActionButton({
  label,
  onPress,
  variant = "primary",
  corner = "rounded",
  disabled = false,
  loading = false,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ActionButtonProps, ref) {
  const inactive = disabled || loading;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={style}
      className={`min-h-ready-button flex-row items-center justify-center border px-ready-screen py-3 active:opacity-80 ${corner === "square" ? "rounded-ready-field" : "rounded-ready-button"} ${
        disabled && variant !== "text" ? "bg-ready-disabled border-ready-disabled" : backgrounds[variant]
      }`}
    >
      {loading && <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="mx-1">
        <ActivityIndicator
          color={variant === "primary" || variant === "success" ? readyTheme.colors.background : readyTheme.colors.primary}
          importantForAccessibility="no"
        />
      </View>}
      <Text className={`shrink text-center font-ready-medium text-ready-body ${disabled ? "text-ready-disabledText" : foregrounds[variant]}`}>
        {label}
      </Text>
    </Pressable>
  );
});
