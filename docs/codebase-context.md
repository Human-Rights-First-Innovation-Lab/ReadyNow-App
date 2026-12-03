# Codebase context: onboarding and emergency plans

Last inspected: 2026-11-30. This describes the checked-out implementation,
including inconsistent behavior that future changes need to account for. It is
a source-reading reference, not a specification of intended behavior. Update it
when changing routing, completion flags, message persistence, or import/export.

For the proposed redesign, see [prototype comparison and implementation impact](./prototype-flow-change-analysis.md).
That comparison separates prototype behavior, draft design intent, and recommended
changes. The implementation described below remains the current baseline.
The proposed work sequence is in the [UI migration plan](./ui-migration-plan.md).

The M1 foundation adds [opt-in native controls](../components/ui/index.ts),
[additive blue/lavender tokens](../theme/tokens.json), bundled
[Roboto/Inter fonts](../assets/fonts/ready/SOURCES.md), and
[Figma Welcome artwork](../assets/images/design-preview/SOURCES.md). The original
[design preview](../app/design-preview.tsx) remains available directly at
`/design-preview?presentation=1&page=welcome&language=en`; its pages are `welcome`,
`about`, `form`, and `components`. It contains synthetic My Information and controls
compositions, not a functional replacement Basic Plan wizard.

The implemented M3 account slice now uses [shared account views](../components/account/)
in real Welcome, Safety/About, Create Account, Login, OTP, and plan-introduction routes.
[AccountScreen](../components/account/AccountScreen.tsx) loads fonts for these views
without changing global typography. The new account design is the default in both
development and release builds; Welcome has no design switch or preview button.
The [account preview](../app/account-preview.tsx) remains directly accessible for QA and mounts the same
views with local synthetic phone/code/language handlers. Its allowlisted pages are
`welcome`, `safety`, `create`, `login`, `code`, and `how`; both preview routes accept
the nine supported language codes and `presentation=1`. Neither preview authenticates,
saves a plan, nor sends an alert. Release builds redirect both preview routes to startup.

