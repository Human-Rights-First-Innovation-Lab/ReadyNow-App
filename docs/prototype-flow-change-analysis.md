# Prototype comparison: onboarding and plan creation

Inspected: 2026-11-30. This is an implementation-planning reference, not an approved product specification.
The redesign is a substantial change to plan structure, navigation, and editing, rather than a screen reskin.
No production application code was changed for this analysis.

For the proposed screen mapping, delivery milestones, dependencies, and acceptance
criteria, see the [UI migration plan](./ui-migration-plan.md).

## Evidence and interpretation

- **Current production:** the checked-out Expo/React Native implementation, summarized in [codebase context](./codebase-context.md).
- **Observed prototype:** the React/Vite application in [App.tsx](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/src/App.tsx>), including its simulated behavior and defects.
- **Draft intent:** the [experience design specification](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/readynow-xd-spec.md>), dated 2026-10-28 and marked draft for review.
- **Recommended:** implementation sequencing and safeguards inferred from comparing those sources. These are recommendations, not evidence of approval.
- The draft distinguishes Required, Proposed, Prototype-only, Existing-production dependency, and Blocker. Its unresolved decisions must remain explicit.
- Team source review covered the prototype application and draft specification, plus production onboarding, plan editing, storage, alerts, and integration code.
- Browser verification at 390 × 844 exercised one new-user path with synthetic Test Person/Alex data: skip optional profile steps, choose No lawyer, decline support, finish Heads Up, reach Basic Plan Complete, then open Messages and the Plan menu.
- Other legal branches, returning-user editing, export, and alert behavior were source-reviewed; they were not all exercised in the browser.
- No production tests, device flows, live authentication, real alerts, or NILRA submissions were run for this comparison. No real alert was triggered during browser verification.

The production [US-only phone decision](./international-phone-numbers.md) and [contribution scope](../CONTRIBUTING.md) already answer the draft's international-number question for this redesign's baseline: preserve the existing US-number scope unless Product intentionally changes it.
Country-code support is not an implied redesign requirement. Clear US-only validation/copy can be considered separately from adding international support.

## Current production journey

Observed normal signup:

1. Welcome with language selection → About → How it works → Privacy → Create account.
2. Auth0 SMS request → six-digit OTP → optional crash-reporting choice.
3. Emergency-plan intro → Preparation 1 → Preparation 2 → import-or-create choice.
4. Legal-support question first: lawyer message setup, or optional NILRA intake.
5. Personal Emergency message setup → additional-topic selection → selected topic editors.
6. Whole-plan Review → saved modal → contact heads-up/confirmation → Secure copy → main.

