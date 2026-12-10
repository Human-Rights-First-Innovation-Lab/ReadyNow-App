import React from "react";
import { act, cleanupAsync, fireEvent, render } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as Location from "expo-location";

import AlertButton from "../AlertButton";
import { cancelAlert, fireAlert, stageAlert, type AlertPayload, type PreparedAlert } from "../../services/alert-api";
import { sendIntakeToNilra } from "../../services/nilra-api";
import { getCurrentUser, getNativeSessionIdentity, isAuthenticated } from "../../utils/auth-service";
import { clearDeviceCredential } from "../../utils/device-credential";
import { loadEmergencyPlanData } from "../../utils/storage-utils";
import { createBasicPlanAccess, invalidateBasicPlanAccess } from "../../../lib/plan/basic-plan-access-fence";
import { beginOwnedBasicPlanDraft, loadOwnedBasicPlanDraft, saveOwnedBasicPlanDraft } from "../../../lib/plan/owned-basic-plan-store";
import { commitOwnedPersonalMessage } from "../../../lib/plan/personal-message-store";
import { commitOwnedLegalMessage } from "../../../lib/plan/legal-message-store";
import { commitOwnedLegalSupport } from "../../../lib/plan/legal-support-store";
import { getLegalLawyerRecipient } from "../../../lib/plan/basic-plan-legal";
import { getBasicPlanPermissionReview } from "../../../lib/plan/basic-plan-completion";
import { commitOwnedBasicPlanCompletion } from "../../../lib/plan/basic-plan-completion-store";
import { BASIC_PLAN_RECORD_POINTER_KEY } from "../../../lib/plan/basic-plan-record-storage";

