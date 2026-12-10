import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { I18nManager, Pressable, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import readyTheme from "../../theme/tokens.json";

export interface RecipientRowProps {
  name: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
  selectionLabel: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  isRTL?: boolean;
  disabled?: boolean;
}

/** A recipient selection control that exposes its selection as a checkbox. */
export function RecipientRow({ name, detail, selected, onPress, selectionLabel, testID, style, isRTL = I18nManager.isRTL, disabled = false }: RecipientRowProps) {
  const alignment = isRTL ? "text-right" : "text-left";
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${selectionLabel}, ${name}${detail ? `, ${detail}` : ""}`}
      accessibilityState={{ checked: selected, disabled }}
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      className="min-h-ready-touch flex-row items-center py-2 active:opacity-70"
      testID={testID}
      style={[{ direction: isRTL ? "rtl" : "ltr" }, style]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className={`h-[18px] w-[18px] items-center justify-center rounded-sm border-2 ${isRTL ? "ml-4" : "mr-4"} ${selected ? "border-ready-primary bg-ready-primary" : "border-ready-outline bg-ready-background"}`}>
        {selected && <Ionicons name="checkmark" size={14} color={readyTheme.colors.background} accessible={false} />}
      </View>
      <View className="flex-1">
        <Text className={`font-ready text-ready-label text-ready-ink ${alignment}`}>{name}</Text>
        {detail && <Text className={`font-ready text-ready-caption text-ready-muted ${alignment}`}>{detail}</Text>}
      </View>
    </Pressable>
  );
}
