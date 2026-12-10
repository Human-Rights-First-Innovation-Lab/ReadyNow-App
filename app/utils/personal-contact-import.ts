import { Platform } from "react-native";
import type { Contact } from "expo-contacts";
import type { PersonalContactImportResult, PersonalImportedContact } from "../../types/personal-contact-import";

const reviewValue = (person: Contact): PersonalImportedContact => ({
  displayName: person.name ?? "",
  firstName: person.firstName ?? "",
  lastName: person.lastName ?? "",
  // Native IDs and all unrelated address-book fields stay outside our state.
  // Keep every actual number verbatim for explicit phone selection and review.
  phoneNumbers: (person.phoneNumbers ?? []).filter(phone => typeof phone.number === "string" && phone.number.trim())
    .map(phone => ({ label: phone.label ?? "", number: phone.number ?? "" })),
});

/** Pick one person, retaining every phone choice and original native name fields. */
export async function importPersonalContact(assertCurrent: () => void): Promise<PersonalContactImportResult> {
  assertCurrent();
  if (Platform.OS === "web") return { status: "unavailable" };
  try {
    // Keep the native bridge lazy and compatible with Metro and controlled tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const contacts: typeof import("expo-contacts") = await Promise.resolve().then(() => require("expo-contacts"));
    assertCurrent();
    let permission = await contacts.getPermissionsAsync();
    assertCurrent();
    if (permission.status !== "granted") {
      if (!permission.canAskAgain) return { status: "denied" };
      permission = await contacts.requestPermissionsAsync();
      assertCurrent();
    }
    if (permission.status !== "granted") return { status: "denied" };
    const fields = [contacts.Fields.Name, contacts.Fields.FirstName, contacts.Fields.LastName, contacts.Fields.PhoneNumbers];
    if (Platform.OS === "android") {
      // Expo's Android picker starts ACTION_PICK in another Activity, which
      // correctly revokes the questionnaire's background access. Query only
      // names/phones and choose in the existing sheet instead; never relax the
      // background guard to keep a native picker alive. Nothing is saved here.
      const result = await contacts.getContactsAsync({ fields });
      assertCurrent();
      return { status: "choose", contacts: result.data.map(reviewValue) };
    }
    const picked = await contacts.presentContactPickerAsync();
    assertCurrent();
    if (!picked) return { status: "cancelled" };
    let person = picked;
    if (picked.id) {
      try {
        const full = await contacts.getContactByIdAsync(picked.id, fields);
        assertCurrent();
        if (full) person = { ...picked, ...full, phoneNumbers: full.phoneNumbers?.length ? full.phoneNumbers : picked.phoneNumbers };
      } catch {
        assertCurrent(); // Limited native results still allow manual review.
      }
    }
    return { status: "picked", contact: reviewValue(person) };
  } catch {
    assertCurrent();
    return { status: "error" };
  }
}
