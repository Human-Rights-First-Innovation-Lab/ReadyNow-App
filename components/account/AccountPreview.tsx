import React, { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageTranslation } from "../../app/translations";
import type { AppLanguage } from "../../app/utils/app-settings";
import { Sheet } from "../ui";
import { AccountWelcome } from "./AccountWelcome";
import { AccountSafety } from "./AccountSafety";
import { AccountHowItWorks } from "./AccountHowItWorks";
import { PhoneEntry } from "./PhoneEntry";
import { AccessCode } from "./AccessCode";

export type AccountPreviewPage = "welcome" | "safety" | "create" | "login" | "code" | "how";

/** Uses the same account views with local synthetic handlers and no account/service imports. */
export function AccountPreview({ initialPage = "welcome", initialLanguage = "en", presentation = false }: {
  initialPage?: AccountPreviewPage; initialLanguage?: AppLanguage; presentation?: boolean;
}) {
  const [page, setPage] = useState<AccountPreviewPage>(initialPage);
  const [language, setLanguage] = useState(initialLanguage);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [notice, setNotice] = useState(false);
  const [showPreviewNotice, setShowPreviewNotice] = useState(!presentation);
  const insets = useSafeAreaInsets();
  const codeOrigin = useRef<"create" | "login">("create");
  const { t } = usePageTranslation("design-kit", language);
  const back = () => setPage(page === "code" ? codeOrigin.current : "safety");
  const changeCode = (text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, 6);
    setOtp(Array.from({ length: 6 }, (_, index) => digits[index] ?? ""));
  };
  const content = page === "welcome" ? <AccountWelcome language={language} onLanguageChange={setLanguage} onContinue={() => setPage("safety")} />
    : page === "safety" ? <AccountSafety language={language} onBack={() => setPage("welcome")} onContinue={() => setPage("create")} />
    : page === "create" || page === "login" ? <PhoneEntry language={language} mode={page} phoneNumber={phone}
      onPhoneChange={text => setPhone(text.replace(/\D/g, "").slice(0, 10))} onBack={back} onLogin={() => setPage("login")}
      onContinue={() => { if (phone.length === 10) { codeOrigin.current = page; setOtp(["", "", "", "", "", ""]); setPage("code"); } }} />
    : page === "code" ? <AccessCode language={language} phone={phone ? `+1${phone}` : "+14155550101"} otp={otp}
      onCodeChange={changeCode}
      countdownSeconds={55} loading={false} onVerify={() => { if (otp.every(digit => /^\d$/.test(digit))) setPage("how"); }} onResend={() => setOtp(["", "", "", "", "", ""])} onBack={back} />
    : <AccountHowItWorks language={language} onStart={() => setNotice(true)} onMainMenu={() => { setPhone(""); setPage("welcome"); }} />;
  return <View className="flex-1 bg-ready-background">
    {content}
    {showPreviewNotice && <Pressable accessibilityRole="button" accessibilityLabel={t("previewTitle")} onPress={() => setShowPreviewNotice(false)}
      style={{ top: insets.top }} className="absolute left-0 right-0 z-50 min-h-ready-touch justify-center bg-ready-tonal px-4 py-2">
      <Text className="font-ready text-sm text-ready-ink">{t("previewNotice")}</Text>
    </Pressable>}
    <Sheet visible={notice} onClose={() => setNotice(false)} title={t("previewTitle")} closeLabel={t("close")}>
      <Text className="font-ready text-base leading-6 text-ready-ink">{t("previewComplete")}</Text>
    </Sheet>
  </View>;
}
