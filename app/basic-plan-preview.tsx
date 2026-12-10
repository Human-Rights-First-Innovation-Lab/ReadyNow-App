import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { BasicPlanPreview } from "../components/plan/BasicPlanPreview";
import { isBasicPlanStep } from "../lib/plan/basic-plan-draft";
import type { AppLanguage } from "./utils/app-settings";

const languages = ["en", "es", "kr", "fr", "ht", "zh", "ar", "dr", "ps"];

function DevelopmentBasicPlanPreview() {
  const params = useLocalSearchParams<{ language?: string; step?: string; presentation?: string }>();
  const language = typeof params.language === "string" && languages.includes(params.language) ? params.language as AppLanguage : "en";
  const step = isBasicPlanStep(params.step) ? params.step : "owner";
  const presentation = params.presentation === "1";
  return <>
    <Stack.Screen options={{ headerShown: false }} />
    <BasicPlanPreview key={`${language}:${step}:${presentation}`} initialLanguage={language} initialStep={step} presentation={presentation} />
  </>;
}

/** Release builds redirect without mounting synthetic preview handlers. */
export default function BasicPlanPreviewRoute() {
  return __DEV__ ? <DevelopmentBasicPlanPreview /> : <Redirect href="/" />;
}
