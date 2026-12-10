import { Clipboard, Platform } from "react-native";

const CLIPBOARD_TIMEOUT_MS = 3000;

/** An explicit copy is successful only after the platform confirms the write. */
export async function copyBasicPlanInvitation(text: string, assertCurrent: () => void): Promise<boolean> {
  assertCurrent();
  if (typeof text !== "string" || !text.trim()) return false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const write = async (): Promise<boolean> => {
      if (Platform.OS === "web") {
        // The browser's asynchronous write resolves only after it accepts the
        // operation. Reading back would unnecessarily request read permission.
        if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
        await navigator.clipboard.writeText(text);
      } else {
        // RN's deprecated setString returns void, so it cannot acknowledge a
        // successful write. Verify exactly rather than optimistically saying
        // "Copied" when the native clipboard rejected or ignored the write.
        Clipboard.setString(text);
        if (await Clipboard.getString() !== text) return false;
      }
      return true;
    };
    const copied = await Promise.race([
      write(),
      new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), CLIPBOARD_TIMEOUT_MS); }),
    ]);
    assertCurrent();
    return copied;
  } catch {
    assertCurrent();
    return false;
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
