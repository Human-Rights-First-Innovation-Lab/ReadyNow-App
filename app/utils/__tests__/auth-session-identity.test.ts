import Auth0 from "react-native-auth0";
import * as SecureStore from "expo-secure-store";
import {
  clearLocalSession, getCurrentUser, getFreshAccessToken, getNativeSessionIdentity,
  STORAGE_KEYS, verifyOtpCode,
} from "../auth-service";
import { getCurrentBasicPlanAccess } from "../../../lib/plan/basic-plan-access";
import {
  BasicPlanSessionError, invalidateBasicPlanAccess, isBasicPlanAccessTransitionPending,
} from "../../../lib/plan/basic-plan-access-fence";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("react-native-auth0", () => jest.fn(() => ({
  auth: { loginWithSMS: jest.fn(), userInfo: jest.fn(), passwordlessWithSMS: jest.fn() },
  credentialsManager: { saveCredentials: jest.fn(), getCredentials: jest.fn(), clearCredentials: jest.fn() },
})));
jest.mock("../auth-config", () => ({
  AUTH0_CONFIG: { domain: "synthetic.auth0.example", clientId: "synthetic-client" },
  formatPhoneNumberForAuth0: (phone: string) => phone.startsWith("+") ? phone : `+1${phone}`,
}));

interface NativeCredentials { accessToken: string; idToken?: string; refreshToken?: string }
interface NativeAuth {
  auth: { loginWithSMS: jest.Mock; userInfo: jest.Mock; passwordlessWithSMS: jest.Mock };
  credentialsManager: { saveCredentials: jest.Mock; getCredentials: jest.Mock; clearCredentials: jest.Mock };
}
const nativeAuth = jest.mocked(Auth0).mock.results[0].value as NativeAuth;
const ACCOUNT_A = "auth0|account-a";
const ACCOUNT_B = "auth0|account-b";
const jwt = (claims: unknown) => `${Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.synthetic-signature`;
const credentials = (subject: string): NativeCredentials => ({
  accessToken: `synthetic-access-${subject}`, idToken: jwt({ sub: subject }), refreshToken: `synthetic-refresh-${subject}`,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed; });
  return { promise, resolve, reject };
};

