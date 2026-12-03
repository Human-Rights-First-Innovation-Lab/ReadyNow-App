import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";

import AlertButton from "../AlertButton";
import { cancelAlert, fireAlert, stageAlert } from "../../services/alert-api";
import type { AlertPayload, PreparedAlert } from "../../services/alert-api";
import { loadEmergencyPlanData } from "../../utils/storage-utils";

// Keep storage, historical format transforms, authenticated encryption, and
// prepareAlert real. Only platform/context/auth/transport boundaries are mocked.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({}));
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
jest.mock("../../context/ModalContext", () => ({
  useModal: () => ({
    showLoadingModal: jest.fn(),
    hideLoadingModal: jest.fn(),
    updateLoadingMessage: jest.fn(),
    showAlertSentModal: jest.fn(),
    showNoticeModal: jest.fn(),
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

  const beginCountdown = async () => {
    const screen = render(<AlertButton onPress={jest.fn()} />);
    fireEvent(screen.getByText("sendAlert"), "pressIn");
    await act(async () => {
      jest.advanceTimersByTime(1500);
    });
    expect(stageAlert).toHaveBeenCalledTimes(1);
    return screen;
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
});
