import { Redirect, useLocalSearchParams } from "expo-router";
import { AccountPreview } from "../components/account/AccountPreview";
import type { AccountPreviewPage } from "../components/account/AccountPreview";
import type { AppLanguage } from "./utils/app-settings";

const pages = ["welcome", "safety", "create", "login", "code", "how"];
const languages = ["en", "es", "kr", "fr", "ht", "zh", "ar", "dr", "ps"];

function DevelopmentAccountPreview() {
  const params = useLocalSearchParams<{ page?: string; language?: string; presentation?: string }>();
  return <AccountPreview initialPage={pages.includes(params.page ?? "") ? params.page as AccountPreviewPage : "welcome"}
    initialLanguage={languages.includes(params.language ?? "") ? params.language as AppLanguage : "en"}
    presentation={params.presentation === "1"} />;
}

/** Release builds never mount synthetic account handlers. */
export default function AccountPreviewRoute() {
  return __DEV__ ? <DevelopmentAccountPreview /> : <Redirect href="/" />;
}
