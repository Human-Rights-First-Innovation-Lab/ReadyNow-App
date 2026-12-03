import React, { useEffect, useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import type { ReactNode, RefObject } from "react";
import { AccessibilityInfo, findNodeHandle, I18nManager, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import readyTheme from "../../theme/tokens.json";

export interface SheetProps {
  visible: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  /** Optional opener lets accessibility focus return to the triggering control. */
  openerRef?: RefObject<View | null>;
  isRTL?: boolean;
  testID?: string;
  corner?: "rounded" | "square";
  largeTitle?: boolean;
  expanded?: boolean;
}

/** A native modal sheet with Android Back handling and a scrollable keyboard-aware body. */
export function Sheet({ visible, title, closeLabel, onClose, children, openerRef, isRTL = I18nManager.isRTL, testID, corner = "rounded", largeTitle = false, expanded = false }: SheetProps) {
  const titleRef = useRef<Text>(null);
  const previouslyVisible = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (previouslyVisible.current && !visible && openerRef?.current) {
      timer = setTimeout(() => {
        const target = openerRef.current && findNodeHandle(openerRef.current);
        if (target) AccessibilityInfo.setAccessibilityFocus(target);
      }, 350);
    }
    previouslyVisible.current = visible;
    return () => { if (timer) clearTimeout(timer); };
  }, [visible, openerRef]);

  const focusTitle = () => {
    const target = titleRef.current && findNodeHandle(titleRef.current);
    if (target) AccessibilityInfo.setAccessibilityFocus(target);
  };

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose} onShow={focusTitle} onAccessibilityEscape={onClose}>
      <KeyboardAvoidingView className="flex-1 justify-end bg-black/40" behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable className="absolute inset-0" onPress={onClose} accessible={false} importantForAccessibility="no" />
        <SafeAreaView
          edges={["bottom", "left", "right"]}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{ direction: isRTL ? "rtl" : "ltr" }}
          className={`${expanded ? "h-[90%]" : "max-h-[90%]"} bg-ready-background ${corner === "square" ? "rounded-t-ready-field" : "rounded-t-ready-sheet"}`}
          testID={testID}
        >
          <View className="flex-row items-center border-b border-ready-border px-ready-screen py-2">
            <Text ref={titleRef} accessible accessibilityRole="header" style={{ textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" }} className={`flex-1 text-ready-ink ${largeTitle ? "font-ready text-[22px] leading-7" : "font-ready-medium text-[18px] leading-6"} ${isRTL ? "text-right" : "text-left"}`}>{title}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={closeLabel} className="min-h-ready-touch min-w-ready-touch items-center justify-center active:opacity-70">
              <Ionicons name="close" size={24} color={readyTheme.colors.ink} accessible={false} />
            </Pressable>
          </View>
          <ScrollView className="grow-0 shrink" keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}>
            <View className="p-ready-screen">
              {children}
            </View>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
