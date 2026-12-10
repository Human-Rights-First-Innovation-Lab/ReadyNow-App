import React, { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Stack, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { BasicPlanShell } from "../../../../components/plan/BasicPlanShell";
import { useBasicPlanAccess } from "../../../../components/plan/BasicPlanAccessProvider";
import { BasicPlanSourceJourney } from "../../../../components/plan/BasicPlanSourceJourney";
import type { BasicPlanSourceDestination } from "../../../../components/plan/BasicPlanSourceJourney";
import { ActionButton } from "../../../../components/ui";
import { useAppSettings } from "../../../utils/app-settings";
import { usePageTranslation } from "../../../translations";
import { STORAGE_KEYS } from "../../../utils/auth-service";
import { generateSecureUUID } from "../../../utils/secureRandom";
import { importPersonalContact } from "../../../utils/personal-contact-import";
import { checkLegalSupportLocation } from "../../../utils/legal-support-location";
import { copyBasicPlanInvitation } from "../../../utils/basic-plan-clipboard";
import { assertBasicPlanSession } from "../../../../lib/plan/basic-plan-access";
import { createEmptyBasicPlanDraft } from "../../../../lib/plan/basic-plan-draft";
import { BasicPlanDraftConflictError } from "../../../../lib/plan/basic-plan-draft-store";
import { beginOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../../../../lib/plan/owned-basic-plan-store";
import { commitOwnedPersonalMessage, reloadOwnedPersonalMessage } from "../../../../lib/plan/personal-message-store";
import { commitOwnedLegalMessage, reloadOwnedLegalMessage } from "../../../../lib/plan/legal-message-store";
import { commitOwnedLegalSupport } from "../../../../lib/plan/legal-support-store";
import { acknowledgeOwnedBasicPlanCompletion, clearOwnedPendingBasicPlanCompletion, commitOwnedBasicPlanCompletion, verifyOwnedBasicPlanCompletion } from "../../../../lib/plan/basic-plan-completion-store";
import type { BasicPlanDraft, BasicPlanRecord } from "../../../../types/basic-plan";

/** Protected source forms never claim unreadable, foreign or unbound records. */
export default function BasicPlanEntry() {
  const router = useRouter();
  const { access, result, reload } = useBasicPlanAccess();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("basic-plan", settings.language);
  const [error, setError] = useState(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const blocked = result.status === "blocked" || result.status === "unreadable";

  const leave = async (destination: BasicPlanSourceDestination) => {
    await assertBasicPlanSession(access);
    access.assertCurrent();
    switch (destination) {
      case "plan": return;
      case "introduction": router.replace("/screens/emergency-plan"); return;
      case "messages": router.push("/screens/emergency-plan/legal-support-question"); return;
      case "heads-up": router.push("/screens/emergency-plan/confirmation"); return;
      case "preparation": router.push("/screens/welcome/beforeyoustart1"); return;
      case "import": router.push("/screens/welcome/plan-import-option"); return;
      case "secure-copy":
      case "practice":
      case "more-messages": {
        if (await SecureStore.getItemAsync("emergency_plan_completed") !== "true") return;
        access.assertCurrent();
        if (destination === "secure-copy") { router.push("/screens/emergency-plan/secure-copy"); return; }
        if (destination === "practice") {
          router.replace({ pathname: "/main", params: { tab: "alert", fromBasicPlan: "true", practice: "true" } });
          return;
        }
        // The compatible editor shows all seven topics, Add for each topic,
        // and every saved message. A URL cannot grant this intended-tab token.
        await SecureStore.setItemAsync(STORAGE_KEYS.INTENDED_TAB, "plan");
        access.assertCurrent();
        router.replace({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true", messages: "true" } });
        return;
      }
      case "saved-messages":
        await SecureStore.setItemAsync(STORAGE_KEYS.INTENDED_TAB, "plan");
        access.assertCurrent();
        router.replace({ pathname: "/main", params: { tab: "faq", fromBasicPlan: "true" } });
        return;
      case "alert":
        if (await SecureStore.getItemAsync("emergency_plan_completed") !== "true") return;
        access.assertCurrent();
        router.replace({ pathname: "/main", params: { tab: "alert", fromBasicPlan: "true" } });
        return;
      case "faq":
      case "settings":
        router.replace({ pathname: "/main", params: { tab: destination, fromBasicPlan: "true" } });
    }
  };
  const guardedLeave = (destination: BasicPlanSourceDestination) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    void leave(destination).catch(() => { setError(true); }).finally(() => {
      pending.current = false;
      setBusy(false);
    });
  };
  return <>
    <Stack.Screen options={{ headerShown: false }} />
    {blocked ? <BasicPlanShell language={settings.language} step="owner" onBack={() => guardedLeave("introduction")}
      onNavigate={tab => guardedLeave(tab)} footer={<View style={{ gap: 8 }}>
        <ActionButton label={t("retry")} onPress={reload} disabled={busy} />
        <ActionButton label={t("savedMessages")} variant="text" disabled={busy} onPress={() => guardedLeave("saved-messages")} />
      </View>}>
      <Text accessibilityRole="header" className="mb-3 font-ready-bold text-ready-heading text-ready-ink">{t("draftBlockedTitle")}</Text>
      <Text className="mb-5 font-ready text-ready-body text-ready-ink">{t("draftBlockedBody")}</Text>
      {error && <Text accessibilityRole="alert" className="font-ready text-ready-body text-ready-error">{t("draftBlockedBody")}</Text>}
    </BasicPlanShell> : <OwnedSourceJourney key={result.status === "ready" ? `${result.record.revision}:${result.record.draft?.sessionId ?? "empty"}` : "empty"}
      record={result.status === "ready" ? result.record : null} onLeave={leave} />}
  </>;
}

function OwnedSourceJourney({ record, onLeave }: { record: BasicPlanRecord | null; onLeave: (destination: BasicPlanSourceDestination) => Promise<void> }) {
  const { access, reload, withNativeInteraction } = useBasicPlanAccess();
  const { settings } = useAppSettings();
  const { t } = usePageTranslation("basic-plan", settings.language);
  const [completionVerified, setCompletionVerified] = useState<"pending" | "valid" | "invalid" | "error">(record?.completion?.state === "complete" ? "pending" : "invalid");
  useEffect(() => {
    if (record?.completion?.state !== "complete") return;
    let active = true;
    void (async () => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      const valid = await verifyOwnedBasicPlanCompletion(access, record.revision);
      access.assertCurrent();
      if (active) setCompletionVerified(valid ? "valid" : "invalid");
    })().catch(() => { if (active) setCompletionVerified("error"); });
    return () => { active = false; };
  }, [access, record]);
  // A blank in-memory form is not a persisted session. Begin happens only after
  // Continue/Skip, or an explicit Back/tab exit with actual edited values.
  const [initialDraft] = useState(() => record?.draft ?? createEmptyBasicPlanDraft(generateSecureUUID(), record?.revision ?? 0));
  const begun = useRef<BasicPlanRecord | null>(null);
  const initialRevision = record?.draft ? record.revision : null;
  const persist = async (snapshot: BasicPlanDraft, expectedRevision: number | null) => {
    await assertBasicPlanSession(access);
    access.assertCurrent();
    if (expectedRevision !== null) return saveOwnedBasicPlanDraft(access, snapshot, expectedRevision);
    if (!begun.current) {
      const started = await beginOwnedBasicPlanDraft(access, initialDraft.sessionId);
      access.assertCurrent();
      // Another view may have started or edited the record while this blank
      // form was open. Never turn that into an implicit overwrite or fast-forward.
      if (!started.draft || started.draft.sessionId !== initialDraft.sessionId ||
          started.revision !== (record?.revision ?? 0) + 1 ||
          started.draft.sourceRevision !== initialDraft.sourceRevision) throw new BasicPlanDraftConflictError();
      begun.current = started;
    }
    return saveOwnedBasicPlanDraft(access, snapshot, begun.current.revision);
  };
  if (completionVerified === "pending" || completionVerified === "error") return <BasicPlanShell language={settings.language} step="heads-up"
    onNavigate={tab => { void onLeave(tab).catch(() => {}); }} footer={completionVerified === "error" ? <ActionButton label={t("retry")} onPress={reload} /> : undefined}>
    <Text accessibilityRole={completionVerified === "error" ? "alert" : undefined} className="font-ready text-ready-body text-ready-ink">
      {t(completionVerified === "error" ? "draftBlockedBody" : "loading")}
    </Text>
  </BasicPlanShell>;
  return <BasicPlanSourceJourney language={settings.language} initialDraft={initialDraft} initialRevision={initialRevision}
    initialCompletion={record?.completion?.state === "complete" ? completionVerified === "valid" ? record.completion : null : record?.completion ?? null}
    persist={persist} assertCurrent={access.assertCurrent} onLeave={onLeave} onReload={reload}
    publishPersonal={(draft, expectedRevision) => commitOwnedPersonalMessage(access, draft, expectedRevision, settings.language)}
    reloadPersonal={expectedRevision => reloadOwnedPersonalMessage(access, expectedRevision)}
    publishLegal={(draft, expectedRevision) => commitOwnedLegalMessage(access, draft, expectedRevision, settings.language)}
    reloadLegal={expectedRevision => reloadOwnedLegalMessage(access, expectedRevision)}
    commitSupport={async (draft, expectedRevision, mode) => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      return commitOwnedLegalSupport(access, draft, expectedRevision, mode);
    }}
    finalizePlan={async (draft, expectedRevision, review) => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      return commitOwnedBasicPlanCompletion(access, draft, expectedRevision, review);
    }}
    acknowledgeCompletion={async expectedRevision => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      return acknowledgeOwnedBasicPlanCompletion(access, expectedRevision);
    }}
    abandonCompletion={async expectedRevision => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      return clearOwnedPendingBasicPlanCompletion(access, expectedRevision);
    }}
    copyInvitation={async text => {
      await assertBasicPlanSession(access);
      access.assertCurrent();
      return withNativeInteraction(guard => copyBasicPlanInvitation(text, guard));
    }}
    requestLocation={() => withNativeInteraction(guard => checkLegalSupportLocation(guard, true))}
    verifyLocation={() => checkLegalSupportLocation(access.assertCurrent)}
    createContactId={generateSecureUUID}
    importContact={() => withNativeInteraction(guard => importPersonalContact(guard))} />;
}
