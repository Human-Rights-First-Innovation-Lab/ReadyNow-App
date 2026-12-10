# Codebase context: onboarding and emergency plans

Last inspected: 2026-12-09. This describes the checked-out implementation,
including inconsistent behavior that future changes need to account for. It is
a source-reading reference, not a specification of intended behavior. Update it
when changing routing, completion flags, message persistence, or import/export.

For the proposed redesign, see [prototype comparison and implementation impact](./prototype-flow-change-analysis.md).
That comparison separates prototype behavior, draft design intent, and recommended
changes. The implementation described below remains the current baseline.
The proposed work sequence is in the [UI migration plan](./ui-migration-plan.md).

The additive [Basic Plan draft foundation](./plan-creation-implementation-plan.md#implemented-p1a--additive-encrypted-drafts-2026-12-08) is implemented in [lib/plan](../lib/plan/) with its [business schema](../types/basic-plan.ts). It stores encrypted questionnaire/message drafts with revision checks, explicit unreadable states, recoverable staging and reset cleanup. P2 adds account ownership/access guards; [P3](./plan-creation-implementation-plan.md#implemented-p3--source-forms-and-explicit-draft-saves-2026-12-08) connects six functional My Info/Medical forms and resume. Existing committed messages remain the sending source. The [P1b compatible writer](./plan-creation-implementation-plan.md#implemented-p1b--compatible-committed-messages-2026-12-08) remains in use by existing editors; [P4](./plan-creation-implementation-plan.md#implemented-p4--personal-message-contacts-and-compatible-publication-2026-12-09) adds generated/custom Personal Message, owned reusable contacts and explicit compatible publication. [P5](./plan-creation-implementation-plan.md#implemented-p5--has-lawyer-branch-and-legal-message-2026-12-09) adds the Yes-lawyer branch and compatible Legal publication. [P6](./plan-creation-implementation-plan.md#implemented-p6--nounknown-support-branch-m5-2026-12-09) adds the No/Unknown offer, full intake, explicit encrypted referral eligibility and Next Steps. [P7](./plan-creation-implementation-plan.md#implemented-p7--heads-up-durable-completion-and-handoff-m5-2026-12-09) adds Heads Up, permission for reviewed published Basic recipients, recoverable completion and guarded Practice/More Messages handoffs. Native and released-client acceptance remains P8 work.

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

[Startup](../app/index.tsx) awaits the actual auth recheck result and uses the
same [entry resolver](../lib/plan/plan-entry-store.ts) as OTP and introduction:

- Unauthenticated: welcome.
- Authenticated and completed legacy plan: main, even if preparation is missing;
  no new profile/draft/native-credential requirement is imposed. A bounded optional
  read-only hint can return a newly finishing account to an interrupted completion
  projection; missing/unreadable optional data keeps the established entry path.
- Explicit Plan reauthentication: intended Plan tab on main.
- Explicit Basic Plan reauthentication: the guarded Basic Plan route.
- Otherwise preparation incomplete: introduction, whose Start opens preparation.
- Preparation complete, incomplete plan: owned-draft resume when present, otherwise
  import/create. Blocked/unreadable drafts open the guarded recovery state.
- Read failure: localized retry instead of treating failure as a new account.

Initialization is latched against duplicate hydration rerenders and unmounts.
Authentication transitions invalidate old routing proof. The resolver does not
create, claim, publish or complete a draft.
[AuthProvider](../app/utils/use-auth.tsx) and
[auth-service](../app/utils/auth-service.ts) also initialize a missing onboarding
flag to `"false"`. Local `isAuthenticated` checks token presence rather than
validating expiry; credential refresh is a separate service operation.

The encrypted questionnaire domain includes a persisted resume step. Its protected
[Basic route](../app/screens/emergency-plan/basic/index.tsx) now connects source forms,
Personal/Legal publication, the support branch and P7 completion. Completed markers
are verified against canonical saved messages, ownership and the legacy flag before
restoring an unacknowledged success modal. Loading never completes or retries a write.
The legacy wizard has no persisted current-screen pointer. Interrupted sessions use
the startup policy above rather than restoring arbitrary old URLs.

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
   How It Works view. Its Main Menu action opens FAQ for an incomplete plan,
   while completed legacy users retain their usual main destination.
6. For an unprepared new account, **Start My Basic Plan** opens the existing
   [Preparation 1](../app/screens/welcome/beforeyoustart1.tsx)
   → [Preparation 2](../app/screens/welcome/beforeyoustart2.tsx).
7. Preparation 2 writes `hasCompletedOnboarding="true"` and opens
   [Plan import option](../app/screens/welcome/plan-import-option.tsx).
8. Create new opens the guarded Basic Plan source forms; import saves messages
   and opens review, as described below.

Onboarding therefore means completion of the preparation pages, not completion
of a plan. Relaunch before preparation completion opens the introduction; an
onboarded incomplete account resumes an owned draft when present, otherwise it
opens import/create. Completed legacy plans enter main regardless of preparation
flags. P3 implements My Info and Medical with owned draft persistence. P4 follows
Medical Needs with generated/custom Personal Message and explicit recipient
assignment. Save Message awaits compatible publication; Got It saves the Legal cursor. P5
then shows the merged lawyer question/details form. Yes continues to optional
shared contact and Legal Message. No/Unknown opens the P6 support offer; decline
saves Heads Up, acceptance opens the full required intake and separately acknowledged
Next Steps. Legal Got It also saves Heads Up. P7 displays the complete approved
invitation and reviewed Basic recipients there; copying is optional, while explicit
permission and durable saved readiness are required before the completion modal.
Practice opens the isolated demo flow; More Messages opens the compatible seven-topic
editor after the protected Plan handoff.

The account copy covers all nine languages as drafts. The privacy sheet explicitly
explains the encrypted staged copy and that SMS lacks end-to-end encryption rather
than repeating the design's broader privacy promises. The sample uses fictional
details, omits the unverified locator-delay claim and medication dose, and uses a
darker green bubble for readable white text. It never loads or sends a user's plan.

### Shared OTP and reauthentication routing

[OTP](../app/otp-verification.tsx) calls the same resolver after successful
verification, retaining reviewer mode, device-credential registration and the
unanswered crash-consent prompt. Consent continuation is internally allowlisted.
A routing read failure can retry without consuming the OTP twice; a changed auth
session invalidates that proof. `returnTo=basic-plan` grants a short-lived local
admission only to the verified native account. A route parameter cannot grant it.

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

P3 starts with [six source forms](../components/plan/BasicPlanSourceForm.tsx) inside
the [protected Basic route](../app/screens/emergency-plan/basic/index.tsx).
Continue/Skip/Back and tab/option exits await draft persistence. Empty entry
creates nothing; optional No/Skip retains inactive values. The controller
revalidates stored answered prerequisites on resume. Only the current source
step is patched, and new answers never change committed messages or readiness.
After Medical Needs, [Personal Message](../components/plan/PersonalMessageForm.tsx)
shows generated text with source-value highlights, an exact native prose editor
and explicit recipients. Source changes show a notice and never rewrite saved
custom text; replacement requires confirmation. Save edits persists the draft
before closing. The [shared contact sheet](../components/plan/PersonalContactSheet.tsx)
adds/edits account-owned contacts and the invoking assignment together; selected
recipients are detached snapshots. Cancel/import alone changes no assignment.
Duplicate phone reuse and multiple imported phone choices require explicit review.
Android uses a permissioned searchable in-app contact list, while iOS keeps its
native picker. Android external picker activities report background and would
correctly revoke access; the implementation avoids that activity instead of
weakening the privacy guard. Imported lists stay in memory only.
The old unscoped contact book is not automatically adopted.

[Personal publication](../lib/plan/personal-message-store.ts) saves one stable ID
in the compatible canonical message document, preserving other messages and
metadata. It first persists an encrypted retry intent, commits the canonical
message, then finalizes its draft baseline. Interrupted retries cannot duplicate
IDs or overwrite a newer legacy edit. Canonical conflicts require explicit saved
version review. An uncertain publication locks further editing until an unchanged
Save retry or Reload Draft; success is shown only after durable completion.
Got It separately saves the Legal cursor. P5 follows with a [merged lawyer
question/details form](../components/plan/BasicPlanLegalForm.tsx), [optional shared
contact](../components/plan/SharedLegalContactForm.tsx), and [Legal Message](../components/plan/LegalMessageForm.tsx).
The lawyer is the fixed sole recipient; the optional shared contact is text only.
Lawyer changes preserve reviewed prose and the old destination until explicit
recipient review. Exact native editor saves and regeneration follow P4 rules.
[Legal publication](../lib/plan/legal-message-store.ts) reuses the [shared
publication protocol](../lib/plan/owned-message-publication-store.ts), preserving
Personal APIs and all untouched canonical messages. Both publication baselines
are service-owned; an uncertain intent blocks competing draft/topic writes.
Legal success and Got It are separate durable saves before the Heads Up handoff.
P5 does not complete the plan, send/referral, change legacy consent flags or alter
deployed contracts. P6 replaces the No/Unknown handoff with the offer/intake and a
protected optional referral adapter. P7 replaces the Heads Up handoff with reviewed
permission, durable completion and explicit demo/message destinations. The retained
legacy wizard remains available through its existing routes.

Typing is not autosaved. Real background/blur/auth changes clear the protected view,
so resume restores the last successful explicit save; unflushed keystrokes can
be lost. Save failure keeps the visible form for retry, while a revision conflict
requires an explicit reload of the saved draft. Managed native contact import
keeps the form and separately hosted sheets concealed during temporary inactive
states, waits for foreground, and rejects inactive storage writes. Real background
still revokes access and discards unflushed form/sheet buffers.

The retained message wizard proceeds as follows:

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

### Atomic message saves and distributed validation

There is no transaction enclosing the entire wizard. The shared
[MessageSetup](../app/components/MessageSetup.tsx) emits edits to its parent and
performs no blur/unmount persistence. Setup screens retain local edits until
explicit Save/Continue, then atomically patch their originally loaded IDs and
new messages; concurrent additions and other topics survive. Skip does not
implicitly save the current editor. Main/review autosave edits by ID through
[mutateEmergencyPlanData](../app/utils/storage-utils.ts), which holds one queue
through read, patch, encryption and verified commit. Review awaits the queued
save barrier and pending deletion before completion. Unreadable loads surface
localized errors and block edits/saves.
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
and `contactNumber`. The historical transform helpers remain for other callers;
production saved-message reads/writes now use the strict
[document adapter](../lib/plan/saved-plan-document.ts). It preserves custom topic
case/spacing, language and unknown metadata, normalizes only known historical
aliases, retains supplied IDs and deterministically assigns missing IDs.

[saveEmergencyPlanData](../app/utils/storage-utils.ts) accepts a message array or
`{ messages }`, plus an optional phone. It replaces that partition's message
lists for explicit imports; it preserves metadata and other partitions.
`mutateEmergencyPlanData` atomically patches the latest messages for ordinary
edits. Phone resolution is explicit argument → `user_phone_number` → first
existing partition → `__unassigned__`; an explicit/stored phone never reads a
different partition. The sentinel is never stored as a real phone number.
Auth0 stores the phone separately as `user_info.phone`. P4's explicit scoped
publication is the new writer of an absent `user_phone_number`: it verifies the
native account/profile phone and refuses mismatches or ambiguous nonempty legacy
fallbacks. Existing selectors are never overwritten. This keeps old fallback
messages visible to the existing reader. P2–P4 forms use the account-bound draft
repository rather than the unscoped P1 helpers.

Current message storage uses XChaCha20-Poly1305 with an `RN1.` envelope, a random
nonce and a keystore-held key. Format `5` and released canonical keys remain
unchanged: `emergency_plan_data`, `emergency_data_chunk_count`,
`emergency_data_chunk_<n>` and `emergency_data_format_version`. Ciphertext chunks
are at most 1,800 characters; the bounded 4,096-chunk ceiling rejects oversized
records without truncation. The default key name is
`emergency_plan_encryption_key_aead`; the retired XOR key remains readable for
migration, and the base name is environment-configurable. Encryption failure
never writes plaintext.

[Saved record transactions](../lib/plan/saved-plan-record.ts) encrypt and verify
an undo snapshot before altering canonical data. One journal marker commits
after full native read-back; prepared recovery restores prior exact bytes/layout,
while committed recovery retains the new plan. Allocated copies are registered
under `saved_plan_undo_v1_*` and cleared before encryption keys during a full
wipe. Draft/saved writes share the reset fence so pending saves cannot recreate
a plan after reset. Failed cleanup retains clearing metadata for retry.

The loader reads versions 1–5/unversioned data and upgrades usable old records
without discarding metadata. `loadEmergencyPlanSnapshot` distinguishes empty,
ready and unreadable. The healthy `loadEmergencyPlanData` result stays
`{ messages }`; unreadable/incomplete/unsupported data throws a sanitized error
and cannot be overwritten by a normal save. If only optional upgrade fails,
readable retired messages remain available. Startup no longer performs an unused
plan read. Alert load failures report failed delivery under the existing
post-attempt wipe policy; they never produce an empty-plan success notice.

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
  payload construction. Keep explicit setup saves separate from maintenance autosaves.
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
- [Storage boundary tests](../app/utils/__tests__/storage-utils.test.ts) now use
  coherent stateful storage and valid document shapes, with explicit unreadable
  assertions. Child blur cancellation and awaited Review completion are covered
  in the editor tests.
- [Legacy storage integration](../app/utils/__tests__/legacy-plan-compatibility.test.ts)
  retains real encryption and exact messages across all released formats. The
  [saved store tests](../lib/plan/__tests__/saved-plan-store.test.ts) cover atomic
  concurrent edits, metadata/language/account preservation and reset races.
  [Record fault tests](../lib/plan/__tests__/saved-plan-record.test.ts) inject
  interruption before/after native writes, verify rollback/commit boundaries and
  retryable cleanup. These simulate native behavior; they do not prove actual
  iOS/Android keychain atomicity.
- [Alert integration](../app/components/__tests__/legacy-plan-alert.test.tsx)
  renders the real alert button, checks staged/rebuild payloads and real backend
  decrypt/hash/composition helpers, and verifies unreadable plans report failure
  with the current wipe policy. Only native/auth/context/transport boundaries
  are replaced; no backend handler, SMS or referral is invoked.
- [Main plan read-safety tests](../app/__tests__/main-plan-read-safety.test.tsx) cover failed reloads, stale callback guards and retry while retaining Alert access.
- No dedicated plan-import-option, preparation-page, confirmation or complete PlanTab
  test suites were found. The [E2E directory](../e2e/) contains only a placeholder;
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
On 2026-12-08 the additive draft gate passed **124 tests / 4 suites** via `npm run test:plan-creation`, and the compatibility gate passed **193 tests / 10 suites** (two new encryption-key concurrency/retry cases). Type-check now passes after correcting the AlertButton timer ref type. Scoped lint has no errors and eight existing unused-variable warnings in AlertButton. These latest results supersede the historical count/type-check status above. New draft tests use controlled SecureStore with real authenticated encryption where noted; they do not establish native atomicity or delivery.
CI uses Node 20. Treat mocks as limited evidence of
actual SecureStore/Auth0/native behavior and verify relevant flows on iOS and
Android after changing them.

The original codebase analysis changed documentation only. Later M1, M2, and
partial M3 implementation/validation are recorded in the linked migration plan.
The current account entry presentation and sequence have changed; saved-message
storage, alert delivery, and the legacy plan wizard described here remain in use.


P1b validation on 2026-12-08: `npm run test:plan-creation -- --silent` passed **236 tests / 7 suites**, and `npm run test:compatibility -- --silent` passed **187 tests / 10 suites**. The boundary storage suite was rewritten around valid stateful records and strict unreadable errors, replacing old mock-only assertions; the compatibility count is therefore lower than the earlier historical count. Real legacy-format round trips and exact alert payload checks remain. The focused editor/startup/navigation gate passed **192 tests / 8 suites**. Type-check and whitespace checks pass; scoped production/library lint reports **0 errors / 13 existing warnings**. Native keychain/released-binary/delivery verification remains outstanding. At the P1b checkpoint the questionnaire had no route consumers. The P2 guarded read/resume integration below supersedes that state.


P2 ownership/routing/scaffold: [owned draft operations](../lib/plan/owned-basic-plan-store.ts) bind encrypted questionnaire records to the native authenticated subject. Unbound/foreign records stay blocked with no contents; tombstones retain ownership. [Access handles](../lib/plan/basic-plan-access.ts) are revoked across asynchronous auth transitions, wipes and protected-route background/blur. [The Basic layout](../app/screens/emergency-plan/basic/_layout.tsx) gates children before native unlock and record reads. Native ID-token subject must match stored identity; old saved-message sending never invokes this requirement. P2's read-only landing has now been replaced by the P3 forms in the [Basic route](../app/screens/emergency-plan/basic/index.tsx), with preparation/import and protected saved-message options retained. [Branch descriptors](../lib/plan/basic-plan-steps.ts), [scaffold](../components/plan/BasicPlanShell.tsx) and [synthetic development preview](../app/basic-plan-preview.tsx) support that integration. Public FAQ/Settings exits use allowlisted main tabs; `tab=plan` alone cannot unlock saved messages, and incomplete Basic users cannot enter real Alert through shell navigation.

[AuthProvider](../app/utils/use-auth.tsx) now rejects superseded async checks, refreshes and verification responses; verification publishes only after onboarding IO, and logout hides visible account state immediately. These guards complement native session transitions and owned repository checks. [Metro](../metro.config.js) resolves `.cjs` packages as source so the normal preview bundle renders.

P2 validation on 2026-12-08: **583 tests / 25 suites** in the expanded plan-creation gate and **187 tests / 10 suites** in the compatibility gate pass; the existing layout/shell suites also pass **16 tests**. TypeScript, editor diagnostics and whitespace checks pass. Scoped production/library lint reports **0 errors / 5 existing unused-catch warnings**. The normal-config browser preview passed 390 × 844 and 390 × 568 render/overflow checks in nine locales, with bundled fonts and mirrored Arabic/Dari/Pashto navigation. Progress-label wrapping was fixed and visually rechecked in English/Arabic at simulated 200% text on the short viewport. Native credentials, unlock/background behavior, keyboards/accessibility and actual released-binary SMS remain unverified; browser and controlled native-bridge tests do not close those release gates.

P3 source forms: [native form views](../components/plan/BasicPlanSourceForm.tsx), [pure source transitions](../lib/plan/basic-plan-source.ts) and [the controller](../components/plan/BasicPlanSourceJourney.tsx) now implement six My Info/Medical steps with nine-locale copy. Empty entry remains memory-only until an explicit save; existing owned drafts use revision checks. No/Skip retains inactive values, Back/tab exits await persistence, conflicts require reload, and late async responses cannot replay a previous session. Only current-step draft fields change. At the P3 checkpoint, the post-medical handoff kept the working message wizard available; P4 below replaces it. Source answers do not automatically rewrite saved messages. The expanded gate passes **763 tests / 30 suites**, compatibility passes **187 tests / 10 suites**, and TypeScript/scoped lint pass. Native/released-client evidence remains open; the P3 plan records the explicit-save interruption boundary.

P3 browser verification passed **162 post-fix cases** across all six forms, nine locales and ordinary/short 390-pixel viewports, including conditional Yes fields. Local flow, three sheets/focus restoration, all-locale 200% field-label spacing and RTL numeric alignment were checked. The shared [Field](../components/ui/Field.tsx) now reserves measured wrapped-label height; [Sheet](../components/ui/Sheet.tsx) uses DOM focus on web and keeps native accessibility handles on iOS/Android. Account/phone/design-preview regressions pass **14 tests / 4 suites**. These are synthetic browser checks; native unlock, software keyboards, accessibility and real delivery remain separate acceptance work.


P4 Personal Message: [pure generation/contact rules](../lib/plan/personal-message.ts),
[message editor](../components/plan/PersonalMessageForm.tsx), [shared contact sheet](../components/plan/PersonalContactSheet.tsx)
and [publication/recovery](../lib/plan/personal-message-store.ts) are connected to the
protected route. Nine-language generated templates are separate from exact custom
prose. Account-owned contacts remain reusable, while each selected recipient and
saved message keeps its own reviewed snapshot. The development preview exercises
the same controller using synthetic memory-only saves. See the [P4 implementation
notes](./plan-creation-implementation-plan.md#implemented-p4--personal-message-contacts-and-compatible-publication-2026-12-09)
for separate publication commit points, legacy conflict review, native privacy
handling, verification and remaining acceptance checks. The final P4 plan gate
passes **1,013 tests / 37 suites**; compatibility passes **187 / 10**, account/preview
regressions pass **21 / 5**, and TypeScript/scoped lint/editor diagnostics pass.

P4 browser verification passes **170 synthetic checks** across nine locales, normal/short
screens, simulated 200% English/Arabic text, and explicit in-app contact/phone
selection. No uncaught page errors or horizontal overflow occurred. These checks
use memory-only preview data; native permissions/keyboards and released-client
delivery remain open acceptance work.


P5 has-lawyer branch: [legal domain rules](../lib/plan/basic-plan-legal.ts),
[conditional form](../components/plan/BasicPlanLegalForm.tsx), [optional sharing](../components/plan/SharedLegalContactForm.tsx),
[fixed-recipient message editor](../components/plan/LegalMessageForm.tsx) and
[compatible Legal publication](../lib/plan/legal-message-store.ts) now replace the
Yes branch's interim handoff. Lawyer edits require explicit recipient review and
never rewrite custom prose; shared contacts remain text-only snapshots. Source,
message, save confirmation and actual branch Back/resume are connected through
the protected controller. See [P5 implementation notes](./plan-creation-implementation-plan.md#implemented-p5--has-lawyer-branch-and-legal-message-2026-12-09)
for compatibility, verification and the historical P5 checkpoint. P6/P7 are implemented
below; native and released-client acceptance remains open.

P5 verification: **1,262 plan tests / 43 suites**, **187 compatibility tests / 10
suites**, and **21 account/preview regressions / 5 suites** pass. TypeScript, scoped
lint, editor diagnostics and whitespace checks pass. First-view Legal baseline
capture, changed-lawyer review, shared-contact isolation and pending/canonical
recovery have focused regressions. Native and released-client acceptance remains
P8 work.

P5 browser verification passes **187 synthetic checks** across nine locales,
ordinary/short screens and simulated 200% text. The final targets exercise
first-viewed and published lawyer changes, explicit recipient review, optional
sharing and No/Unknown handoffs. Shared checkbox/radio ARIA states and long
translated navigation-label wrapping are corrected. Native font scaling,
keyboards, permissions and actual delivery remain separate P8 acceptance work.


P6 No/Unknown support branch (2026-12-09): [support rules](../lib/plan/basic-plan-support.ts),
[offer](../components/plan/LegalSupportOfferForm.tsx), [full intake](../components/plan/LegalSupportIntakeForm.tsx),
[native permission adapter](../app/utils/legal-support-location.ts) and
[owned eligibility repository/alert reader](../lib/plan/legal-support-store.ts) are connected to the
protected journey and synthetic preview. The intake retains current required owner/DOB/contact/email
fields and adds country; it does not ship an unapproved reduced NILRA contract. DOB uses explicit
MM/DD/YYYY input and ISO payload dates, retaining invalid/partial edits. Intake contacts are snapshots,
not automatic recipients. Consent, observed foreground authorization and actual alert-time coordinates
are separate. Setup only checks/requests permission; final save rechecks it without collecting coordinates.

The existing encrypted Basic Plan record now optionally includes protected `legalSupportEligibility`.
Absent preserves legacy intake behavior; disabled suppresses stale legacy fallback; only explicit full
intake save enables an immutable reviewed snapshot. Generic saved branch/intake edits and discard withdraw
eligibility, and flipping an answer back does not reactivate it. The compatible AlertButton adapter
checks account/session ownership and withdrawal after async boundaries while retaining legacy SMS
composition. Optional unreadable/slow eligibility cannot indefinitely block saved-message delivery.
Coordinates stay ephemeral for P6 alerts, and new data is never copied to plaintext `additionalLegalHelp`.
No direct HRF contact consent is inferred. Existing backend endpoints, credentials and wire contracts remain unchanged.

Next Steps requires a successful intake commit; acknowledgement separately saves Heads Up. Restored invalid
answers open correction, and stale callbacks cannot activate a different screen. At the P6 checkpoint,
Heads Up retained the legacy completion handoff; P7 below replaces it. P6 checkpoint verification:
**1,484 plan tests / 49 suites**, **194 compatibility tests / 10 suites**,
TypeScript, scoped ESLint, editor diagnostics and whitespace checks pass. Browser coverage passes **175 synthetic
checks plus 10 final cold checks**, all nine locales, short screens, RTL and simulated 200% text, with no page
errors or horizontal/label overflow. Native OS permissions/keyboard/font scaling/accessibility, translation
proofreading and released-binary/real delivery acceptance remain P8. No real alert/referral or deployment was performed.

P7 Heads Up and durable completion (2026-12-09): [Heads Up](../components/plan/BasicPlanHeadsUp.tsx),
[Complete](../components/plan/BasicPlanComplete.tsx), [pure readiness/permission rules](../lib/plan/basic-plan-completion.ts),
[owned completion repository](../lib/plan/basic-plan-completion-store.ts) and
[clipboard adapter](../app/utils/basic-plan-clipboard.ts) now finish the protected creation journey.
The full existing invitation/SMS-source/rates/STOP copy is reused. Clipboard success is awaited and verified;
failure offers selectable text and manual copy. Copying never grants permission or gates Finish.

The checkbox records an explicit review of published Personal recipients and, only for the Yes-lawyer branch,
the fixed published lawyer recipient. Intake-only contacts and shared lawyer-message content are excluded.
The display deduplicates matching name/phone pairs while the encrypted proof retains message/topic/recipient
assignments. Changed recipient identity, name, phone or assignment invalidates the review. Finish checks all
addressed source/legal requirements, exact published message snapshots and accepted support eligibility.
Existing custom prose remains authoritative, and legacy sending does not acquire new profile requirements.

Explicit Finish verifies native account/phone/session ownership, revision and canonical saved messages under
the mutation lock. It commits an encrypted `pending-projection` marker, writes/verifies the existing
`emergency_plan_completed="true"` flag, then commits `complete`; success appears only after that sequence.
An uncertain projection retains retry/reload/correction, with an explicit abandon-for-review operation that
preserves saved messages. Canonical Personal/Legal conflicts require an explicit saved-message reload.
Acknowledgement is independently durable before closing or leaving the modal; failure leaves it open with
recovery. New source/message/eligibility changes invalidate the new milestone, while cursor-only navigation
preserves it. Existing legacy readiness is not cleared by that invalidation.

Heads Up Back returns to the actual lawyer-message, accepted-intake or declined-offer branch. Practice sets
demo mode before the first AlertButton mount and exits back to the guarded Basic route, without converting
that button into real-alert mode. More Messages uses the protected intended-tab contract into the existing
[PlanTab](../app/components/PlanTab.tsx), retaining all seven topics, multiple messages and Add actions while
M6 maintenance is pending. URL flags alone cannot expose private messages. Plan Options exposes preparation,
import and protected saved messages during creation, and the existing secure-copy route after durable
completion. Existing completed legacy plans retain main/secure-copy access. Optional completion recovery is
a bounded read-only routing hint; it must not become a saved-message sending gate.

P7 focused UI verification passes **33 tests / 2 suites**, and browser verification passes **123 synthetic
checks** across all nine locales at 390 × 844 / 390 × 568 and simulated 200% text, plus English/Arabic
branch/destination checks. Full invitation, optional copy, explicit permission, modal focus, legal Back,
dismissal/re-entry and short-screen actions were exercised without page errors or horizontal/text overflow.
The preview uses synthetic memory-only state; it imports no native storage/credentials/referral/SMS transport.
Native clipboard and permissions, actual font scaling, VoiceOver/TalkBack, draft-translation proofreading and
released-binary/upgraded-install/observed delivery acceptance remain P8. Setup, copy, Finish and destination
navigation do not send SMS/referrals, obtain alert-time coordinates or wipe data.


P7 final aggregate verification: **1,740 plan tests / 55 suites**, **198 compatibility tests / 10 suites**,
plus the focused route/main/clipboard/actual-demo group **120 / 4**, pass. New completion coverage includes
72 pure cases, 60 repository cases and 28 controller boundaries. TypeScript, scoped ESLint, editor
diagnostics and whitespace checks pass. Optional startup/referral reads now use a verified read-only peek
outside the saved-message mutation queue; it never initializes keys, rechecks the committed pointer and
captures the reset epoch. Real storage regressions hold optional pointer/key reads unresolved while canonical
message loading still completes. The new-user pending-projection routing hint uses the prior legacy-readiness
state and stored owner only; the protected destination still performs native admission. Legacy, foreign,
unreadable and timed-out hints retain established main access. No native credential refresh or new profile
requirement is introduced to the emergency path.


### P8 local acceptance checkpoint (2026-12-09)

[P8 acceptance](./plan-creation-acceptance.md) is in progress. The new
[publication-to-alert integration suite](../app/components/__tests__/basic-plan-publication-alert.test.tsx)
joins real encrypted/recoverable repositories, Personal/Legal publication, completion, AlertButton and server
decryption/expansion behind controlled native/auth/transport boundaries. Six cases preserve exact legacy
messages across all seven topics, multiple messages and all three legal branches; they cover draft isolation,
interrupted publication recovery, cancellation/retry, explicit support withdrawal, cleanup and stale saves.
Both package gates include it: **1,753 plan tests / 56 suites** and **204 compatibility tests / 11 suites**
pass (overlapping coverage, not additive). TypeScript, scoped ESLint, editor diagnostics and whitespace pass.

Native preview testing exposed large Dynamic Type fixed-chrome starvation and Android contact-keypad overlap.
[BasicPlanShell](../components/plan/BasicPlanShell.tsx) uses a single scroll for header/form/actions/navigation
at OS font scale >=1.5; keyboard height alone does not change the layout or remount focused inputs.
[ProgressHeader](../components/ui/ProgressHeader.tsx) adds opt-in stacked labels with natural native RTL
alignment and semantic Back placement; existing account/default header composition stays in row mode.
[Sheet](../components/ui/Sheet.tsx) uses padding avoidance on both native platforms and releases modal
accessibility exposure as visibility ends. Fresh native retests cover repeated editor/contact exposure.

These are current-development native views with memory-only adapters. Native OS clipboard/Contacts/location,
actual guard/Keychain/Keystore persistence, physical VoiceOver/TalkBack, language proofreading and identified
released-client/upgraded-install/observed SMS/callback/referral acceptance remain open in the ledger. No
archived released artifacts or Git release tags were found under the repository. Preserve legacy service
contracts and use separate dedicated test identities: current server registration revokes other active
credentials for the same Auth0 user. No service deployment or real alert/referral was performed in P8.
