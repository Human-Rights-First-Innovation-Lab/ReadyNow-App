import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { I18nManager, Pressable, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import readyTheme from "../../theme/tokens.json";

export interface ProgressHeaderProps {
  title: string;
  steps: readonly string[];
  /** Zero-based index of the active step. */
  currentStep: number;
  /** Fraction completed within the active section, from zero to one. */
  currentStepProgress?: number;
  onBack?: () => void;
  backLabel: string;
  isRTL?: boolean;
  /** Full-width labels keep translated text readable at large OS text sizes. */
  labelLayout?: "row" | "stacked";
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Translated step labels with an explicit active step for assistive technology. */
export function ProgressHeader({ title, steps, currentStep, currentStepProgress = 0, onBack, backLabel, isRTL = I18nManager.isRTL, labelLayout = "row", testID, style }: ProgressHeaderProps) {
  const activeStep = Math.min(Math.max(0, Math.floor(currentStep)), Math.max(0, steps.length - 1));
  const fraction = Number.isFinite(currentStepProgress) ? Math.min(1, Math.max(0, currentStepProgress)) : 0;
  const progress = steps.length ? ((activeStep + fraction) / steps.length) * 100 : 0;
  return (
    <View className="pb-ready-section" style={[{ direction: isRTL ? "rtl" : "ltr" }, style]} testID={testID}>
      <View className={labelLayout === "stacked" ? "mb-4" : "relative mb-4 min-h-ready-touch justify-center"}>
        {labelLayout === "row" && <Text accessibilityRole="header" className="px-12 text-center font-ready-heading text-ready-heading text-ready-primary">{title}</Text>}
        {onBack && (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            className={labelLayout === "stacked"
              ? "mb-3 min-h-ready-touch min-w-ready-touch items-center justify-center self-start active:opacity-70"
              : `absolute top-0 min-h-ready-touch min-w-ready-touch items-center justify-center active:opacity-70 ${isRTL ? "right-0" : "left-0"}`}
          >
            <View className="h-8 w-8 items-center justify-center rounded-lg bg-ready-tonal">
              <Ionicons name={isRTL ? "chevron-forward" : "chevron-back"} size={20} color={readyTheme.colors.primary} accessible={false} />
            </View>
          </Pressable>
        )}
        {labelLayout === "stacked" && <Text accessibilityRole="header" className="text-center font-ready-heading text-ready-heading text-ready-primary">{title}</Text>}
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${title}${steps[activeStep] ? `: ${steps[activeStep]}` : ""}`}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress) }}
        className="mb-2 h-1 flex-row overflow-hidden bg-ready-tonal"
      >
        {steps.map((step, index) => (
          <View key={`${index}-${step}`} className={`flex-1 overflow-hidden ${index < steps.length - 1 ? `${isRTL ? "border-l-2" : "border-r-2"} border-white` : ""}`}>
            <View className="h-full bg-ready-primary" style={{ width: `${index < activeStep ? 100 : index === activeStep ? fraction * 100 : 0}%` }} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: labelLayout === "stacked" ? "column" : "row" }}>
        {steps.map((step, index) => (
          <Text key={`${index}-${step}`} accessibilityState={{ selected: index === activeStep }}
            // Native Text swaps explicit left/right alignment inside an RTL
            // layout. Natural alignment plus writing direction follows the
            // translated paragraph without reversing its physical edge twice.
            style={labelLayout === "stacked" ? { minWidth: 0, width: "100%", paddingVertical: 4, textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" } : { minWidth: 0, flex: 1 }}
            className={`${labelLayout === "row" ? "text-center " : ""}font-ready-bold text-ready-caption text-ready-primary`}>
            {step}
          </Text>
        ))}
      </View>
    </View>
  );
}
