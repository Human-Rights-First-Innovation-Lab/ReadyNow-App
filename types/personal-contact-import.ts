/** Raw native names and phone choices; no guessing, selection or persistence. */
export interface PersonalImportedContact {
  displayName: string;
  firstName: string;
  lastName: string;
  phoneNumbers: { label: string; number: string }[];
}

/** Android chooses in-app; iOS supplies a person from its native picker. */
export type PersonalContactImportResult =
  | { status: "picked"; contact: PersonalImportedContact }
  | { status: "choose"; contacts: PersonalImportedContact[] }
  | { status: "cancelled" | "denied" | "unavailable" | "error" };
