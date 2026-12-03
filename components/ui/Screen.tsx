import React from "react";
import type { ReactNode } from "react";
import { I18nManager, KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export interface ScreenProps {
  children: ReactNode;
  footer?: ReactNode;
  background?: "white" | "surface";
  isRTL?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** Page-specific gutters and padding, applied after the shared content layout. */
  contentStyle?: StyleProp<ViewStyle>;
}

/** Keeps content and its footer in one scroll area so both survive small screens and large text. */
export function Screen({ children, footer, background = "white", isRTL = I18nManager.isRTL, testID, style, contentStyle }: ScreenProps) {
  return (
    <SafeAreaView
      className={`flex-1 ${background === "surface" ? "bg-ready-surface" : "bg-ready-background"}`}
      style={[{ direction: isRTL ? "rtl" : "ltr" }, style]}
      testID={testID}
    >
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
          {/* Preserve natural content height so long forms increase the scroll range. */}
          <View className="grow shrink-0 px-ready-screen py-ready-section" style={contentStyle}>
            <View>{children}</View>
            {footer && <View className="mt-auto pt-ready-section">{footer}</View>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
