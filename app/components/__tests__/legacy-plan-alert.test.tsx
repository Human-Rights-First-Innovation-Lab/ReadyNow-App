import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as Location from "expo-location";

import AlertButton from "../AlertButton";
import { cancelAlert, fireAlert, stageAlert } from "../../services/alert-api";
import type { AlertPayload, PreparedAlert } from "../../services/alert-api";
import { loadEmergencyPlanData } from "../../utils/storage-utils";
import { sendIntakeToNilra } from "../../services/nilra-api";
import { ensureDeviceCredential } from "../../utils/device-credential";
import { createBasicPlanAccess, invalidateBasicPlanAccess } from "../../../lib/plan/basic-plan-access-fence";
import { beginOwnedBasicPlanDraft } from "../../../lib/plan/owned-basic-plan-store";
import { commitOwnedLegalSupport } from "../../../lib/plan/legal-support-store";
import { BASIC_PLAN_RECORD_POINTER_KEY } from "../../../lib/plan/basic-plan-record-storage";

// Keep storage, historical format transforms, authenticated encryption, and
// prepareAlert real. Only platform/context/auth/transport boundaries are mocked.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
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
  generateSecureBytes: (length: number) =>
    new Uint8Array(jest.requireActual("crypto").randomBytes(length)),
  generateSecureUUID: () => jest.requireActual("crypto").randomUUID(),
}));
jest.mock("../../services/alert-api", () => ({
  ...jest.requireActual("../../services/alert-api"),
  stageAlert: jest.fn(),
  fireAlert: jest.fn(),
  cancelAlert: jest.fn(),
}));
jest.mock("../../utils/device-credential", () => ({
  ensureDeviceCredential: jest.fn().mockResolvedValue(true),
  getDeviceCredential: jest.fn().mockResolvedValue("synthetic.credential"),
  clearDeviceCredential: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../../utils/auth-service", () => ({
  STORAGE_KEYS: {
    USER_INFO: "user_info",
    ONBOARDING_COMPLETED: "hasCompletedOnboarding",
  },
  clearLocalSession: jest.fn().mockResolvedValue(null),
  revokeRefreshTokenBestEffort: jest.fn(),
}));
jest.mock("../../utils/use-auth", () => ({
  useAuth: () => ({ checkAuthStatus: jest.fn().mockResolvedValue(false) }),
}));
jest.mock("../../utils/app-settings", () => ({
  useAppSettings: () => ({ settings: { language: "en" } }),
}));
jest.mock("../../translations", () => ({
  usePageTranslation: () => ({ t: (key: string) => key }),
}));
const mockShowAlertSentModal = jest.fn();
const mockShowNoticeModal = jest.fn();
jest.mock("../../context/ModalContext", () => ({
  useModal: () => ({
    showLoadingModal: jest.fn(),
    hideLoadingModal: jest.fn(),
    updateLoadingMessage: jest.fn(),
    showAlertSentModal: mockShowAlertSentModal,
    showNoticeModal: mockShowNoticeModal,
  }),
}));
jest.mock("../../services/nilra-api", () => ({ sendIntakeToNilra: jest.fn() }));
jest.mock("@sentry/react-native", () => ({
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: jest.fn() }),
}));
// The Twilio-only database dependency is never called by its pure helpers.
jest.mock("mysql2/promise", () => ({ createPool: jest.fn() }), { virtual: true });

const { decryptPayload, expand } = jest.requireActual("../../../twilio/functions/alert").__test;

const ownerPhone = "+12025550100";
const legalBody = "Necesito ayuda legal.\n제 위치를 확인해 주세요 🚨";
const personalBody = "Please call my family — gracias, أمينة.";
const otherBody = "Bring my medication.\nDo not include recipient names.";

