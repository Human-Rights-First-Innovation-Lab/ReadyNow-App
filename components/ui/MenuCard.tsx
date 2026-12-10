import React from "react";
import type { ReactNode } from "react";
import { I18nManager, Pressable, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

export interface MenuCardProps {
  title: string;
  description?: string;
  onPress: () => void;
  icon?: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  isRTL?: boolean;
}

/** A scalable entry point with one combined accessible description. */
export function MenuCard({ title, description, onPress, icon, testID, style, isRTL = I18nManager.isRTL }: MenuCardProps) {
  const alignment = isRTL ? "text-right" : "text-left";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ? `${title}. ${description}` : title}
      onPress={onPress}
      className="min-h-[80px] flex-row items-center rounded-xl bg-ready-surface p-ready-control active:opacity-70"
      testID={testID}
      style={[{ direction: isRTL ? "rtl" : "ltr" }, style]}
    >
      {icon && <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className={isRTL ? "ml-4" : "mr-4"}>{icon}</View>}
      <View className="flex-1">
        <Text className={`font-ready text-ready-body text-ready-ink ${alignment}`}>{title}</Text>
        {description && <Text className={`mt-1 font-ready text-ready-label text-ready-muted ${alignment}`}>{description}</Text>}
      </View>
    </Pressable>
  );
}