// Run the real repositories, recoverable record, AEAD, AlertButton composition,
// and service-side decrypt/expand together. Only OS/auth and outbound transport
// are replaced. Every identity and recipient is synthetic; network is forbidden.
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({}));
jest.mock("expo-location", () => ({
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  Accuracy: { Balanced: 3, Highest: 6 },
  getForegroundPermissionsAsync: jest.fn(), requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(), getBackgroundPermissionsAsync: jest.fn(), getCurrentPositionAsync: jest.fn(),
}));
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA256" },
  digestStringAsync: async (_algorithm: string, value: string) =>
    jest.requireActual("crypto").createHash("sha256").update(value).digest("hex"),
}));
jest.mock("../../utils/secureRandom", () => ({
  generateSecureBytes: (length: number) => new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
  generateSecureUUID: () => jest.requireActual("crypto").randomUUID(),
}));
jest.mock("../../services/alert-api", () => ({
  ...jest.requireActual("../../services/alert-api"), stageAlert: jest.fn(), fireAlert: jest.fn(), cancelAlert: jest.fn(),
}));
jest.mock("../../utils/device-credential", () => ({
  ensureDeviceCredential: jest.fn().mockResolvedValue(true),
  getDeviceCredential: jest.fn().mockResolvedValue("synthetic-existing-device-credential"), clearDeviceCredential: jest.fn(),
}));
jest.mock("../../utils/auth-service", () => ({
  STORAGE_KEYS: { USER_INFO: "user_info", ONBOARDING_COMPLETED: "hasCompletedOnboarding" },
  getCurrentUser: jest.fn(), getNativeSessionIdentity: jest.fn(), isAuthenticated: jest.fn(),
  clearLocalSession: jest.fn().mockResolvedValue(null), revokeRefreshTokenBestEffort: jest.fn(),
}));
jest.mock("../../utils/use-auth", () => ({ useAuth: () => ({ checkAuthStatus: jest.fn().mockResolvedValue(false) }) }));
jest.mock("../../utils/app-settings", () => ({ useAppSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../../translations", () => ({ usePageTranslation: () => ({ t: (key: string) => key }) }));
const mockShowAlertSentModal = jest.fn();
jest.mock("../../context/ModalContext", () => ({ useModal: () => ({
  showLoadingModal: jest.fn(), hideLoadingModal: jest.fn(), updateLoadingMessage: jest.fn(),
  showAlertSentModal: mockShowAlertSentModal, showNoticeModal: jest.fn(),
}) }));
jest.mock("../../services/nilra-api", () => ({ sendIntakeToNilra: jest.fn() }));
jest.mock("@sentry/react-native", () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("@react-navigation/native", () => ({ ...jest.requireActual("@react-navigation/native"), useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock("mysql2/promise", () => ({ createPool: jest.fn() }), { virtual: true });

const { decryptPayload, expand } = jest.requireActual("../../../twilio/functions/alert").__test;
const ACCOUNT = "auth0|synthetic-p8-acceptance";
const PHONE = "+12025550100";
const PLAN = "emergency_plan_data";
const personalText = "  Published personal exactly\nأمينة / 김 🚨\n";
const legalText = "Published legal exactly — keep punctuation.\n新しい行";
const legacyMessages = [
  { id: "legacy-personal-1", topic: "Personal Emergency", message: "First legacy personal", contacts: [{ id: "old-a", name: "Old Family", phoneNumber: "+12025550110" }] },
  { id: "legacy-personal-2", topic: "Personal Emergency", message: "Second legacy personal", contacts: [{ id: "old-b", name: "Old Friend", phoneNumber: "+12025550111" }] },
  { id: "legacy-legal", topic: "Legal Support", message: "Legacy legal remains active", contacts: [{ id: "old-lawyer", name: "Old Lawyer", phoneNumber: "+12025550112" }] },
  { id: "legacy-child", topic: "Child / Family Care", message: "Pick up my child at the side entrance.\nKeep this note exactly.", contacts: [{ id: "old-child", name: "Old Caregiver", phoneNumber: "+12025550115" }] },
  { id: "legacy-elder", topic: "Elderly Dependent Care", message: "Check my parent's meals — gracias.", contacts: [{ id: "old-elder", name: "Old Elder Helper", phoneNumber: "+12025550116" }] },
  { id: "legacy-pet", topic: "Pet Care", message: "Feed the cat", contacts: [{ id: "old-pet", name: "Old Neighbor", phoneNumber: "+12025550113" }] },
  { id: "legacy-work", topic: "Work Absences", message: "Notify my supervisor of my absence.", contacts: [{ id: "old-work", name: "Old Supervisor", phoneNumber: "+12025550117" }] },
  { id: "legacy-other", topic: "Other", message: "Other exact prose", contacts: [{ id: "old-other", name: "Hide this name", phoneNumber: "+12025550114" }] },
];
const legacyGroups = legacyMessages.map(message => ({ body: message.message, to: message.contacts.map(contact => contact.phoneNumber),
  names: message.topic === "Other" ? [] : message.contacts.map(contact => contact.name) }));
const personalGroup = { body: personalText, to: ["+12025550101"], names: ["Reviewed Family"] };
const legalGroup = { body: legalText, to: ["+12025550102"], names: ["Counsel Example"] };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const records = new Map<string, string>();
const writeNative = async (key: string, value: string) => { records.set(key, value); };
const decode = (prepared: PreparedAlert): AlertPayload => decryptPayload(prepared.ciphertext, prepared.key, prepared.planHash);

const seedLegacy = () => {
  // Independently authored released format 3: all seven supported topics and
  // multiple Personal messages. This deliberately avoids the current writer.
  records.set("user_phone_number", PHONE);
  records.set("emergency_data_format_version", "3");
  records.set("emergency_plan_completed", "true");
  records.set("device-alert-credential", "synthetic-existing-device-credential");
  records.set("user_info", JSON.stringify({ isAuthenticated: true, userId: ACCOUNT, phone: PHONE }));
  const released = (message: typeof legacyMessages[number]) => ({ id: message.id, message: message.message,
    contacts: message.contacts.map(contact => ({ id: contact.id, contactName: contact.name, contactNumber: contact.phoneNumber })) });
  records.set(PLAN, JSON.stringify({ [PHONE]: {
    language: "ar",
    basicEmergencyInfo: { messages: legacyMessages.filter(message => message.topic === "Personal Emergency").map(released) },
    lawyerInfo: { messages: legacyMessages.filter(message => message.topic === "Legal Support").map(released) },
    topics: legacyMessages.filter(message => !["Personal Emergency", "Legal Support"].includes(message.topic))
      .map(message => ({ [message.topic]: { messages: [released(message)] } })),
  } }));
};

const publishPlan = async (branch: "lawyer" | "declined" | "accepted") => {
  seedLegacy();
  const access = createBasicPlanAccess(ACCOUNT);
  let record = await beginOwnedBasicPlanDraft(access, "synthetic-p8/session");
  const draft = record.draft!;
  draft.values.owner.firstName = "Synthetic"; draft.values.owner.lastName = "Owner";
  draft.stepStatus.owner = "answered";
  for (const step of ["a-number", "documents", "medications", "doctor", "medical-needs"] as const) draft.stepStatus[step] = "skipped";
  draft.currentStep = "personal-message";
  draft.messageDrafts.personal = { generatedText: "Generated fallback is not sent", customText: personalText,
    recipients: [{ contactId: "reviewed-person", name: "Reviewed Family", phoneNumber: "+12025550101", relationship: "Family" }] };
  record = await commitOwnedPersonalMessage(access, draft, record.revision, "en");
  record.draft!.values.legal.hasLawyer = branch === "lawyer" ? "yes" : "unknown";
  record.draft!.stepStatus["legal-choice"] = "answered";
  if (branch === "lawyer") {
    record.draft!.values.legal.lawyer = { firstName: "Counsel", lastName: "Example", phoneNumber: "+12025550102", practice: "Synthetic practice" };
    record.draft!.stepStatus["lawyer-details"] = "answered";
  }
  record = await commitOwnedLegalSupport(access, record.draft!, record.revision, "branch");
  if (branch === "lawyer") {
    record.draft!.values.legal.sharedContact = { contactId: "content-only", name: "Content Only", phoneNumber: "+12025550109", relationship: "Sibling" };
    record.draft!.stepStatus["share-contact"] = "answered";
    record.draft!.currentStep = "legal-message";
    record.draft!.messageDrafts.legal = { generatedText: "Legal generated fallback is not sent", customText: legalText, recipients: [getLegalLawyerRecipient(record.draft!)] };
    record = await commitOwnedLegalMessage(access, record.draft!, record.revision, "en");
  } else {
    record.draft!.values.legal.supportDecision = branch;
    record.draft!.stepStatus["legal-offer"] = "answered";
    record = await commitOwnedLegalSupport(access, record.draft!, record.revision, "offer");
    if (branch === "accepted") {
      record.draft!.values.legal.intake = { countryOfBirth: "Synthetic Country", dateOfBirth: "1990-01-15", email: "synthetic@example.invalid",
        emergencyContact: { contactId: "intake-only", name: "Intake Only", phoneNumber: "+12025550108", relationship: "Sibling" },
        locationPermission: "yes", locationAuthorization: "granted" };
      record.draft!.stepStatus["legal-intake"] = "answered"; record.draft!.currentStep = "legal-intake";
      record = await commitOwnedLegalSupport(access, record.draft!, record.revision, "intake");
    }
  }
  record.draft!.currentStep = "heads-up";
  record = await saveOwnedBasicPlanDraft(access, record.draft!, record.revision);
  const review = getBasicPlanPermissionReview(record.draft!);
  record = await commitOwnedBasicPlanCompletion(access, record.draft!, record.revision, review);
  return { access, record };
};

const stage = async (expected: AlertPayload["groups"]) => {
  const before = jest.mocked(stageAlert).mock.calls.length;
  const screen = render(<AlertButton onPress={jest.fn()} />);
  fireEvent(screen.getByText("sendAlert"), "pressIn");
  await act(async () => { jest.advanceTimersByTime(1500); });
  expect(stageAlert).toHaveBeenCalledTimes(before + 1);
  const prepared = jest.mocked(stageAlert).mock.calls[before][0];
  const payload = decode(prepared);
  expect(payload.v).toBe(1);
  expect(payload.groups).toHaveLength(expected.length);
  expect(payload.groups).toEqual(expect.arrayContaining(expected));
  // Exercise the same released service consumer as the old-client contract,
  // including names/privacy, number normalization and one opt-out per SMS.
  const expectedMessages = expected.flatMap(group => group.to.map(to => ({
    to, body: `${group.body}${group.names.length ? `\n\nThis message is sent to following people: ${group.names.join(", ")}` : ""}\n\nReply STOP to opt out of future alerts.`,
  })));
  const expanded = expand(payload, null);
  expect(expanded).toHaveLength(expectedMessages.length);
  expect(expanded).toEqual(expect.arrayContaining(expectedMessages));
  return { screen, prepared };
};
const cancel = async (fixture: Awaited<ReturnType<typeof stage>>) => {
  fireEvent.press(fixture.screen.getByText("cancelAlert"));
  await act(async () => {});
  expect(cancelAlert).toHaveBeenCalledWith(fixture.prepared);
  expect(fireAlert).not.toHaveBeenCalled();
  await fixture.screen.unmountAsync();
};
const finishCountdown = async () => {
  for (let tick = 0; tick < 3; tick++) await act(async () => { jest.advanceTimersByTime(1000); });
  await act(async () => { jest.advanceTimersByTime(100); });
  await act(async () => { jest.advanceTimersByTime(1); });
};

describe("P8 published Basic messages to released alert consumer", () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.clearAllMocks(); jest.useFakeTimers(); records.clear(); invalidateBasicPlanAccess();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => records.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { records.delete(key); });
    jest.mocked(getCurrentUser).mockResolvedValue({ phone: PHONE, userId: ACCOUNT, isAuthenticated: true });
    jest.mocked(getNativeSessionIdentity).mockResolvedValue({ accessToken: "synthetic-access", subject: ACCOUNT });
    jest.mocked(isAuthenticated).mockResolvedValue(true);
    jest.mocked(clearDeviceCredential).mockImplementation(async () => { records.delete("device-alert-credential"); });
    jest.mocked(stageAlert).mockImplementation(async prepared => { prepared.staged = true; return true; });
    jest.mocked(fireAlert).mockImplementation(async prepared => ({ ok: true,
      created: decode(prepared).groups.reduce((count, group) => count + group.to.length, 0), deduped: 0 }));
    jest.mocked(cancelAlert).mockResolvedValue(undefined);
    jest.mocked(sendIntakeToNilra).mockResolvedValue({ success: true });
    global.fetch = jest.fn(() => { throw new Error("Network is forbidden in P8 acceptance tests"); });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await cleanupAsync(); jest.clearAllTimers(); jest.useRealTimers(); jest.restoreAllMocks();
    expect(global.fetch).not.toHaveBeenCalled(); global.fetch = originalFetch;
  });

  it.each(["lawyer", "declined", "accepted"] as const)("sends exact published %s outputs and all legacy topics after completion, ignoring draft-only edits", async branch => {
    const { access, record } = await publishPlan(branch);
    expect(record.completion).toMatchObject({ state: "complete", legacyAlreadyCompleted: true });
    expect(records.get("emergency_plan_completed")).toBe("true");
    // A persisted incomplete questionnaire is still not a sendable message.
    // Address-book/intake changes cannot become implicitly selected recipients.
    record.draft!.currentStep = "owner"; record.draft!.values.owner.firstName = "";
    record.draft!.messageDrafts.personal!.customText = "UNPUBLISHED PERSONAL";
    record.draft!.messageDrafts.personal!.recipients = [{ contactId: "draft-only", name: "Draft Only", phoneNumber: "+12025550119", relationship: "" }];
    if (record.draft!.messageDrafts.legal) record.draft!.messageDrafts.legal.customText = "UNPUBLISHED LEGAL";
    if (branch === "accepted") {
      record.draft!.values.legal.intake.emergencyContact = { contactId: "unreviewed-intake", name: "Unreviewed Intake", phoneNumber: "+12025550118", relationship: "Friend" };
      record.draft!.stepStatus["legal-intake"] = "unanswered";
    }
    const edited = await saveOwnedBasicPlanDraft(access, record.draft!, record.revision);
    expect(edited.completion!.state).toBe("invalidated");
    expect(records.get("emergency_plan_completed")).toBe("true");
    const groups = [...legacyGroups, personalGroup, ...(branch === "lawyer" ? [legalGroup] : [])];
    const first = await stage(groups);
    await cancel(first);
    expect(records.has("device-alert-credential")).toBe(true);
    // Retry the actual countdown after cancellation; the same canonical bodies
    // and reviewed recipients reach fire, regardless of new completion state.
    const retried = await stage(groups);
    await finishCountdown();
    expect(fireAlert).toHaveBeenCalledWith(retried.prepared, null);
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(mockShowAlertSentModal).toHaveBeenCalledTimes(1);
    expect(clearDeviceCredential).toHaveBeenCalledTimes(1);
    expect(records.has(PLAN)).toBe(false);
    expect(records.has("device-alert-credential")).toBe(false);
    expect([...records.keys()].some(key => key.startsWith("basic_plan_record_"))).toBe(false);
    // Neither a retained completed record nor an old view may resurrect data.
    await expect(saveOwnedBasicPlanDraft(access, edited.draft!, edited.revision)).rejects.toThrow();
    expect(records.has(PLAN)).toBe(false);
  });

  it.each(["canonical", "finalization"] as const)("stages only the actual compatible value during %s interruption, then retries one stable message", async boundary => {
    const { access, record } = await publishPlan("lawyer");
    const reviewed = clone(record.draft!);
    reviewed.currentStep = "personal-message";
    reviewed.messageDrafts.personal!.customText = "Exact republished personal\nإعادة";
    let pointers = 0; let failed = false;
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === BASIC_PLAN_RECORD_POINTER_KEY) pointers++;
      if (!failed && ((boundary === "canonical" && (key === PLAN || /^emergency_data_chunk_\d+$/.test(key))) || (boundary === "finalization" && key === BASIC_PLAN_RECORD_POINTER_KEY && pointers === 2))) {
        failed = true; throw new Error("Simulated process loss at native durable boundary");
      }
      await writeNative(key, value);
    });
    await expect(commitOwnedPersonalMessage(access, reviewed, record.revision)).rejects.toThrow();
    expect(failed).toBe(true);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    // Resume is read-only; pending review does not block saved-message staging.
    invalidateBasicPlanAccess();
    const resumedAccess = createBasicPlanAccess(ACCOUNT);
    const loaded = await loadOwnedBasicPlanDraft(resumedAccess);
    if (loaded.status !== "ready" || !loaded.record.draft) throw new Error("Expected recoverable pending draft");
    expect(loaded.record.draft.messageDrafts.personal!.publication!.pending).not.toBeNull();
    expect(loaded.record.completion!.state).toBe("invalidated");
    const afterGroup = { ...personalGroup, body: reviewed.messageDrafts.personal!.customText! };
    await cancel(await stage([...legacyGroups, boundary === "canonical" ? personalGroup : afterGroup, legalGroup]));
    const recovered = await commitOwnedPersonalMessage(resumedAccess, loaded.record.draft, loaded.record.revision);
    expect(recovered.draft!.messageDrafts.personal!.publication!.pending).toBeNull();
    expect((await loadEmergencyPlanData()).messages.filter(message => message.id.startsWith("basic-personal:"))).toHaveLength(1);
    await cancel(await stage([...legacyGroups, afterGroup, legalGroup]));
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(records.has("device-alert-credential")).toBe(true);
  });

  it("saved consent withdrawal suppresses stale plaintext referral data while published messages stay sendable", async () => {
    const { access, record } = await publishPlan("accepted");
    records.set("additionalLegalHelp", JSON.stringify({ enableLocationSharing: true, firstName: "STALE plaintext intake", location: { latitude: 99, longitude: 88 } }));
    record.draft!.values.legal.supportDecision = "declined";
    const withdrawn = await commitOwnedLegalSupport(access, record.draft!, record.revision, "offer");
    expect(withdrawn.legalSupportEligibility).toMatchObject({ state: "disabled", reason: "declined" });
    expect(withdrawn.completion!.state).toBe("invalidated");
    const staged = await stage([...legacyGroups, personalGroup]);
    await finishCountdown();
    expect(fireAlert).toHaveBeenCalledWith(staged.prepared, null);
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(records.has("additionalLegalHelp")).toBe(false);
  });
});
