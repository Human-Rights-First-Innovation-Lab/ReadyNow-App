import React, { forwardRef, useState } from "react";
import { I18nManager, Text, TextInput, View } from "react-native";
import type { StyleProp, TextInputProps, TextStyle, ViewStyle } from "react-native";
import { EnhancedTextInput } from "../../app/components/EnhancedTextInput";
import readyTheme from "../../theme/tokens.json";

export interface FieldProps extends Omit<TextInputProps, "style"> {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  isRTL?: boolean;
  /** Supply a translated label to enable the iOS numeric/multiline keyboard accessory. */
  doneButtonText?: string;
  /** Layout styles belong to the outer field, including NativeWind parent gap margins. */
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
}

/** An outlined field with a floating label that remains readable at large text sizes. */
export const Field = forwardRef<TextInput, FieldProps>(function Field({
  label,
  hint,
  error,
  required = false,
  isRTL = I18nManager.isRTL,
  doneButtonText,
  accessibilityLabel,
  accessibilityHint,
  editable = true,
  multiline,
  onFocus,
  onBlur,
  className,
  style,
  inputStyle,
  ...props
}, ref) {
  const [focused, setFocused] = useState(false);
  const alignment = isRTL ? "text-right" : "text-left";
  return (
    <View className="py-2" style={[{ direction: isRTL ? "rtl" : "ltr" }, style]}>
      <View
        className={`min-h-[56px] rounded-ready-field bg-ready-background ${error ? "border-ready-error" : focused ? "border-ready-primary" : "border-ready-outline"} ${!editable ? "opacity-60" : ""}`}
        style={{
          borderWidth: focused ? 2 : 1,
          // Compensate for the thicker focus outline without moving the text.
          paddingHorizontal: focused ? 15 : 16,
          paddingVertical: focused ? 14 : 15,
        }}
      >
        <Text
          accessible={false}
          accessibilityElementsHidden
          className={`absolute top-[-8px] z-10 bg-ready-background px-1 font-ready text-ready-caption ${isRTL ? "right-3" : "left-3"} ${alignment} ${error ? "text-ready-error" : focused ? "text-ready-primary" : "text-ready-muted"}`}
          importantForAccessibility="no"
        >
          {label}
          {required && <Text className="text-ready-error"> *</Text>}
        </Text>
        <EnhancedTextInput
          {...props}
          ref={ref}
          editable={editable}
          multiline={multiline}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityHint={accessibilityHint ?? error ?? hint}
          placeholderTextColor={readyTheme.colors.muted}
          selectionColor={readyTheme.colors.primary}
          doneButtonText={doneButtonText}
          showDoneButton={Boolean(doneButtonText)}
          textAlign={isRTL ? "right" : "left"}
          textAlignVertical={multiline ? "top" : "center"}
          style={inputStyle}
          onFocus={(event) => { setFocused(true); onFocus?.(event); }}
          onBlur={(event) => { setFocused(false); onBlur?.(event); }}
          className={`p-0 font-ready text-ready-body text-ready-ink ${multiline ? "min-h-[96px]" : "min-h-[24px]"} ${className ?? ""}`}
        />
      </View>
      {(error || hint) && (
        <Text
          className={`px-4 pt-1 font-ready text-ready-caption ${alignment} ${error ? "text-ready-error" : "text-ready-muted"}`}
          accessibilityLiveRegion={error ? "polite" : "none"}
        >
          {error || hint}
        </Text>
      )}
    </View>
  );
});
