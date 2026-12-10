import { Platform } from "react-native";
import * as Contacts from "expo-contacts";
import { importPersonalContact } from "../personal-contact-import";

jest.mock("expo-contacts", () => ({
  getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(),
  presentContactPickerAsync: jest.fn(), getContactByIdAsync: jest.fn(),
  getContactsAsync: jest.fn(),
  Fields: { Name: "name", FirstName: "firstName", LastName: "lastName", PhoneNumbers: "phoneNumbers" },
}));

const permission = (status: "granted" | "denied" | "undetermined", canAskAgain = true): Contacts.ContactsPermissionResponse => ({
  status: status as Contacts.PermissionStatus, granted: status === "granted", expires: "never", canAskAgain,
});
const nativeContact = (changes: Partial<Contacts.ExistingContact> = {}): Contacts.ExistingContact => ({
  id: "synthetic-native-contact", contactType: "person", name: "Original Unsplit Display Name",
  firstName: "Two First Names", lastName: "Original Last Name",
  phoneNumbers: [
    { label: "home", number: "(202) 555-0101" },
    { label: "work", number: "+44 20 7946 0102" },
    { label: "other", number: "2025550103 ext 99" },
  ],
  ...changes,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

describe("Personal contact native import", () => {
  const nativeOS = Platform.OS;
  let current = true;
  let assertCurrent: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" });
    current = true;
    assertCurrent = jest.fn(() => { if (!current) throw new Error("Synthetic session invalidated"); });
    jest.mocked(Contacts.getPermissionsAsync).mockReset().mockResolvedValue(permission("granted"));
    jest.mocked(Contacts.requestPermissionsAsync).mockReset().mockResolvedValue(permission("granted"));
    jest.mocked(Contacts.presentContactPickerAsync).mockReset().mockResolvedValue(nativeContact());
    jest.mocked(Contacts.getContactByIdAsync).mockReset().mockResolvedValue(undefined);
    jest.mocked(Contacts.getContactsAsync).mockReset().mockResolvedValue({ data: [], hasNextPage: false, hasPreviousPage: false });
  });
  afterAll(() => { Object.defineProperty(Platform, "OS", { configurable: true, value: nativeOS }); });

  it("returns unavailable on web without asking permission or opening any native UI", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "unavailable" });
    expect(assertCurrent).toHaveBeenCalledTimes(1);
    expect(Contacts.getPermissionsAsync).not.toHaveBeenCalled();
    expect(Contacts.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("keeps every raw number choice and native name field from the iOS picker", async () => {
    const person = nativeContact();
    const before = JSON.stringify(person);
    jest.mocked(Contacts.presentContactPickerAsync).mockResolvedValue(person);
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "picked", contact: {
      displayName: person.name, firstName: person.firstName, lastName: person.lastName,
      phoneNumbers: person.phoneNumbers,
    } });
    expect(Contacts.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Contacts.getContactByIdAsync).toHaveBeenCalledWith(person.id, ["name", "firstName", "lastName", "phoneNumbers"]);
    expect(JSON.stringify(person)).toBe(before);
  });

  it("queries only Android name/phone fields for explicit in-app selection, without launching an external Activity", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    const people = [nativeContact(), nativeContact({ id: "second", name: "Second Unsplit Name", firstName: undefined, lastName: undefined,
      phoneNumbers: [{ number: "2025550105", label: "home" }], emails: [{ email: "private-unrequested@example.test", label: "home" }] })];
    const before = JSON.stringify(people);
    jest.mocked(Contacts.getContactsAsync).mockResolvedValue({ data: people, hasNextPage: false, hasPreviousPage: false });
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "choose", contacts: people.map(person => ({
      displayName: person.name, firstName: person.firstName ?? "", lastName: person.lastName ?? "", phoneNumbers: person.phoneNumbers,
    })) });
    expect(Contacts.getContactsAsync).toHaveBeenCalledWith({ fields: ["name", "firstName", "lastName", "phoneNumbers"] });
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
    expect(Contacts.getContactByIdAsync).not.toHaveBeenCalled();
    expect(JSON.stringify(people)).toBe(before);
  });

  it("never auto-selects the only Android contact and preserves the empty address-book choice state", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    jest.mocked(Contacts.getContactsAsync).mockResolvedValueOnce({ data: [nativeContact()], hasNextPage: false, hasPreviousPage: false });
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({ status: "choose", contacts: [{ displayName: "Original Unsplit Display Name" }] });
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "choose", contacts: [] });
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("only queries Android contacts after an explicit permission grant", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("undetermined"));
    const pending = deferred<Contacts.ContactsPermissionResponse>();
    jest.mocked(Contacts.requestPermissionsAsync).mockReturnValue(pending.promise);
    const result = importPersonalContact(assertCurrent);
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(Contacts.getContactsAsync).not.toHaveBeenCalled();
    pending.resolve(permission("granted"));
    await expect(result).resolves.toEqual({ status: "choose", contacts: [] });
    expect(Contacts.getContactsAsync).toHaveBeenCalledTimes(1);
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("does not query Android's address book after permanent denial", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("denied", false));
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "denied" });
    expect(Contacts.getContactsAsync).not.toHaveBeenCalled();
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("discards an Android address-book result when the session changes during the query", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    const pending = deferred<Contacts.ContactResponse>();
    jest.mocked(Contacts.getContactsAsync).mockReturnValue(pending.promise);
    const result = importPersonalContact(assertCurrent);
    const observed = result.then(value => ({ value }), error => ({ error }));
    for (let index = 0; index < 8; index++) await Promise.resolve();
    expect(Contacts.getContactsAsync).toHaveBeenCalledTimes(1);
    current = false;
    pending.resolve({ data: [nativeContact()], hasNextPage: false, hasPreviousPage: false });
    expect(await observed).toEqual({ error: new Error("Synthetic session invalidated") });
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("returns a generic Android query failure without native contact details", async () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" });
    jest.mocked(Contacts.getContactsAsync).mockRejectedValue(new Error("Synthetic private contact data"));
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "error" });
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("requests permission only when asking again is allowed, then waits for explicit grant", async () => {
    jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("undetermined"));
    const granted = deferred<Contacts.ContactsPermissionResponse>();
    jest.mocked(Contacts.requestPermissionsAsync).mockReturnValue(granted.promise);
    const result = importPersonalContact(assertCurrent);
    await Promise.resolve();
    await Promise.resolve();
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
    granted.resolve(permission("granted"));
    await expect(result).resolves.toMatchObject({ status: "picked" });
    expect(Contacts.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it.each(["denied", "undetermined"] as const)("keeps a non-granted %s response out of the picker", async status => {
    jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission(status));
    jest.mocked(Contacts.requestPermissionsAsync).mockResolvedValue(permission(status));
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "denied" });
    expect(Contacts.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("does not repeatedly request a permanently denied permission", async () => {
    jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("denied", false));
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "denied" });
    expect(Contacts.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("treats native picker cancellation as cancellation without contact data", async () => {
    jest.mocked(Contacts.presentContactPickerAsync).mockResolvedValue(null);
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "cancelled" });
    expect(Contacts.getContactByIdAsync).not.toHaveBeenCalled();
  });

  it("does not guess first/last names from an unsplit native display name", async () => {
    jest.mocked(Contacts.presentContactPickerAsync).mockResolvedValue(nativeContact({ firstName: undefined, lastName: undefined }));
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({
      status: "picked", contact: { displayName: "Original Unsplit Display Name", firstName: "", lastName: "" },
    });
  });

  it("allows manual review when a selected contact has no phone choices", async () => {
    jest.mocked(Contacts.presentContactPickerAsync).mockResolvedValue(nativeContact({ phoneNumbers: undefined }));
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({ status: "picked", contact: { phoneNumbers: [] } });
  });

  it("filters empty native rows without changing actual formatted or non-US numbers", async () => {
    jest.mocked(Contacts.presentContactPickerAsync).mockResolvedValue(nativeContact({ phoneNumbers: [
      { label: "missing" }, { label: "empty", number: "" }, { label: "blank", number: " \n " },
      { label: "foreign", number: " +44 20 7946 0102 " }, { label: "extension", number: "2025550101 ext 3" },
    ] }));
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({ status: "picked", contact: { phoneNumbers: [
      { label: "foreign", number: " +44 20 7946 0102 " }, { label: "extension", number: "2025550101 ext 3" },
    ] } });
  });

  it("uses fuller native details but retains all phone choices without choosing one", async () => {
    const full = nativeContact({ firstName: "Full First", lastName: "Full Last", name: "Full Original Name", phoneNumbers: [
      { label: "home", number: "2025550108" }, { label: "work", number: "2025550109" },
    ] });
    jest.mocked(Contacts.getContactByIdAsync).mockResolvedValue(full);
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "picked", contact: {
      firstName: full.firstName, lastName: full.lastName, displayName: full.name, phoneNumbers: full.phoneNumbers,
    } });
  });

  it.each([undefined, []])("keeps picker phone choices if the detail lookup has no choices: %j", async phoneNumbers => {
    jest.mocked(Contacts.getContactByIdAsync).mockResolvedValue(nativeContact({ phoneNumbers }));
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({ status: "picked", contact: { phoneNumbers: nativeContact().phoneNumbers } });
  });

  it("retains the limited picker result when the optional detail lookup fails", async () => {
    jest.mocked(Contacts.getContactByIdAsync).mockRejectedValue(new Error("Synthetic private native contact error"));
    await expect(importPersonalContact(assertCurrent)).resolves.toMatchObject({ status: "picked", contact: { displayName: nativeContact().name } });
  });

  it.each(["permission", "request", "picker"])("returns a generic %s failure without native/private error contents", async failingOperation => {
    const error = new Error("Synthetic private contact contents");
    if (failingOperation === "permission") jest.mocked(Contacts.getPermissionsAsync).mockRejectedValue(error);
    if (failingOperation === "request") {
      jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("undetermined"));
      jest.mocked(Contacts.requestPermissionsAsync).mockRejectedValue(error);
    }
    if (failingOperation === "picker") jest.mocked(Contacts.presentContactPickerAsync).mockRejectedValue(error);
    await expect(importPersonalContact(assertCurrent)).resolves.toEqual({ status: "error" });
  });

  it("rejects an already invalidated interaction before opening the native module", async () => {
    current = false;
    await expect(importPersonalContact(assertCurrent)).rejects.toThrow("Synthetic session invalidated");
    expect(Contacts.getPermissionsAsync).not.toHaveBeenCalled();
    expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
  });

  it("rejects revocation while the dynamic module is being awaited", async () => {
    const result = importPersonalContact(assertCurrent);
    current = false;
    await expect(result).rejects.toThrow("Synthetic session invalidated");
    expect(Contacts.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it.each(["permission", "request", "picker", "details"])("rechecks session after awaited %s and discards stale picker data", async boundary => {
    let resolve!: () => void;
    if (boundary === "permission") {
      const pending = deferred<Contacts.ContactsPermissionResponse>();
      jest.mocked(Contacts.getPermissionsAsync).mockReturnValue(pending.promise);
      resolve = () => pending.resolve(permission("granted"));
    } else if (boundary === "request") {
      jest.mocked(Contacts.getPermissionsAsync).mockResolvedValue(permission("undetermined"));
      const pending = deferred<Contacts.ContactsPermissionResponse>();
      jest.mocked(Contacts.requestPermissionsAsync).mockReturnValue(pending.promise);
      resolve = () => pending.resolve(permission("granted"));
    } else {
      const pending = deferred<Contacts.ExistingContact>();
      if (boundary === "picker") jest.mocked(Contacts.presentContactPickerAsync).mockReturnValue(pending.promise);
      else jest.mocked(Contacts.getContactByIdAsync).mockReturnValue(pending.promise);
      resolve = () => pending.resolve(nativeContact());
    }
    const result = importPersonalContact(assertCurrent);
    const observed = result.then(value => ({ value }), error => ({ error }));
    for (let index = 0; index < 10; index++) await Promise.resolve();
    const call = boundary === "permission" ? Contacts.getPermissionsAsync
      : boundary === "request" ? Contacts.requestPermissionsAsync
      : boundary === "picker" ? Contacts.presentContactPickerAsync : Contacts.getContactByIdAsync;
    expect(call).toHaveBeenCalledTimes(1);
    current = false;
    resolve();
    expect(await observed).toEqual({ error: new Error("Synthetic session invalidated") });
    if (boundary === "permission" || boundary === "request") expect(Contacts.presentContactPickerAsync).not.toHaveBeenCalled();
    if (boundary === "picker") expect(Contacts.getContactByIdAsync).not.toHaveBeenCalled();
  });
});
