import { Clipboard, Platform } from "react-native";
import { copyBasicPlanInvitation } from "../basic-plan-clipboard";

describe("explicit Basic Plan invitation clipboard", () => {
  const invitation = "  Exact invitation\nSTOP  ";
  const assertCurrent = jest.fn();
  const originalPlatform = Platform.OS;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let writeText: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    assertCurrent.mockReset().mockImplementation(() => undefined);
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    jest.spyOn(Clipboard, "setString").mockImplementation(() => undefined);
    jest.spyOn(Clipboard, "getString").mockResolvedValue(invitation);
    writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText } } });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    Object.defineProperty(Platform, "OS", { value: originalPlatform, configurable: true });
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  });

  it.each(["ios", "android"])("verifies the exact native %s content before acknowledging", async os => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).resolves.toBe(true);
    expect(Clipboard.setString).toHaveBeenCalledWith(invitation);
    expect(Clipboard.getString).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(assertCurrent).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });
  it("does not acknowledge an ignored or changed native write", async () => {
    jest.mocked(Clipboard.getString).mockResolvedValue("different content");
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).resolves.toBe(false);
  });
  it.each(["write", "read"])("offers manual fallback after a native %s failure", async phase => {
    if (phase === "write") jest.mocked(Clipboard.setString).mockImplementation(() => { throw new Error("unavailable"); });
    else jest.mocked(Clipboard.getString).mockRejectedValue(new Error("unavailable"));
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).resolves.toBe(false);
  });
  it("waits for the browser write promise without requesting clipboard read permission", async () => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    let finish!: () => void;
    writeText.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    let settled = false;
    const result = copyBasicPlanInvitation(invitation, assertCurrent).then(value => { settled = true; return value; });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await expect(result).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith(invitation);
    expect(Clipboard.setString).not.toHaveBeenCalled();
    expect(Clipboard.getString).not.toHaveBeenCalled();
  });
  it.each(["missing", "denied"])("does not claim a %s browser clipboard write", async reason => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    if (reason === "missing") Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
    else writeText.mockRejectedValue(new Error("denied"));
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).resolves.toBe(false);
    expect(Clipboard.setString).not.toHaveBeenCalled();
  });
  it("bounds an unavailable clipboard response and ignores late completion", async () => {
    let finish!: (value: string) => void;
    jest.mocked(Clipboard.getString).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const result = copyBasicPlanInvitation(invitation, assertCurrent);
    await jest.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toBe(false);
    finish(invitation);
    await Promise.resolve();
    expect(jest.getTimerCount()).toBe(0);
  });
  it("rejects a stale session before copying", async () => {
    assertCurrent.mockImplementation(() => { throw new Error("session ended"); });
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).rejects.toThrow("session ended");
    expect(Clipboard.setString).not.toHaveBeenCalled();
  });
  it("rejects a session revoked during clipboard IO instead of claiming success", async () => {
    jest.mocked(Clipboard.getString).mockImplementation(async () => {
      assertCurrent.mockImplementation(() => { throw new Error("account changed"); });
      return invitation;
    });
    await expect(copyBasicPlanInvitation(invitation, assertCurrent)).rejects.toThrow("account changed");
  });
  it("does not replace the user's clipboard with empty content", async () => {
    await expect(copyBasicPlanInvitation("  ", assertCurrent)).resolves.toBe(false);
    expect(Clipboard.setString).not.toHaveBeenCalled();
    expect(Clipboard.getString).not.toHaveBeenCalled();
  });
});