Production supports multiple messages per topic and seven canonical topics. An encrypted message collection and a separate NILRA intake are the principal saved plan records.
There is no structured owner/medical/child profile equivalent to the prototype's model.
Onboarding completion and plan completion are separate flags; neither stores the current wizard step.
Startup and OTP choose different destinations for an onboarded user whose plan is incomplete.
See [startup](../app/index.tsx), [OTP](../app/otp-verification.tsx), and [current routing details](./codebase-context.md#startup-authentication-and-completion-state).

## Observed prototype first-time and Basic Plan journey

The prototype's first-time entry is Welcome → Get Started → value proposition → Create Account → About Your Emergency Plan → Basic Plan.
Its Create Account accepts a formatted ten-digit US phone number, then navigates directly onward.
It neither verifies the number nor passes it into the plan. Login directly loads a completed sample profile and opens the Emergency Plan menu.
Those account behaviors are demonstrators, not replacements for production authentication.

The Basic Plan runs in this order:

1. **My Information:** first, middle, and last name. First and last name enable Continue; there is no Skip.
2. **A-number:** Yes/No, with conditional number input. A choice enables Continue, even if Yes has no number; Skip is available.
3. **Key Documents:** multiline location description. Nonblank text enables Continue; Skip is available.
4. **Medications:** Yes/No, with conditional details. A choice enables Continue, even if Yes has no details; Skip is available.
5. **Doctor:** Yes/No, with conditional name and phone. A choice enables Continue, without requiring those details; Skip is available.
6. **Other Medical Needs:** multiline text. Nonblank text enables Continue; Skip is available.
7. **Personal Message:** generated draft and explicit recipient selection. At least one selected contact enables Save Message; there is no Skip.
8. **Legal Support:** complete one of the branches below. Saving Personal Message enters this flow before the Heads Up step.
9. **Heads Up:** explain the sender number and offer copy. Finish is always enabled; copying is not required.
10. **Basic Plan Complete:** offer Practice Alert Button or Continue to More Messages.

The progress header has My Info, Medical, Message, and Legal sections, each occupying one quarter of the bar.
My Info and Medical each contain three steps. Legal substitutes branch-specific counters.
The prototype's Skip action clears the values for the current optional step and advances.
Ordinary Yes/No toggles hide conditional values without clearing them.

Draft intent differs in several places: optional text fields should not become compulsory through misleading Continue rules; skipped steps should count as addressed; Back should preserve work; required-field and error accessibility must be implemented.
These refinements need resolved behavior and acceptance criteria rather than copying the prototype's enablement expressions.
See [Basic Plan behavior](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/readynow-xd-spec.md>) and [wizard implementation](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/src/App.tsx>).

## Observed Legal Support branches and integration gap

- **Yes, has lawyer:** collect lawyer name and phone, optional practice → optionally select one existing emergency contact to share → review Legal Support Message → Save Message.
- **No or Unknown, accepts support:** offer NILRA connection consent → require country of birth and enabled location sharing, with optional DOB → Next Steps → continue.
- **No or Unknown, declines support:** mark questions addressed and return directly to the invoking flow. No lawyer SMS message is created.
- From Basic Plan, completion advances to Heads Up; from the Plan menu it returns there; from Messages it returns to Messages.
- The lawyer is the fixed Legal Support Message recipient. The optional shared contact is message content, not an additional lawyer-message recipient.
- The prototype automatically sets location sharing true when the user accepts the connection offer. Its checkbox is not an operating-system permission or proof that a location can be obtained.

Production currently starts with this branch, rather than placing it after Personal Message.
Its lawyer path uses [legal-support-setup](../app/screens/emergency-plan/legal-support-setup.tsx) and free-form messages; its No/Unknown path opens [optional-legal-support](../app/screens/emergency-plan/optional-legal-support.tsx).
The prototype adds structured lawyer details, a shared-contact relationship, explicit decline, and a support Next Steps screen.

The prototype form cannot simply replace [LegalSupportForm](../app/components/LegalSupportForm.tsx).
Production's normal Save requires owner first/last name, valid DOB at age five or older, an emergency-contact name with at least two words, a nonblank phone with a minimum string-length check, and valid email; A-number is optional but validated if present.
Country and relationship are not currently required by that validator. The prototype instead requires country and location, omits NILRA emergency-contact name/phone/email collection, and makes DOB optional.
Prototype DOB entry is formatted MM/DD/YYYY; production `dateOfBirth` is ISO YYYY-MM-DD. These must be transformed and validated explicitly.
Structured lawyer sharing is separate from the emergency contact supplied to NILRA; selecting a Personal Message recipient does not automatically supply or authorize NILRA contact data.
See [NILRA transformation](../app/services/nilra-api.ts) and [alert payload construction](../app/components/AlertButton.tsx). The [NILRA proxy](../twilio/functions/nilra-api.js) does not establish that the external service accepts the prototype's reduced field set.

Recommended: approve the actual intake data package and consent semantics before changing this branch's persistence or payload.
The draft leaves NILRA consent/withdrawal, DOB/country requirements, location acquisition timing, and whether location may be mandatory unresolved.
Do not infer renewed consent from a legacy default, a selected contact, or a prototype checkbox. Saving setup must remain distinct from submitting an alert-time referral.
Current alert code submits NILRA when saved `additionalLegalHelp` exists; `has_legal_support` does not gate that submission. A new decline/change action must govern active referral eligibility, or an old intake could still submit.
Retaining approved historical information and disabling an active referral are separate responsibilities; merely preserving the old final intake is insufficient.

## Observed completed-plan navigation

The Plan tab becomes an Emergency Plan menu with six destinations:

- **My Info:** consolidated owner identity, A-number, documents, medication, doctor, medical needs, and insurance.
- **My Family:** child records with identity, school/pickup details, allergies, medications, insurance, and other needs.
- **Legal Support:** structured answers/details, with access to the legal flow when not yet addressed.
- **Messages:** separate Personal, Legal, and Child Care entries and completion indicators; additional future topic rows are not all implemented.
- **Contacts:** a shared ReadyNow contact list with independent Personal and Child Care recipient assignments.
- **Share:** native-browser sharing/clipboard and JSON download in the demonstrator.

Before Basic Plan completion, Plan returns to the wizard and Alert opens Practice. After completion, Plan opens the menu and Alert opens the real-alert surface.
FAQ and Settings are visible no-op controls in the prototype. Production destinations must remain connected.
My Info offers a prompt to review Personal Message after certain changes; insurance enters the generated draft through this explicit review action.
My Family and Child Care introduce reusable child records and a guided caregiver message rather than only a free-form Child / Family Care topic.

## Required implementation areas in production

These are affected areas, not an instruction to replace the Expo app with the prototype's web stack.

- **Entry presentation:** [welcome](../app/screens/welcome/welcome.tsx), [about](../app/screens/welcome/about.tsx), [how it works](../app/screens/welcome/howitworks.tsx), [privacy](../app/screens/welcome/privacy.tsx), and [create account](../app/screens/welcome/createaccount.tsx).
- **Unified route decisions:** [startup](../app/index.tsx), [OTP](../app/otp-verification.tsx), [phone reauthentication](../app/phone-auth.tsx), and [main](../app/main.tsx). Preserve `returnTo="plan"`, intended-tab consumption, device-lock checks, and crash-consent insertion.
- **Wizard entry and order:** [intro](../app/screens/emergency-plan/index.tsx), [Preparation 1](../app/screens/welcome/beforeyoustart1.tsx), [Preparation 2](../app/screens/welcome/beforeyoustart2.tsx), and [import option](../app/screens/welcome/plan-import-option.tsx). Decide where preparation guidance and import remain discoverable.
- **Basic/optional split:** [personal setup](../app/screens/emergency-plan/personal-message-setup.tsx), [additional topics](../app/screens/emergency-plan/additional-topics.tsx), [topic setup](../app/screens/emergency-plan/topic-message-setup.tsx), [review](../app/screens/emergency-plan/review.tsx), and [confirmation](../app/screens/emergency-plan/confirmation.tsx).
- **Plan menu and editors:** [main](../app/main.tsx), [PlanTab](../app/components/PlanTab.tsx), [MessageSetup](../app/components/MessageSetup.tsx), and [EmergencyPlanBottomNavigation](../app/components/EmergencyPlanBottomNavigation.tsx), plus new structured owner/family/contact screens.
- **Legal paths:** [legal question](../app/screens/emergency-plan/legal-support-question.tsx), [legal messages](../app/screens/emergency-plan/legal-support-setup.tsx), [optional intake](../app/screens/emergency-plan/optional-legal-support.tsx), [LegalSupportForm](../app/components/LegalSupportForm.tsx), and [NILRA service](../app/services/nilra-api.ts).
- **Persistence and compatibility:** [storage](../app/utils/storage-utils.ts), [transforms](../app/utils/emergency-plan-utils.ts), [encryption](../app/utils/encryption-utils.ts), [saved contacts](../app/utils/saved-contacts-store.ts), and [fresh-install reset](../app/utils/fresh-install-reset.ts).
- **Topics and language:** [canonical topics](../app/types/all-topics.ts), [default messages](../app/utils/default-messages.ts), [translation registry](../app/translations/index.ts), and [app settings](../app/utils/app-settings.tsx).
- **Export/import and alerts:** [secure copy](../app/screens/emergency-plan/secure-copy.tsx), [PlanTab](../app/components/PlanTab.tsx), [import option](../app/screens/welcome/plan-import-option.tsx), [AlertButton](../app/components/AlertButton.tsx), and [alert client](../app/services/alert-api.ts).

## Native visual implementation scope

Observed prototype visuals use a 390 px portrait reference, Material-style controls, segmented progress, persistent navigation, and privacy/example sheets.
Its [asset map](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/src/App.tsx>) references the supplied image family: `pitch-crop.png`, `83205.png`, `1b2b2.png`, plus SVG brand and interface icons in the prototype's public assets.
Use those assets as design references and confirm the intended source/resolution before bundling them into the native app.
The [prototype CSS](</Users/jungraejang/Downloads/ReadyNow! App Design Update Prototype/src/index.css>) is web styling, including remote font loading; it is not directly reusable as React Native layout.
Recommended: extend [shared buttons](../app/components/Button.tsx), [inputs](../app/components/EnhancedTextInput.tsx), [global styles](../global.css), and [theme configuration](../tailwind.config.js), then create reusable native progress, choice, contact-picker, and sheet components.
Replace DOM/contentEditable, browser clipboard/share/download, and browser font mechanisms with native equivalents. Respect safe areas, keyboard avoidance, large text, accessibility, and short-screen scrolling.

## Recommended domain and save model

Separate structured source information from the actual reviewed messages that an alert will send.
Recommended records include owner profile/medical data, children, lawyer/legal answers, consent, contacts, messages, recipient relationships, and wizard progress.
These are proposed responsibilities, not a finalized storage schema.

- Keep stable message IDs and canonical topic identities. Preserve multiple messages within each topic even where the prototype displays one entry.
- Give shared contacts stable IDs and independent message assignments. Production currently embeds contact snapshots inside messages; the unused saved-contacts store is not yet an integrated address book.
- Preserve legacy display names rather than guessing first/last-name splits, and avoid silently merging different contacts solely because they share a phone number.
- Track generated draft content separately from saved custom text, including enough source/template version information to offer a reviewable update.
- Not Now must leave the saved message unchanged. Reviewing a new draft should not commit it until Save succeeds.
- Explicitly define whether saved recipients resolve current contact details or retain a reviewed snapshot; contact edits must not silently change an alert destination.
- Keep form drafts distinct from saved records. Back, Cancel, Skip, Save, backgrounding, and authentication interruption need consistent rules.
- Derive message readiness from saved content and valid recipients; keep Basic Plan completion independent of the currently displayed editor step. The draft expects required messages with zero recipients to need attention and block real activation until repaired.
- Mark optional wizard steps as answered, skipped, or not applicable. Do not equate absence of optional text with an incomplete plan.
- Serialize writes or use one plan-state update boundary. Current [MessageSetup](../app/components/MessageSetup.tsx) blur writes and parent whole-record saves can compete.
- Alert creation must use the saved snapshot, never arbitrary unsaved editor or generated DOM content.

## Prototype defects and gaps to avoid porting

These are observed source behaviors, not desired production requirements.

1. Personal, Legal, and Child Care message editors use `contentEditable` without capturing edited text. Save navigates or toggles completion; it does not preserve customized prose.
2. Source data regenerates messages on re-entry. The My Info Not Now route therefore does not implement the draft's promise to preserve previously reviewed text.
3. My Info updates parent state on each keystroke. Its change detector ignores cleared strings and Yes-to-No changes, so removals may never prompt for review.
4. Basic completion is `prefill || step >= 8`. Editing Personal Message sets step 6, temporarily making a newly completed non-fixture plan incomplete and changing Alert to Practice.
5. Back from Heads Up decrements to Personal Message, skipping the preceding Legal stage. Back from the initial My Info screen unmounts the plan and loses its React-memory data.
6. School/medical Skip in Child Care clears values, including during editing. Deleting the final child or recipient can leave completion flags true rather than Needs attention.
7. Legal message generation uses the raw A-number even if My Info's Has A-number choice is No. Generated-field inclusion rules are inconsistent across message types.
8. Heads Up displays a full message but copies only one sentence, reports success before awaiting the clipboard, and shows placeholder sender `999-999`.
9. Placeholder examples populate empty fields on Tab. Account, contact, doctor, and lawyer phone validation do not establish SMS reachability; several only require nonempty text.
10. Contact import inserts Ana Lopez. Login and account creation are simulated. FAQ, Settings, About NILRA, and document guidance include no-op controls.
11. Share exports raw source JSON without saved message bodies, recipient assignments, shared-lawyer-contact selection, completion state, or a schema version. It cannot restore the represented plan faithfully.
12. The privacy sheet's SMS-encryption and alert-only disclosure claims are unverified and conflict with the available source-data share/export action. Copy needs factual review.
13. Legal progress assumes a four-stage No/Unknown branch even when support is declined after two stages. Progress must reflect the selected path.
14. Prototype modal/error/permission behavior does not establish production keyboard, screen-reader, device-Back, focus restoration, offline, or retry behavior.
15. Consolidated Legal Support editing treats an unanswered NILRA choice (`null`) like a decline when enabling Save, unlike the wizard's explicit choice requirement. Re-entry needs the same consent rules as first-time setup.

## Alerts and sharing are integration work

Observed production holds both real and demo alerts for 1.5 seconds and uses a three-second countdown.
The prototype uses a 1.5-second real hold, three-second practice hold, and five-second countdown; these timing changes are draft decisions, not approved constants.
The prototype's timer alone produces “sent” and “wiped” claims without contacting a service or deleting data.
Its post-send “I pressed it by accident” action then claims nothing was sent. That is not a valid cancellation contract.
Preserve the real staging/fire handoff and honest delivery uncertainty in [AlertButton](../app/components/AlertButton.tsx) and [alert client](../app/services/alert-api.ts).
The current grouped SMS contract can receive rendered saved messages without adopting the prototype's structured records on the server. Profile/family records alone do not require a new SMS payload schema.
However, [the alert backend](../twilio/functions/alert.js) appends a supplied location to every SMS group. Legal-only location sharing would require an explicit client/backend contract change.

Production currently wipes plan data after the alert attempt resolves, including failed handoff; the prototype cannot be used to redefine that policy implicitly.
Practice must continue to bypass SMS, NILRA, location acquisition, and wiping. UI redesign must not route a practice path into real side effects.
The redesign should preserve current readable secure-copy/import compatibility while defining a complete, versioned restore format if JSON export is added.
Sensitive source-data sharing needs an explicit data preview, recipient choice, failure handling, and approved privacy copy.

## Recommended secure migration and continuity

- Add versioned structured records without parsing medical/child identities out of legacy free-form messages or overwriting those messages with defaults.
- Preserve all existing messages, contacts, topic names, IDs where available, language, legal intake, completion state, and user-authored content.
- Preserve all nine existing languages: `en`, `es`, `kr`, `fr`, `ht`, `zh`, `ar`, `dr`, `ps`. English-only design work does not authorize a localization regression.
- Preserve all topics, including Personal Emergency, Legal Support, Child / Family Care, Elderly Dependent Care, Pet Care, Work Absences, and Other.
- Map legacy completed plans to a usable completed state; do not force existing users to reconstruct a new Basic Plan to view their plan.
- For ambiguous or incomplete legacy state, preserve the data and offer review/resume. Do not fabricate missing structured fields or consent history.
- Retain authenticated phone ownership and the existing phone-keyed storage partitions. Resolve the current `user_phone_number` versus `user_info.phone` ownership ambiguity deliberately.
- Extend authenticated encryption, chunking, format versioning, and failure behavior to new sensitive records through an explicit storage design.
- Keep the new business/domain schema version distinct from the existing encrypted storage format `5`; changing the data model does not itself require replacing the encryption envelope.
- Make migration idempotent and recoverable; verify the migrated read before replacing the usable source record, and define mixed-version/rollback behavior.
- Cover final and draft intake, owner/child data, contacts, message relationships, progress, and new keys in wipe/sign-out/post-alert policies. Current generic resets omit `additionalLegalHelp_draft`.

## Recommended implementation sequence

1. **Resolve contracts:** confirm the screen map, Basic Plan readiness, source/custom message behavior, legal data/consent, sharing, and existing-user mapping. Classify changes as Preserve, Modify, Add, or proposed Deprecate. Preserve the documented US-phone scope unless separately changed.
2. **Build the state foundation:** versioned domain types, saved/draft boundaries, contact relationships, deterministic route resolver, migration, and serialized persistence. Test compatibility before changing entry routing.
3. **Implement first-time Basic Plan:** new presentation, owner/medical steps, generated Personal draft, explicit recipients, legal branches, Heads Up, completion milestone, and resumable progress.
4. **Implement maintenance:** Plan menu, My Info review prompt, family/Child Care, legal details, contact assignment, message statuses, and all existing-topic access.
5. **Integrate production services:** preserve authentication/device access, readable import/export, notifications/demo entry, actual NILRA transformation, and real-alert side effects. Treat export format changes as a separate compatibility concern.
6. **Validate and roll out:** focused tests, migration fixtures, iOS/Android manual flows, accessibility checks, existing-language checks, and recoverable rollout. Update [codebase context](./codebase-context.md) to describe the resulting implementation.

## Acceptance coverage for implementation

- New signup retains phone verification, errors/resend, crash consent, and reviewer/reauth routing while entering the intended redesigned first step.
- Completed and incomplete returning users land consistently after cold start, OTP, app upgrade, sign-out/relogin, and plan wipe.
- Every optional Skip/Back/resume path preserves the approved saved/draft semantics; interruption at each step does not lose committed work.
- Personal Message needs explicit recipients, saves custom prose, preserves multiple messages, and does not send anything during setup.
- Test Yes lawyer, No/Unknown with acceptance, and No/Unknown with decline; preserve entry/return context and approved consent/location requirements.
- My Info additions, corrections, removals, and Yes/No changes trigger the agreed review rule; Not Now preserves saved text and recipients.
- Contact edits/deletes update every affected assignment; zero-recipient and last-child deletion states require attention without silently reporting readiness. A required message with no recipients blocks real activation under the draft's proposed experience contract.
- Legacy encrypted/chunked plans, optional intake/drafts, all topics, unknown text, duplicate display names, languages, and IDs survive migration and rollback tests.
- Readable export/import remains compatible; any new restore format round-trips source data, saved messages, recipients, legal state, and version information.
- Practice has no network referral/SMS/location/wipe side effects; real countdown cancellation sends nothing; handoff failure/unknown outcomes show accurate status.
- New records are removed by the approved reset paths; save/decryption/permission/share failures preserve recoverable work and explain the next action.
- Screen-reader announcements, focus, large text, keyboard/device Back, safe areas, and short-screen scrolling work on supported iOS/Android devices.

Existing suites and their limitations are listed in [test context](./codebase-context.md#existing-tests-and-verification-limits). New end-to-end coverage is needed for these connected flows.

## Decisions still requiring confirmation

- Final first-time/import/preparation placement; completed-user migration and incomplete-user resume rules; exact Basic Plan readiness definition.
- Which optional fields require explicit answers; A-number validation; consistent name validation in setup and editing. US-only phone scope is already documented; only a deliberate scope change reopens international support.
- Durable generated/custom message representation, source-removal behavior, legal details added after Personal review, and contact snapshot versus reference semantics.
- NILRA-required fields, DOB/country rules, consent/withdrawal records, location necessity/timing, and lawyer verification.
- Scope and timing of additional topics, non-child dependents, last-child deletion, and zero-recipient readiness handling.
- Hold/countdown durations, delivery/cancellation wording, post-alert deletion, and handling of failed or unknown handoff.
- Secure share/restore contract, source-data disclosure, retention/logout policy, and rollout/rollback behavior.

The draft specification already registers these categories as blockers or proposals. This analysis identifies implementation impact; it does not resolve them by treating demonstrator behavior as approval.