The account reference is the [Figma Account section, node 4014:866](https://www.figma.com/design/mLE1cth2VCVH42aLV5EQ9t/ReadyNow--Usability-Improvement?node-id=4014-866).
Production entry presentation and pre-account sequencing have changed; plan writers,
delivery contracts, and the legacy wizard remain in place. See
[M3 implementation and verification](./ui-migration-plan.md#m3--entry-signup-and-returning-user-ui)
for the source frames, deliberate copy/accessibility adaptations, and remaining checks.

The first M2 slice adds [legacy storage integration tests](../app/utils/__tests__/legacy-plan-compatibility.test.ts)
and [saved-plan alert integration tests](../app/components/__tests__/legacy-plan-alert.test.tsx).
Run `npm run test:compatibility` for the focused regression gate. It exercises real
transforms/encryption and the actual alert-button payload mapping with synthetic
SecureStore records and controlled transport boundaries. It does not certify
released mobile binaries or actual SMS delivery; see [M2 coverage and open gaps](./ui-migration-plan.md#implemented-compatibility-test-slice-2026-11-30).

## Application map

ReadyNow is an emergency alert app built with Expo SDK 54, React 19.1, React
Native 0.81, TypeScript strict mode, Expo Router 6, and NativeWind. Auth0 provides
passwordless SMS authentication. Sensitive message records live locally in
SecureStore; Twilio Functions handle alert delivery, legal-support referrals,
notifications, and feedback. The app does not access MySQL directly.

- [Root layout](../app/_layout.tsx) nests QueryClient, AppSettings, Auth, and
  Modal providers around the router Stack. It also initializes secure random,
  deep-link handling, and consent-gated Sentry reporting. There is no central
  authenticated-route guard on the Stack.
- [Startup gate](../app/index.tsx) chooses welcome, preparation, plan intro, or
  main using authentication and two completion flags.
- [Main screen](../app/main.tsx) owns the alert, plan, FAQ, feedback, and settings
  tabs, including plan editing callbacks and device-lock/OTP access to the plan.
- [MessageSetup](../app/components/MessageSetup.tsx) and
  [LegalSupportForm](../app/components/LegalSupportForm.tsx) are shared by
  creation, review, and editing screens. Their persistence behavior affects
  every caller.
- [Storage utilities](../app/utils/storage-utils.ts),
  [format transforms](../app/utils/emergency-plan-utils.ts), and
  [encryption utilities](../app/utils/encryption-utils.ts) translate between UI
  messages and encrypted records.
- [Twilio Functions](../twilio/functions/) contain the backend. See
  [database documentation](../db/README.md) for alert/notification tables and
  [deployment documentation](../DEPLOYMENT.md) for environment configuration.

Read [conventions](../CONVENTIONS.md), [contributing guidance](../CONTRIBUTING.md),
and [existing agent guidance](../.cursorrules) before implementation work. Some
older examples are stale: the actual language codes are
`en`, `es`, `kr`, `fr`, `ht`, `zh`, `ar`, `dr`, `ps`. Use the current types and
implementation when an example disagrees with them.

## Startup, authentication, and completion state

[Auth storage keys](../app/utils/auth-service.ts) include `auth_token`,
`user_info`, `session_token`, `hasCompletedOnboarding`, and `intended_tab`.
The separate `emergency_plan_completed` flag is accessed as a string literal.
Both completion checks require the exact string `"true"`.

[Startup](../app/index.tsx) waits for AuthProvider loading, rechecks auth, reads
the completion flags, and loads messages. It routes as follows:

- Unauthenticated: welcome.
- Authenticated, onboarding incomplete: `beforeyoustart1`.
- Authenticated, onboarding complete, plan incomplete: emergency-plan intro.
- Authenticated, both flags complete: main, even if there are no messages.
- Initialization exception: welcome.

The loaded messages do not determine this route. Initialization is latched for
that component mount. The code awaits an auth recheck but routes using the
`isLoggedIn` captured from context, so auth-hydration changes need care.
[AuthProvider](../app/utils/use-auth.tsx) and
[auth-service](../app/utils/auth-service.ts) also initialize a missing onboarding
flag to `"false"`. Local `isAuthenticated` checks token presence rather than
validating expiry; credential refresh is a separate service operation.

There is no persisted current-screen pointer for onboarding or plan creation.
An interrupted session returns to the startup destination above, while saved
message data and some form drafts can still exist.

## Fresh signup and preparation

The normal new-account sequence is:

1. [Welcome](../app/screens/welcome/welcome.tsx): select a language and continue.
   Language changes only update the preference, with opt-in strict persistence
   in [AppSettings](../app/utils/app-settings.tsx): await the existing
   `app_language` JSON write before changing memory, retain the previous language
   on failure, and offer inline retry. No saved plan, legacy `user_data`, or
   credential is cleared. Other settings callers keep their existing save behavior.
2. [About/Safety](../app/screens/welcome/about.tsx) presents the Figma value
   proposition and a synthetic example-message sheet, then opens
   [Create account](../app/screens/welcome/createaccount.tsx). The existing
   [How it works](../app/screens/welcome/howitworks.tsx) and
   [Privacy](../app/screens/welcome/privacy.tsx) URLs remain available, but the new
   pre-account journey skips those two old screens. Phone entry now opens the
   reusable [privacy sheet](../components/account/AccountPrivacy.tsx).
3. Create account accepts a ten-digit US number and requests SMS through
   AuthProvider, then opens [OTP verification](../app/otp-verification.tsx) with
   `phoneNumber` in E.164 form.
4. OTP verifies six digits, persists auth, refreshes context, and attempts
   device-credential registration without making registration failure block
   login. If crash-reporting consent is unset, it inserts
   [Crash reporting](../app/screens/welcome/crash-reporting.tsx), carrying the
   destination in `next`. That screen saves the choice and replaces the route
   with `next`, even if saving consent fails.
5. The usual new-user OTP destination is
   [Emergency-plan intro](../app/screens/emergency-plan/index.tsx), now the Figma
   How It Works view. Its Main Menu action replaces the route with `/main`.
6. **Start My Basic Plan** still opens the existing
   [Preparation 1](../app/screens/welcome/beforeyoustart1.tsx)
   → [Preparation 2](../app/screens/welcome/beforeyoustart2.tsx).
7. Preparation 2 writes `hasCompletedOnboarding="true"` and opens
   [Plan import option](../app/screens/welcome/plan-import-option.tsx).
8. Create new opens the legal-support question; import saves messages and opens
   review, as described below.

Onboarding therefore means completion of the preparation pages, not completion
of a plan. Relaunch before onboarding completion goes directly to Preparation 1;
relaunch afterward with an incomplete plan goes to intro and repeats preparation.
The new My Info/Medical/Message/Legal Basic Plan implementation is still pending;
the account presentation slice does not introduce its schema, saved drafts, or
completion rules.

The account copy covers all nine languages as drafts. The privacy sheet explicitly
explains the encrypted staged copy and that SMS lacks end-to-end encryption rather
than repeating the design's broader privacy promises. The sample uses fictional
details, omits the unverified locator-delay claim and medication dose, and uses a
darker green bubble for readable white text. It never loads or sends a user's plan.

### OTP and reauthentication differ from startup

[OTP destination selection](../app/otp-verification.tsx) has its own branches:

- `returnTo="plan"`: write `intended_tab="plan"` and enter main.
- Otherwise onboarding `"false"`: emergency-plan intro.
- Otherwise onboarding `"true"`: main, without checking plan completion.
- Otherwise: set onboarding `"false"` and go to Preparation 1.

This differs from the startup gate for an onboarded user with an incomplete
plan. Any route change should inspect both implementations.

[Main](../app/main.tsx) requests device-lock authentication for the Plan tab
when a device credential is enrolled. Without one, it stores the intended tab
and opens [Phone authentication](../app/phone-auth.tsx) with `returnTo="plan"`.
Phone authentication forwards this parameter to OTP; main consumes and deletes
`intended_tab` on return. This is separate from initial account creation.

Both phone entry screens also contain a reviewer bypass, and OTP has a
`reviewerMode` branch that establishes synthetic auth and resets onboarding to
`"false"`. Preserve awareness of that branch when changing authentication tests
or navigation. Crash consent is inserted during OTP routing, not enforced by
the startup gate.

## Manual plan creation

1. [Legal-support question](../app/screens/emergency-plan/legal-support-question.tsx)
   requires a selection and stores `has_legal_support` as `yes`, `no`, or
   `unknown`. `yes` opens the legal-message editor; `no`/`unknown` open the optional
   legal-support intake form. The choice is not reloaded into the initial
   selection when this screen mounts again.
2. [Legal-message setup](../app/screens/emergency-plan/legal-support-setup.tsx)
   edits messages in the canonical `Legal Support` topic. Save replaces that
   topic's messages while preserving other topics, then opens personal-message
   setup. Skip also opens personal-message setup. This branch does not visit
   the optional intake form.
3. [Optional legal support](../app/screens/emergency-plan/optional-legal-support.tsx)
   uses the shared LegalSupportForm for NILRA intake data. It loads final saved
   data before looking for a draft. Save writes `additionalLegalHelp`; Save and
   Skip both open personal-message setup. Skip does not delete an existing
   saved form or draft.
4. [Personal-message setup](../app/screens/emergency-plan/personal-message-setup.tsx)
   edits `Personal Emergency` messages and preserves other topics on save.
   Save and Skip both open additional topics. The separate
   [Personal-messages information](../app/screens/emergency-plan/personal-messages-info.tsx)
   screen still exists, but no current production inbound navigation was found;
   the preceding screens explicitly skip it.
5. [Additional topics](../app/screens/emergency-plan/additional-topics.tsx) stores
   the selected canonical topic names in `selected_additional_topics`. Empty
   selection goes directly to review; otherwise it opens topic-message setup
   with `topicIndex="0"`. Selection order is the order topics were clicked.
   Deselecting a topic does not delete messages already saved for it.
6. [Topic-message setup](../app/screens/emergency-plan/topic-message-setup.tsx)
   reads the selection and string route parameter `topicIndex`, loads that
   topic's existing messages or a localized sample, and advances by incrementing
   the index. Save merges this topic with other stored topics; Skip advances
   without an explicit save. Missing/unparsable selection returns to topic
   selection; an index at or beyond the selection length goes to review.
   Negative/NaN indexes are not explicitly rejected. Reusing the same route
   across topics requires attention to its reload effects and local state.
7. [Review](../app/screens/emergency-plan/review.tsx) loads messages and optional
   legal intake, supports editing/deleting, and saves changes. Finish writes
   current legal intake if present and sets `emergency_plan_completed="true"`,
   then shows a saved modal. Dismissing the modal opens confirmation. Finish
   does not run the LegalSupportForm's normal Save validation. Finish is enabled
   by any message or a non-null saved legal form, without validating its contents.
8. [Confirmation](../app/screens/emergency-plan/confirmation.tsx) presents a
   suggested message to copy and a consent checkbox. Its `sendSmsInvitation`
   button only navigates to secure copy; it does not send an invitation.
9. [Secure copy](../app/screens/emergency-plan/secure-copy.tsx) formats the saved
   messages/contacts as readable text. Copy writes that text to the clipboard.
   Both Continue and Skip replace the route with `/main?planJustCompleted=true`.
10. [Main](../app/main.tsx) uses `planJustCompleted` to attempt push registration
    and offer the practice demo, guarded by `push_notification_registered` and
    `demo_modal_shown`. The completion flag was already written at review, so a
    relaunch can bypass confirmation, copy, and these route-parameter effects.

[EmergencyPlanBottomNavigation](../app/components/EmergencyPlanBottomNavigation.tsx)
opens standalone settings/feedback screens with `fromEmergencyPlan="true"`.
These screens coexist with the main-tab versions and have separate handlers.

### Saving and validation are distributed

There is no transaction enclosing the wizard. Shared
[MessageSetup](../app/components/MessageSetup.tsx) updates parent state on edits
and independently loads/upserts/saves the whole message collection on input
blur. This can persist incomplete messages before Save & Continue validation,
and Skip does not roll those changes back. Review and main also save through
parent callbacks, so some edits have multiple save paths. Concurrent whole-record
read/modify/write operations can overwrite one another.
MessageSetup synchronizes message text when props change, but its local contacts
are initialized once and do not have a corresponding prop-sync effect.

Creation screens apply their own validation; do not assume all entry points use
the same checks. Legal-message setup has no screen-level Save validation.
Personal/additional-topic Save requires a nonblank body and populated existing
contact rows and rejects duplicate phones, but permits `contacts:[]` and does
not enforce ten-digit phone length. MessageSetup strips phone punctuation,
limits manual input to ten digits, and detects duplicate phones within a message.

[LegalSupportForm](../app/components/LegalSupportForm.tsx) validates required
first/last name, a valid DOB at age five or older, emergency-contact name with
at least two words, phone length, required valid email, and optional A-number
on its normal Save action. Country and relationship are not required by the
current validator. It writes `additionalLegalHelp_draft` on blur and after DOB
changes. It clears the draft before invoking its parent's final-save callback,
which is not awaited. Review uses `hideButtons` and receives edits through
callbacks; its Finish path bypasses the form's Save validation. The form defaults
contact/location-sharing flags to true, forces `canHRFContact` true, and normal
Save forces `canContactEmergencyContact` true. With sharing enabled, it requests
location permission on mount; actual coordinates are deferred to alert sending
and excluded from normal form Save. Main supplies different initial defaults
when adding legal support, so inspect both callers before changing consent.

## Plan data and storage contracts

[UI message types](../app/components/MessageSetup.tsx) define a flat
`MessageData[]`: each message has `id`, `topic`, `message`, and `contacts`; each
contact has `id`, `name`, and `phoneNumber`.

[Canonical topics](../app/types/all-topics.ts) are `Personal Emergency`,
`Legal Support`, `Child / Family Care`, `Elderly Dependent Care`, `Pet Care`,
`Work Absences`, and `Other`. Persist these identities independently of display
translations. Localized sample text comes from
[default-message helpers](../app/utils/default-messages.ts) and translation JSON.

[EmergencyPlanData](../app/utils/emergency-plan-utils.ts) is a different,
phone-keyed storage shape. Each phone entry has `language`, optional
`lawyerInfo.messages`, optional `basicEmergencyInfo.messages`, and optional
`topics` containing topic-to-message groups. Stored contacts use `contactName`
and `contactNumber`. The two transform functions preserve IDs when present and
synthesize missing legacy IDs on load.
Unknown topic names are lowercased with whitespace removed during transformation.

[saveEmergencyPlanData](../app/utils/storage-utils.ts) accepts a message array or
`{ messages }`, plus an optional phone. It builds and replaces the entire stored
record; callers are responsible for loading/merging any messages to retain.
The transform defaults the record's language to `en` independently of UI language.
Phone resolution is explicit argument → `user_phone_number` → `__unassigned__`.
The sentinel is never written as a real phone number. No current production
writer of `user_phone_number` was found; Auth0 stores the user's phone separately
as `user_info.phone`. Loading uses `user_phone_number` if present, otherwise the
first stored partition; a mismatched stored phone returns no messages.

Current message storage uses XChaCha20-Poly1305 with an `RN1.` envelope, a random
nonce, and a keystore-held key. Format `5` is current; large ciphertext is split
into 1,800-character chunks. Storage keys include `emergency_plan_data`,
`emergency_data_chunk_count`, `emergency_data_chunk_<n>`,
and `emergency_data_format_version`. The default current key name is
`emergency_plan_encryption_key_aead`; the legacy key name is retained for
migration, and the base name is configurable by environment. Encryption
failure propagates without writing plaintext. The loader supports legacy
formats, upgrades readable legacy data, and returns an empty collection on
unreadable/incomplete data; an empty UI can therefore mean a read failure.

Optional NILRA intake is separate from the message record:

- `additionalLegalHelp`: final LegalSupportData JSON in SecureStore.
- `additionalLegalHelp_draft`: draft JSON in SecureStore.
- These two keys do not use the message record's application encryption,
  versioning, or chunking. They still use platform SecureStore.
- `has_legal_support` stores the wizard answer, not the intake itself.
- [Saved-contacts store](../app/utils/saved-contacts-store.ts) implements a separate
  encrypted/chunked contact library, but no production consumer was found.
  MessageSetup currently uses the [native contact picker](../app/utils/contact-picker.ts)
  directly.

## Import and export

[Import](../app/screens/welcome/plan-import-option.tsx) parses the human-readable
text emitted by [Secure copy](../app/screens/emergency-plan/secure-copy.tsx) and
[PlanTab](../app/components/PlanTab.tsx), not arbitrary JSON. Message/content/contact
headers are recognized across all supported secure-copy translations. Topic
labels are taken from the text; legal-topic normalization also happens on load.
Retained entries require a nonempty body and at least one contact with a
nonempty name and phone. Invalid entries are silently omitted. Phones are
normalized to digits, an eleven-digit leading US `1` is removed, and the result
is truncated to ten digits; import does not require exactly ten digits.

Import replaces the stored message collection, creates new IDs, writes both
completion flags, and opens review. It bypasses the manual legal/intake/personal/
topic steps. Export/import includes messages and their contacts only; it does
not restore optional NILRA intake, draft data, saved-contact library, or other
settings. The two export formatters are duplicated, so format changes need to
update both exporters and the parser together.

## Editing, alerts, and reset behavior

[PlanTab](../app/components/PlanTab.tsx) groups messages and displays shared
editors. [Main](../app/main.tsx) owns update/add/delete persistence, preserves a
message's original topic during updates, and saves legal intake separately.
Cancel legal support explicitly deletes both final and draft intake keys.

Plan wipe, generic sign-out, settings sign-out, and post-alert reset differ:

- [Plan reset](../app/utils/storage-utils.ts) delegates to
  [wipeSensitiveData](../app/utils/encryption-utils.ts), deleting plan ciphertext,
  key/chunks, plan completion, topic/legal selections, final legal intake, stored
  phone, demo flag, and saved contacts. It preserves auth/onboarding. Main then
  opens intro with `fromWipe="true"` to restrict back navigation there.
- Generic [auth sign-out](../app/utils/auth-service.ts) clears session credentials
  while deliberately preserving onboarding and plan; the UI sign-out handlers
  add broader cleanup. Inspect both [main](../app/main.tsx) and
  [standalone settings](../app/screens/settings.tsx) when changing this behavior.
- [Post-alert reset](../app/utils/fresh-install-reset.ts) separates immediate
  data/device-credential wiping from later session/onboarding clearing. The
  [AlertButton](../app/components/AlertButton.tsx) wipes once the alert attempt
  resolves, including failed handoff; the outcome modal or its grace timer ends
  the session. This reset does not remove all preferences or crash consent.
- Current general wipe/reset helpers do **not** delete
  `additionalLegalHelp_draft`. The explicit Cancel handlers do. A draft can
  survive a plan wipe or post-alert reset; account for this when changing draft
  ownership or reset semantics.

Saving an intake during setup does not submit it. The alert path consumes
`additionalLegalHelp` and calls the [NILRA service](../app/services/nilra-api.ts).
Message data is consumed by [AlertButton](../app/components/AlertButton.tsx) and
the [alert API client](../app/services/alert-api.ts). Changes to message topics,
contacts, optional legal data, or phone ownership therefore also affect real
alerts. The delivery API uses encrypted staging and a later fire/handoff;
handoff success is distinct from confirmed SMS delivery.

## Where to start future changes

- Screen order/resume: startup, OTP, intro, both preparation pages, import option,
  review completion, and secure-copy exit. Check cold start and login separately.
- Message fields/validation: MessageSetup plus legal, personal, and topic setup;
  review/main persistence; format transforms; both exporters/importer; alert
  payload construction. Decide explicitly whether Skip should retain blur saves.
- Optional legal support: LegalSupportForm, optional intake screen, review/main
  callbacks, NILRA transformation, and wipe helpers. Keep it distinct from
  `Legal Support` SMS messages.
- Topic additions: canonical topic list, default-message helpers/translations,
  selection screen, transform maps/migration, PlanTab grouping, and export/import.
- Copy and language: [translation registry](../app/translations/index.ts),
  page JSON, and [AppSettings](../app/utils/app-settings.tsx). Add user-facing
  strings in all nine languages. Current phone-number scope is intentionally US;
  see [phone-number guidance](./international-phone-numbers.md).

## Existing tests and verification limits

Useful suites for subsequent implementation work:

- [Startup](../app/__tests__/index.test.tsx) and
  [navigation scenarios](../app/__tests__/navigation-flow.test.tsx): mocked
  cold-start completion/auth branches; these do not traverse the whole wizard.
- [Welcome](../app/screens/welcome/__tests__/welcome.test.tsx),
  [Create Account](../app/__tests__/createaccount.test.tsx),
  [phone authentication](../app/__tests__/phone-auth.test.tsx), and
  [OTP](../app/__tests__/otp-verification.test.tsx) now exercise the real account
  views with controlled auth boundaries: preference-only language changes,
  phone normalization, pending-request guards, failures/retries, code paste,
  fast typing, full-value deletion, middle-digit editing, resend timers,
  reviewer routing, and Plan reauthentication. The shared
  [access-code view](../components/account/AccessCode.tsx) renders six visual
  boxes around one labeled native input; box taps issue one native selection
  command rather than keeping a controlled selection or changing input focus.
  [Phone-entry tests](../components/account/__tests__/PhoneEntry.test.tsx)
  cover masked sequential typing, middle replacement, deletion, and clearing.
  The
  [settings-provider tests](../app/utils/__tests__/app-settings.test.tsx) separately
  verify strict persistence failure/retry and retained legacy save semantics.
  These do not send SMS or prove real Auth0 delivery; auth-service SMS
  request/verification cases remain skipped.
- [Account preview](../components/account/__tests__/AccountPreview.test.tsx) and
  [release route gate](../app/__tests__/account-preview.test.tsx) cover the shared
  synthetic journey, local language/RTL state, protected service/storage
  boundaries, and allowlisted development parameters.
- Creation suites cover [legal messages](../app/screens/emergency-plan/__tests__/legal-support-setup.test.tsx),
  [optional intake](../app/screens/emergency-plan/__tests__/optional-legal-support.test.tsx),
  [personal messages](../app/screens/emergency-plan/__tests__/personal-message-setup.test.tsx),
  [additional topics](../app/screens/emergency-plan/__tests__/additional-topics.test.tsx),
  [topic messages](../app/screens/emergency-plan/__tests__/topic-message-setup.test.tsx),
  [review](../app/screens/emergency-plan/__tests__/review.test.tsx), and
  [secure copy](../app/screens/emergency-plan/__tests__/secure-copy.test.tsx).
- Shared suites cover [MessageSetup](../app/components/__tests__/MessageSetup.test.tsx),
  [LegalSupportForm](../app/components/__tests__/LegalSupportForm.test.tsx),
  [storage](../app/utils/__tests__/storage-utils.test.ts),
  [transforms](../app/utils/__tests__/emergency-plan-utils.test.ts),
  [encryption](../app/utils/__tests__/encryption-utils.test.ts), and
  [split reset behavior](../app/utils/__tests__/fresh-install-reset.test.ts).
- Several screen Skip tests mock MessageSetup, so their no-save assertions miss
  real child blur saves. The storage suite mocks transforms and omits
  `isAeadCiphertext` from its encryption mock even though the loader calls it;
  it does not provide reliable integration coverage of current-format loading.
- The new [storage integration suite](../app/utils/__tests__/legacy-plan-compatibility.test.ts)
  keeps actual transforms and encryption, checking exact nonempty content across
  formats 1–5, repeated migration, save/reload, partial data, chunk cleanup, and
  preservation on errors before writes. The [alert integration suite](../app/components/__tests__/legacy-plan-alert.test.tsx)
  renders the real alert button, checks staged and fallback payloads, and uses
  real backend decrypt/hash/composition helpers. Only native/auth/context and
  transport boundaries are replaced. It does not run the backend handler or send
  SMS/referrals. Automatic rewrites still default language to English, discard
  extra partition metadata, and cannot recover an interrupted chunk replacement;
  new persistence work must address these limits.
- No dedicated plan-import-option, preparation-page, confirmation, or main/PlanTab
  test files were found. The [E2E directory](../e2e/) contains only a placeholder;
  CI skips Playwright when no tests exist. There is no implemented full-flow
  E2E safety net.

[Package scripts](../package.json) provide `npm run type-check`,
`npm run test:coverage`, and `npm run lint`; `npm test` starts watch mode.
For a focused non-watch run, use `npm test -- --watchAll=false --runInBand` with
the relevant test paths, or `npm run test:compatibility` for the ten-suite legacy
plan/alert gate. This gate passed 191 tests with exit `0` on 2026-11-30; the
final focused account/settings/preview/navigation/layout run passed 104 tests
in 12 suites. Native synthetic account journeys were checked on iPhone 16 Plus
/ iOS 18.5 and Pixel 9 / API 36; captures and acceptance limits are in the
[M3 account validation notes](./ui-migration-plan.md#m3--entry-signup-and-returning-user-ui).
The existing AlertButton timer type error still blocks the overall type-check. CI uses Node 20. Treat mocks as limited evidence of
actual SecureStore/Auth0/native behavior and verify relevant flows on iOS and
Android after changing them.

The original codebase analysis changed documentation only. Later M1, M2, and
partial M3 implementation/validation are recorded in the linked migration plan.
The current account entry presentation and sequence have changed; saved-message
storage, alert delivery, and the legacy plan wizard described here remain in use.
