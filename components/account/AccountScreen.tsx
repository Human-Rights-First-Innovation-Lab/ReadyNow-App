import { Ionicons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import React from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import type { TextStyle } from "react-native";

import { Screen, readyTheme } from "../ui";

/** Natural alignment avoids Fabric's iOS left/right swap under local RTL layout. */
export const accountCopyStyle = (isRTL: boolean): TextStyle => ({ textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" });

export interface AccountScreenProps {
  children: ReactNode;
  footer?: ReactNode;
  isRTL?: boolean;
  onBack?: () => void;
  backLabel?: string;
  gutter?: number;
  contentTop?: number;
}

/** Shared account typography, safe areas, and a scrollable keyboard-aware action area. */
export function AccountScreen({ children, footer, isRTL = false, onBack, backLabel, gutter = 32, contentTop = 32 }: AccountScreenProps) {
  const [fontsLoaded, fontError] = useFonts({
    ReadyRobotoRegular: require("../../assets/fonts/ready/Roboto-Regular.ttf"),
    ReadyRobotoMedium: require("../../assets/fonts/ready/Roboto-Medium.ttf"),
    ReadyRobotoBold: require("../../assets/fonts/ready/Roboto-Bold.ttf"),
    ReadyInterBold: require("../../assets/fonts/ready/Inter-Bold.ttf"),
  });
  return (
    <Screen isRTL={isRTL} footer={fontsLoaded || fontError ? footer : undefined}
      contentStyle={{ paddingLeft: gutter, paddingRight: gutter, paddingTop: contentTop, paddingBottom: 24 }}>
      <Stack.Screen options={{ headerShown: false }} />
      {!fontsLoaded && !fontError ? <ActivityIndicator color={readyTheme.colors.primary} /> : (
        <View>
          {onBack && backLabel && <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel={backLabel}
            className={`absolute -top-8 z-10 min-h-ready-touch min-w-ready-touch items-center justify-center ${isRTL ? "-right-4" : "-left-4"}`}>
            <Ionicons name={isRTL ? "chevron-forward" : "chevron-back"} size={20} color={readyTheme.colors.primary} accessible={false} />
          </Pressable>}
          {children}
        </View>
      )}
    </Screen>
  );
}
