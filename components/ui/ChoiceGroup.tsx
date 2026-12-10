import React from "react";
import { I18nManager, Pressable, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

export interface ChoiceGroupProps<T extends string> {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  isRTL?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  layout?: "segmented" | "list";
}

/** A translated single-choice control using native radio accessibility states. */
export function ChoiceGroup<T extends string>({ label, options, value, onChange, disabled = false, isRTL = I18nManager.isRTL, testID, style, layout = options.length > 3 ? "list" : "segmented" }: ChoiceGroupProps<T>) {
  const alignment = isRTL ? "text-right" : "text-left";
  const list = layout === "list";
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="py-2" style={[{ direction: isRTL ? "rtl" : "ltr" }, style]} testID={testID}>
      <Text className={`mb-2 font-ready-medium text-ready-label text-ready-ink ${alignment}`}>{label}</Text>
      <View style={list ? { rowGap: 4 } : undefined} className={list ? undefined : "flex-row overflow-hidden rounded-ready-field bg-ready-tonal"}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: selected, disabled }}
              aria-checked={selected}
              aria-disabled={disabled}
              disabled={disabled}
              onPress={() => onChange(option.value)}
              style={{ minHeight: 48, flexShrink: 0 }}
              className={`min-h-ready-touch justify-center px-3 py-3 active:opacity-70 ${list ? "rounded-lg" : "flex-1 items-center"} ${selected ? "bg-ready-primary" : list ? "bg-ready-background" : "bg-ready-tonal"} ${disabled ? "opacity-60" : ""}`}
            >
              <Text style={list ? { textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" } : undefined} className={`self-stretch font-ready-medium text-ready-body ${list ? alignment : "text-center"} ${selected ? "text-ready-background" : "text-ready-primary"}`}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