// These are independently authored historical records, not values produced by
// the current transform/save functions under test. All identities are synthetic.
const flatLegacyPlan = {
  messages: [
    {
      id: "legacy-legal",
      topic: "Apoyo Legal",
      message: legalBody,
      contacts: [
        { id: "lawyer", name: "Abogada 김", phoneNumber: " (202) 555-0101 " },
        { id: "blank-phone", name: "Must not receive", phoneNumber: " \t " },
        { id: "second-lawyer", name: " ", phoneNumber: "+12025550105" },
      ],
    },
    {
      id: "legacy-personal",
      topic: "Personal Emergency",
      message: personalBody,
      contacts: [{ id: "family", name: "أمينة", phoneNumber: "+12025550102" }],
    },
    {
      id: "legacy-other",
      topic: "Other",
      message: otherBody,
      contacts: [{ id: "neighbor", name: "Private name", phoneNumber: "202.555.0103" }],
    },
    {
      id: "empty-message",
      topic: "Other",
      message: "",
      contacts: [{ id: "unused", name: "Unused", phoneNumber: "+12025550104" }],
    },
    {
      id: "no-recipients",
      topic: "Pet Care",
      message: "No recipient selected yet",
      contacts: [{ id: "empty", name: "Empty", phoneNumber: "" }],
    },
  ],
};

const phoneKeyedLegacyPlan = {
  [ownerPhone]: {
    language: "es",
    lawyerInfo: {
      messages: [{
        id: "legacy-legal",
        message: legalBody,
        contacts: [
          { id: "lawyer", contactName: "Abogada 김", contactNumber: " (202) 555-0101 " },
          { id: "blank-phone", contactName: "Must not receive", contactNumber: " \t " },
          { id: "second-lawyer", contactName: " ", contactNumber: "+12025550105" },
        ],
      }],
    },
    basicEmergencyInfo: {
      messages: [{
        id: "legacy-personal",
        message: personalBody,
        contacts: [{ id: "family", contactName: "أمينة", contactNumber: "+12025550102" }],
      }],
    },
    topics: [{
      Other: { messages: [{
        id: "legacy-other",
        message: otherBody,
        contacts: [{ id: "neighbor", contactName: "Private name", contactNumber: "202.555.0103" }],
      }] },
    }],
  },
};

const expectedPayload: AlertPayload = {
  v: 1,
  groups: [
    {
      body: legalBody,
      to: [" (202) 555-0101 ", "+12025550105"],
      names: ["Abogada 김"],
    },
    { body: personalBody, to: ["+12025550102"], names: ["أمينة"] },
    { body: otherBody, to: ["202.555.0103"], names: [] },
  ],
};

const optOut = "\n\nReply STOP to opt out of future alerts.";
const expectedMessages = [
  {
    to: "+12025550101",
    body: `${legalBody}\n\nThis message is sent to following people: Abogada 김${optOut}`,
  },
  {
    to: "+12025550105",
    body: `${legalBody}\n\nThis message is sent to following people: Abogada 김${optOut}`,
  },
  {
    to: "+12025550102",
    body: `${personalBody}\n\nThis message is sent to following people: أمينة${optOut}`,
  },
  { to: "+12025550103", body: `${otherBody}${optOut}` },
];

const decodePrepared = (prepared: PreparedAlert): AlertPayload =>
  decryptPayload(prepared.ciphertext, prepared.key, prepared.planHash);