describe("Native authenticated identity consistency", () => {
  const store = new Map<string, string>();
  const events: string[] = [];
  let currentCredentials: NativeCredentials | null;
  let errorLog: jest.SpyInstance;
  const readNative = async (key: string) => store.get(key) ?? null;
  const writeNative = async (key: string, value: string) => { events.push(`write:${key}`); store.set(key, value); };

  beforeEach(() => {
    jest.clearAllMocks();
    invalidateBasicPlanAccess();
    store.clear();
    events.length = 0;
    store.set(STORAGE_KEYS.AUTH_TOKEN, credentials(ACCOUNT_A).accessToken);
    store.set(STORAGE_KEYS.USER_INFO, JSON.stringify({ phone: "+12025550101", isAuthenticated: true, userId: ACCOUNT_A }));
    store.set(STORAGE_KEYS.ONBOARDING_COMPLETED, "true");
    currentCredentials = credentials(ACCOUNT_A);
    jest.mocked(SecureStore.getItemAsync).mockImplementation(readNative);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(writeNative);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { events.push(`delete:${key}`); store.delete(key); });
    nativeAuth.auth.loginWithSMS.mockResolvedValue(credentials(ACCOUNT_B));
    nativeAuth.auth.userInfo.mockResolvedValue({ sub: ACCOUNT_B, name: "Synthetic B" });
    nativeAuth.credentialsManager.getCredentials.mockImplementation(async () => {
      if (!currentCredentials) throw new Error("No native session");
      return currentCredentials;
    });
    nativeAuth.credentialsManager.saveCredentials.mockImplementation(async value => { events.push("native:save"); currentCredentials = value; });
    nativeAuth.credentialsManager.clearCredentials.mockImplementation(async () => { currentCredentials = null; });
    errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { errorLog.mockRestore(); });

  it("reads fresh access token and subject from one native tuple without a user-info request", async () => {
    await expect(getNativeSessionIdentity()).resolves.toEqual({ accessToken: credentials(ACCOUNT_A).accessToken, subject: ACCOUNT_A });
    expect(nativeAuth.credentialsManager.getCredentials).toHaveBeenCalledTimes(1);
    expect(nativeAuth.auth.userInfo).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it("decodes a UTF-8 subject without changing it", async () => {
    currentCredentials = credentials("auth0|사용자");
    await expect(getNativeSessionIdentity()).resolves.toMatchObject({ subject: "auth0|사용자" });
  });

  it.each([
    undefined, "", "not-a-jwt", "a.a.a", "a.b", jwt({}), jwt({ sub: "" }), jwt({ sub: " " }), jwt({ sub: 12 }), jwt([]),
  ])("denies owned-plan identity when ID token is missing or malformed (%s)", async idToken => {
    currentCredentials = { accessToken: "synthetic-current-token", idToken };
    await expect(getNativeSessionIdentity()).resolves.toBeNull();
    // Existing alert token consumers do not acquire a new ID-token requirement.
    await expect(getFreshAccessToken()).resolves.toBe("synthetic-current-token");
  });

  it("denies identity on credential refresh failure", async () => {
    nativeAuth.credentialsManager.getCredentials.mockRejectedValue(new Error("Synthetic native failure"));
    await expect(getNativeSessionIdentity()).resolves.toBeNull();
  });

  it("does not accept a valid ID token without an access token", async () => {
    currentCredentials = { accessToken: "", idToken: jwt({ sub: ACCOUNT_A }) };
    await expect(getNativeSessionIdentity()).resolves.toBeNull();
  });

  it("validates new subject and removes old account info before replacing either token store", async () => {
    const result = await verifyOtpCode("2025550102", "000000");
    expect(result.userId).toBe(ACCOUNT_B);
    expect(nativeAuth.auth.loginWithSMS).toHaveBeenCalledWith({
      phoneNumber: "+12025550102", code: "000000", scope: "openid profile email",
    });
    expect(nativeAuth.auth.userInfo).toHaveBeenCalledWith({ token: credentials(ACCOUNT_B).accessToken });
    expect(events.indexOf(`delete:${STORAGE_KEYS.USER_INFO}`)).toBeLessThan(events.indexOf(`write:${STORAGE_KEYS.AUTH_TOKEN}`));
    expect(events.indexOf(`delete:${STORAGE_KEYS.USER_INFO}`)).toBeLessThan(events.indexOf("native:save"));
    await expect(getCurrentBasicPlanAccess()).resolves.toMatchObject({ accountId: ACCOUNT_B });
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
  });

  it("leaves both old identity stores untouched if the new user lookup fails", async () => {
    const before = new Map(store);
    nativeAuth.auth.userInfo.mockRejectedValue(new Error("Synthetic user lookup failure"));
    await expect(verifyOtpCode("2025550102", "000000")).rejects.toThrow("Synthetic user lookup failure");
    expect(store).toEqual(before);
    expect(nativeAuth.credentialsManager.saveCredentials).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
  });

  it.each([undefined, "", " "])("requires a stable new subject before any replacement (%s)", async sub => {
    const before = new Map(store);
    nativeAuth.auth.userInfo.mockResolvedValue({ sub });
    await expect(verifyOtpCode("2025550102", "000000")).rejects.toThrow("account identifier");
    expect(store).toEqual(before);
    expect(nativeAuth.credentialsManager.saveCredentials).not.toHaveBeenCalled();
  });

  it("does not replace tokens if old account info cannot be removed", async () => {
    const before = new Map(store);
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error("Synthetic delete failure"));
    await expect(verifyOtpCode("2025550102", "000000")).rejects.toThrow("Synthetic delete failure");
    expect(store).toEqual(before);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(nativeAuth.credentialsManager.saveCredentials).not.toHaveBeenCalled();
  });

  it.each([STORAGE_KEYS.AUTH_TOKEN, "refresh_token", STORAGE_KEYS.USER_INFO])("does not expose old account info after partial replacement failure at %s", async failingKey => {
    const previous = await getCurrentBasicPlanAccess();
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      if (key === failingKey) throw new Error("Synthetic write failure");
      return writeNative(key, value);
    });
    await expect(verifyOtpCode("2025550102", "000000")).rejects.toThrow("Synthetic write failure");
    await expect(getCurrentUser()).resolves.toBeNull();
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    expect(() => previous!.assertCurrent()).toThrow(BasicPlanSessionError);
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
  });

  it("denies Basic Plan access when native credential replacement fails and retains another account", async () => {
    nativeAuth.credentialsManager.saveCredentials.mockRejectedValue(new Error("Synthetic native save failure"));
    await expect(verifyOtpCode("2025550102", "000000")).resolves.toMatchObject({ userId: ACCOUNT_B });
    await expect(getCurrentUser()).resolves.toMatchObject({ userId: ACCOUNT_B });
    await expect(getNativeSessionIdentity()).resolves.toMatchObject({ subject: ACCOUNT_A });
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    // Keep the historical token-helper contract for existing alert consumers.
    await expect(getFreshAccessToken()).resolves.toBe(credentials(ACCOUNT_A).accessToken);
  });

  it("holds admission closed through an in-flight OTP failure and revokes prior handles", async () => {
    const previous = await getCurrentBasicPlanAccess();
    const login = deferred<NativeCredentials>();
    nativeAuth.auth.loginWithSMS.mockReturnValue(login.promise);
    const verifying = verifyOtpCode("2025550102", "000000");
    expect(isBasicPlanAccessTransitionPending()).toBe(true);
    expect(() => previous!.assertCurrent()).toThrow(BasicPlanSessionError);
    await expect(getCurrentBasicPlanAccess()).rejects.toBeInstanceOf(BasicPlanSessionError);
    login.reject(new Error("Synthetic rejected OTP"));
    await expect(verifying).rejects.toThrow("Synthetic rejected OTP");
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
    expect(() => previous!.assertCurrent()).toThrow(BasicPlanSessionError);
  });

  it("holds admission closed throughout async local sign-out and releases after cleanup", async () => {
    const previous = await getCurrentBasicPlanAccess();
    const refresh = deferred<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(key => key === "refresh_token" ? refresh.promise : readNative(key));
    const clearing = clearLocalSession();
    expect(isBasicPlanAccessTransitionPending()).toBe(true);
    await expect(getCurrentBasicPlanAccess()).rejects.toBeInstanceOf(BasicPlanSessionError);
    refresh.resolve("synthetic-refresh");
    await expect(clearing).resolves.toBe("synthetic-refresh");
    expect(isBasicPlanAccessTransitionPending()).toBe(false);
    expect(() => previous!.assertCurrent()).toThrow(BasicPlanSessionError);
    await expect(getCurrentBasicPlanAccess()).resolves.toBeNull();
    expect(nativeAuth.credentialsManager.clearCredentials).toHaveBeenCalledTimes(1);
  });
});
