import React, { useContext, useEffect, useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import type { ReactNode, RefObject } from "react";
import { AccessibilityInfo, ActivityIndicator, findNodeHandle, I18nManager, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import readyTheme from "../../theme/tokens.json";
import { SensitiveContentPrivacyContext } from "./SensitiveContentPrivacy";

/** Web exposes a DOM ref; native platforms require an accessibility handle. */
const focusAccessibilityTarget = (node: Text | View | null) => {
  if (!node) return;
  if (Platform.OS === "web") {
    const element = node as unknown as {
      focus?: () => void;
      getAttribute?: (name: string) => string | null;
      setAttribute?: (name: string, value: string) => void;
    };
    // A heading needs programmatic focus without entering the tab sequence.
    // Preserve an opener's existing tab stop when restoring focus to it.
    if (element.getAttribute?.("tabindex") === null) element.setAttribute?.("tabindex", "-1");
    element.focus?.();
    return;
  }
  const target = findNodeHandle(node);
  if (target) AccessibilityInfo.setAccessibilityFocus(target);
};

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
  placement?: "bottom" | "center";
}

/** A native modal sheet with Android Back handling and a scrollable keyboard-aware body. */
export function Sheet({ visible, title, closeLabel, onClose, children, openerRef, isRTL = I18nManager.isRTL, testID, corner = "rounded", largeTitle = false, expanded = false, placement = "bottom" }: SheetProps) {
  const titleRef = useRef<Text>(null);
  const previouslyVisible = useRef(false);
  const privacy = useContext(SensitiveContentPrivacyContext);
  // iOS retains dismissed modal content during its native transition. It must
  // stop claiming modal accessibility before another sheet is presented.
  const exposed = visible && !privacy.covered;
  const close = () => { if (!privacy.covered) onClose(); };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (previouslyVisible.current && !visible && openerRef?.current) {
      timer = setTimeout(() => {
        focusAccessibilityTarget(openerRef.current);
      }, 350);
    }
    previouslyVisible.current = visible;
    return () => { if (timer) clearTimeout(timer); };
  }, [visible, openerRef]);

  const focusTitle = () => {
    if (!privacy.covered) focusAccessibilityTarget(titleRef.current);
  };

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={close} onShow={focusTitle} onAccessibilityEscape={close}>
      <View style={{ flex: 1 }}>
      <KeyboardAvoidingView className={`flex-1 bg-black/40 ${placement === "center" ? "justify-center px-6" : "justify-end"}`} behavior="padding"
        style={{ opacity: privacy.covered ? 0 : 1, ...(placement === "center" ? { justifyContent: "center", alignItems: "center", paddingHorizontal: 24 } : {}) }}
        pointerEvents={exposed ? "auto" : "none"} accessibilityElementsHidden={!exposed}
        importantForAccessibility={exposed ? "auto" : "no-hide-descendants"}
        testID={`${testID ?? "sheet"}-content-host`}>
        <Pressable className="absolute inset-0" onPress={close} accessible={false} importantForAccessibility="no" />
        <SafeAreaView
          edges={["bottom", "left", "right"]}
          accessibilityViewIsModal={exposed}
          onAccessibilityEscape={close}
          style={{ direction: isRTL ? "rtl" : "ltr", ...(placement === "center" ? { width: "100%", maxWidth: 400 } : {}) }}
          className={`${expanded ? "h-[90%]" : "max-h-[90%]"} bg-ready-background ${placement === "center" ? "rounded-ready-card" : corner === "square" ? "rounded-t-ready-field" : "rounded-t-ready-sheet"}`}
          testID={testID}
        >
          <View className="flex-row items-center border-b border-ready-border px-ready-screen py-2">
            <Text ref={titleRef} accessible accessibilityRole="header" style={{ textAlign: "auto", writingDirection: isRTL ? "rtl" : "ltr" }} className={`flex-1 text-ready-ink ${largeTitle ? "font-ready text-[22px] leading-7" : "font-ready-medium text-[18px] leading-6"} ${isRTL ? "text-right" : "text-left"}`}>{title}</Text>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={closeLabel} className="min-h-ready-touch min-w-ready-touch items-center justify-center active:opacity-70">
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
      {privacy.covered && <View testID={`${testID ?? "sheet"}-privacy-cover`} accessibilityViewIsModal
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, justifyContent: "center", backgroundColor: readyTheme.colors.background }}>
        <ActivityIndicator color={readyTheme.colors.primary} />
        {privacy.label && <Text className="mt-4 text-center font-ready text-ready-body text-ready-ink">{privacy.label}</Text>}
      </View>}
      </View>
    </Modal>
  );
}
