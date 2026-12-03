import { Redirect, useLocalSearchParams } from "expo-router";

import DesignPreview from "../components/design-preview/DesignPreview";
import type { PreviewPage } from "../components/design-preview/DesignPreview";
import type { AppLanguage } from "./utils/app-settings";

const pages: readonly string[] = ["welcome", "about", "form", "components"];
const languages: readonly string[] = ["en", "es", "kr", "fr", "ht", "zh", "ar", "dr", "ps"];

function DevelopmentPreview() {
  const params = useLocalSearchParams<{ page?: string; language?: string; presentation?: string }>();
  const initialPage = pages.includes(params.page ?? "") ? params.page as PreviewPage : "welcome";
  const initialLanguage = languages.includes(params.language ?? "") ? params.language as AppLanguage : "en";
  return <DesignPreview initialPage={initialPage} initialLanguage={initialLanguage} presentation={params.presentation === "1"} />;
}

/** Review M1 in a development build without changing the live onboarding flow. */
export default function DesignPreviewRoute() {
  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  return <DevelopmentPreview />;
}