describe("Legacy saved plan to current alert compatibility", () => {
  const records = new Map<string, string>();
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    records.clear();
    invalidateBasicPlanAccess();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(
      async (key: string) => records.get(key) ?? null
    );
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => { records.set(key, value); }
    );
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(
      async (key: string) => { records.delete(key); }
    );
    (stageAlert as jest.Mock).mockImplementation(async (prepared: PreparedAlert) => {
      prepared.staged = true;
      return true;
    });
    (fireAlert as jest.Mock).mockResolvedValue({ ok: true, created: 4, deduped: 0 });
    (cancelAlert as jest.Mock).mockResolvedValue(undefined);
    jest.mocked(sendIntakeToNilra).mockResolvedValue({ success: true });
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: "granted" } as Location.LocationPermissionResponse);
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: "granted" } as Location.LocationPermissionResponse);
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({ coords: { latitude: 10, longitude: 20, accuracy: 1 }, timestamp: 1 } as Location.LocationObject);
    jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
    global.fetch = jest.fn(() => {
      throw new Error("Network is forbidden in legacy compatibility tests");
    });
  });

  afterEach(() => {
    // Stop the component before clearing timers; running pending countdowns
    // during teardown would invoke the send handler after Jest is finished.
    cleanup();
    jest.clearAllTimers();
    jest.useRealTimers();
    expect(global.fetch).not.toHaveBeenCalled();
    global.fetch = originalFetch;
  });

  const beginCountdown = async (expectedStages = 1) => {
    const screen = render(<AlertButton onPress={jest.fn()} />);
    fireEvent(screen.getByText("sendAlert"), "pressIn");
    await act(async () => {
      jest.advanceTimersByTime(1500);
    });
    expect(stageAlert).toHaveBeenCalledTimes(expectedStages);
    return screen;
  };

  const completeCountdown = async () => {
    await beginCountdown();
    for (let tick = 0; tick < 3; tick++) await act(async () => { jest.advanceTimersByTime(1000); });
    await act(async () => { jest.advanceTimersByTime(100); });
  };
  it("keeps the real practice button isolated from credentials, plan reads, referrals, alert transport and wipes", async () => {
    records.set("emergency_plan_completed", "true");
    records.set("additionalLegalHelp", JSON.stringify({ firstName: "Synthetic", enableLocationSharing: true }));
    const before = [...records.entries()];
    const onComplete = jest.fn();
    const screen = render(<AlertButton onPress={onComplete} isDemoMode />);
    expect(ensureDeviceCredential).not.toHaveBeenCalled();
    fireEvent(screen.getByText("sendAlert"), "pressIn");
    await act(async () => { jest.advanceTimersByTime(1500); });
    for (let tick = 0; tick < 3; tick++) await act(async () => { jest.advanceTimersByTime(1000); });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(stageAlert).not.toHaveBeenCalled();
    expect(fireAlert).not.toHaveBeenCalled();
    expect(cancelAlert).not.toHaveBeenCalled();
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    expect([...records.entries()]).toEqual(before);
    expect(mockShowAlertSentModal).not.toHaveBeenCalled();
  });
  const prepareSupport = async () => {
    const access = createBasicPlanAccess("auth0|synthetic-support");
    const initial = await beginOwnedBasicPlanDraft(access, "support-session");
    const draft = initial.draft!;
    draft.values.owner.firstName = "Synthetic"; draft.values.owner.lastName = "Owner"; draft.values.owner.hasANumber = "no";
    draft.values.legal.hasLawyer = "no"; draft.values.legal.supportDecision = "accepted";
    draft.values.legal.intake = { countryOfBirth: "United States", dateOfBirth: "1990-01-15", email: "synthetic@example.org",
      emergencyContact: { contactId: "support-contact", name: "Synthetic Contact", phoneNumber: "+12025550101", relationship: "Family" },
      locationPermission: "yes", locationAuthorization: "granted" };
    for (const step of ["owner", "a-number", "legal-choice", "legal-offer", "legal-intake"] as const) draft.stepStatus[step] = "answered";
    draft.currentStep = "legal-intake";
    records.set("user_info", JSON.stringify({ isAuthenticated: true, userId: access.accountId, phone: ownerPhone }));
    records.set("emergency_plan_data", JSON.stringify(flatLegacyPlan));
    return { access, draft, revision: initial.revision };
  };

  it("stages a migrated flat legacy plan without requiring owner/profile fields", async () => {
    records.set("emergency_plan_data", JSON.stringify(flatLegacyPlan));

    const screen = await beginCountdown();
    const prepared = (stageAlert as jest.Mock).mock.calls[0][0] as PreparedAlert;
    const payload = decodePrepared(prepared);

    expect(payload).toEqual(expectedPayload);
    expect(expand(payload, null)).toEqual(expectedMessages);
    expect(records.get("emergency_data_format_version")).toBe("5");
    expect(records.has("user_phone_number")).toBe(false);
    expect(await loadEmergencyPlanData()).toEqual({
      messages: flatLegacyPlan.messages.map((message) => ({
        ...message,
        topic: message.id === "legacy-legal" ? "Legal Support" : message.topic,
      })),
    });

    fireEvent.press(screen.getByText("cancelAlert"));
    await act(async () => {});
    expect(cancelAlert).toHaveBeenCalledWith(prepared);
    expect(fireAlert).not.toHaveBeenCalled();
  });

  it("composes a historical phone-keyed plan through the actual staging path", async () => {
    records.set("user_phone_number", ownerPhone);
    records.set("emergency_data_format_version", "3");
    records.set("emergency_plan_data", JSON.stringify(phoneKeyedLegacyPlan));

    const screen = await beginCountdown();
    const prepared = (stageAlert as jest.Mock).mock.calls[0][0] as PreparedAlert;
    const payload = decodePrepared(prepared);

    expect(payload).toEqual(expectedPayload);
    expect(expand(payload, null)).toEqual(expectedMessages);
    expect(records.get("emergency_data_format_version")).toBe("5");
    fireEvent.press(screen.getByText("cancelAlert"));
    await act(async () => {});
    expect(fireAlert).not.toHaveBeenCalled();
  });

  it.each(["accepted", "unavailable", "throws"])("fires the compatible payload when staging is %s", async staging => {
    records.set("user_phone_number", ownerPhone);
    records.set("emergency_data_format_version", "3");
    records.set("emergency_plan_data", JSON.stringify(phoneKeyedLegacyPlan));
    if (staging === "throws") {
      (stageAlert as jest.Mock).mockRejectedValueOnce(new Error("offline stage"));
    } else if (staging === "unavailable") {
      (stageAlert as jest.Mock).mockResolvedValueOnce(false);
    }

    await beginCountdown();
    // Render each countdown tick separately: its interval callback uses React's
    // previous state, and the final tick invokes the send handler.
    for (let tick = 0; tick < 3; tick++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    expect(fireAlert).toHaveBeenCalledTimes(1);
    const prepared = (fireAlert as jest.Mock).mock.calls[0][0] as PreparedAlert;
    const staged = (stageAlert as jest.Mock).mock.calls[0][0] as PreparedAlert;
    const payload = decodePrepared(prepared);
    // A failed upload retains the prepared blob for inline handoff; a thrown
    // preparation/staging error exercises the separate mapping in the fire path.
    if (staging === "throws") expect(prepared).not.toBe(staged);
    else expect(prepared).toBe(staged);
    expect(prepared.planHash).toBe(staged.planHash);
    expect(prepared.staged).toBe(staging === "accepted");
    expect(payload).toEqual(expectedPayload);
    expect(expand(payload, null)).toEqual(expectedMessages);
    expect(fireAlert).toHaveBeenCalledWith(prepared, null);
  });

  it("reports failed delivery for an unreadable saved plan while retaining the post-attempt wipe policy", async () => {
    records.set("emergency_plan_data", "malformed legacy JSON");
    const consoleSpy = jest.spyOn(console, "error").mockImplementation();
    try {
      await beginCountdown(0);
      // Failed staging must not wipe the source before the countdown finishes.
      expect(records.has("emergency_plan_data")).toBe(true);
      for (let tick = 0; tick < 3; tick++) {
        await act(async () => { jest.advanceTimersByTime(1000); });
      }
      await act(async () => { jest.advanceTimersByTime(100); });
      await act(async () => { jest.advanceTimersByTime(1); });

      expect(stageAlert).not.toHaveBeenCalled();
      expect(fireAlert).not.toHaveBeenCalled();
      expect(mockShowAlertSentModal).not.toHaveBeenCalled();
      expect(mockShowNoticeModal).toHaveBeenCalledWith("deliveryFailed", expect.any(Function));
      expect(records.has("emergency_plan_data")).toBe(false);
      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("emergency_plan_data");
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it.each(["declined", "has-lawyer", "incomplete"])("P6 %s suppresses stale referral and coordinates while legacy saved messages still send", async decision => {
    const { access, draft, revision } = await prepareSupport();
    records.set("additionalLegalHelp", JSON.stringify({ firstName: "Stale legacy intake", enableLocationSharing: true, location: { latitude: 99, longitude: 88 } }));
    if (decision === "has-lawyer") {
      draft.values.legal.hasLawyer = "yes";
      draft.values.legal.lawyer = { firstName: "Counsel", lastName: "Example", phoneNumber: "+12025550102", practice: "" };
    } else if (decision === "declined") draft.values.legal.supportDecision = "declined";
    await commitOwnedLegalSupport(access, draft, revision, decision === "has-lawyer" ? "branch" : "offer");
    await completeCountdown();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(fireAlert).toHaveBeenCalledTimes(1);
    expect(fireAlert).toHaveBeenCalledWith(expect.any(Object), null);
    expect(decodePrepared(jest.mocked(fireAlert).mock.calls[0][0])).toEqual(expectedPayload);
  });

  it("P6 accepted intake obtains alert-time coordinates without copying intake into legacy plaintext storage", async () => {
    const { access, draft, revision } = await prepareSupport();
    await commitOwnedLegalSupport(access, draft, revision, "intake");
    jest.mocked(SecureStore.setItemAsync).mockClear();
    await completeCountdown();
    expect(Location.getCurrentPositionAsync).toHaveBeenCalled();
    expect(sendIntakeToNilra).toHaveBeenCalledWith(expect.objectContaining({ firstName: "Synthetic", enableLocationSharing: true,
      canHRFContact: false, emergencyContactPhone: "2025550101", emergencyContactEmail: "synthetic@example.org",
      location: expect.objectContaining({ latitude: 10, longitude: 20 }) }), access.accountId, undefined, "en");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith("additionalLegalHelp", expect.anything());
    expect(fireAlert).toHaveBeenCalledWith(expect.any(Object), { lat: 10, lng: 20 });
    expect(decodePrepared(jest.mocked(fireAlert).mock.calls[0][0])).toEqual(expectedPayload);
  });

  it("a permission revoked after setup keeps saved-message delivery available without claiming coordinates", async () => {
    const { access, draft, revision } = await prepareSupport();
    await commitOwnedLegalSupport(access, draft, revision, "intake");
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: "denied" } as Location.LocationPermissionResponse);
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: "denied" } as Location.LocationPermissionResponse);
    await completeCountdown();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(fireAlert).toHaveBeenCalledWith(expect.any(Object), null);
  });

  it("a withdrawal while the alert checks OS permission prevents coordinate retrieval and optional referral", async () => {
    const { access, draft, revision } = await prepareSupport();
    const saved = await commitOwnedLegalSupport(access, draft, revision, "intake");
    let resolve!: (result: Location.LocationPermissionResponse) => void;
    jest.mocked(Location.getForegroundPermissionsAsync).mockImplementation(() => new Promise(done => { resolve = done; }));
    await completeCountdown();
    expect(Location.getForegroundPermissionsAsync).toHaveBeenCalled();
    const changed = JSON.parse(JSON.stringify(saved.draft!)); changed.values.legal.supportDecision = "declined";
    await commitOwnedLegalSupport(access, changed, saved.revision, "offer");
    await act(async () => { resolve({ status: "granted" } as Location.LocationPermissionResponse); });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(sendIntakeToNilra).not.toHaveBeenCalled();
    expect(fireAlert).toHaveBeenCalledWith(expect.any(Object), null);
  });

  it("an unreadable P6 record suppresses optional data without blocking valid legacy messages", async () => {
    const { access, draft, revision } = await prepareSupport(); await commitOwnedLegalSupport(access, draft, revision, "intake");
    records.set(BASIC_PLAN_RECORD_POINTER_KEY, "invalid commit pointer");
    records.set("additionalLegalHelp", JSON.stringify({ enableLocationSharing: true, location: { latitude: 99, longitude: 88 } }));
    await completeCountdown();
    expect(sendIntakeToNilra).not.toHaveBeenCalled(); expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(fireAlert).toHaveBeenCalledWith(expect.any(Object), null);
    expect(decodePrepared(jest.mocked(fireAlert).mock.calls[0][0])).toEqual(expectedPayload);
  });
});
