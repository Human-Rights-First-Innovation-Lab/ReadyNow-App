import React, { useRef, useState } from "react";
import { useRouter } from "expo-router";
import { AccountWelcome } from "../../../components/account/AccountWelcome";
import { useAppSettings } from "../../utils/app-settings";
import type { AppLanguage } from "../../utils/app-settings";
import { usePageTranslation } from "../../translations";

export default function WelcomePage() {
  const router = useRouter();
  const { settings, updateSetting } = useAppSettings();
  const { t } = usePageTranslation("account-flow", settings.language);
  const [changingLanguage, setChangingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState<string>();
  const changingRef = useRef(false);
  const changeLanguage = async (language: AppLanguage) => {
    if (changingRef.current || language === settings.language) return;
    changingRef.current = true;
    setChangingLanguage(true);
    setLanguageError(undefined);
    try {
      // Language preference must never delete a saved plan or credential.
      await updateSetting("language", language, { requirePersistence: true });
    } catch {
      setLanguageError(t("languageError"));
    } finally {
      changingRef.current = false;
      setChangingLanguage(false);
    }
  };
  return <AccountWelcome language={settings.language} onLanguageChange={language => { void changeLanguage(language); }}
    changingLanguage={changingLanguage} error={languageError}
    onContinue={() => { if (!changingRef.current) router.push("/screens/welcome/about"); }} />;
}
