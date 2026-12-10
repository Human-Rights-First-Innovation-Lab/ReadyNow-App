# ReadyNow UI migration plan

Status: the M1 visual foundation, M2 compatibility tests plus encrypted drafts and compatible saved-message transactions (P1a/P1b), an M3 account presentation/routing slice (P2), and M4 source forms plus Personal Message/contacts/publication (P3/P4) are implemented. Real entry screens use the Figma account views and a shorter pre-account sequence. Six My Info/Medical forms now use account/session guards, encrypted draft saves and resume. Personal Message has generated/custom prose, explicit recipients and a compatible durable save. P5 implements the Yes-lawyer branch with optional shared contact and fixed-recipient Legal Message. P6 implements the No/Unknown support offer/full intake, protected encrypted referral eligibility and Next Steps. P7 implements Heads Up, permission for reviewed published Basic recipients, durable completion and guarded Practice/More Messages destinations. Delivery contracts remain in use. P8 native/released-client acceptance and M6 maintenance remain open; implemented slices do not by themselves close M2, M3, M4 or M5 acceptance.
Based on [prototype flow analysis](./prototype-flow-change-analysis.md) and [current codebase context](./codebase-context.md).
The [Figma Basic Plan creation analysis and implementation plan](./plan-creation-implementation-plan.md), inspected on 2026-12-08 from section `4014:867`, refines M2–M5 with screen states, design differences, source changes and independently reviewable delivery slices. Its implemented P1–P7 sections record current source and verification. P8 local acceptance has started in the [acceptance ledger](./plan-creation-acceptance.md); connected native and released-client checks remain open. The original design analysis alone is planning evidence.
The aim is to deliver the new onboarding, Basic Plan, and maintenance experience inside the existing Expo/React Native application.
Milestones describe dependencies and verifiable outcomes, not dates, estimates, or approvals already obtained.
Release requirement: users who keep an existing app version must remain able to send their saved emergency messages after the new UI ships; updating the app is optional for continued delivery.

## Scope and sequencing

M1 (native design kit) and M2 (data/navigation compatibility) can proceed in parallel.
M3 follows their entry-related outputs; M4 follows their plan-state outputs; M5 completes the Basic Plan.
M6 adds maintenance in reviewable slices. M7 completes alert presentation, integrated verification, and release preparation.
Integrate relevant accessibility, language, and failure checks in every milestone rather than postponing them to M7.
The legal, message-regeneration, share-expansion, and alert-policy gates below apply only to the affected slices; unrelated work can continue.

Preserve these product capabilities throughout:

- Auth0 phone verification, OTP resend/errors, returning-user authentication, device-lock plan access, and opt-in crash consent.
- All nine languages: `en`, `es`, `kr`, `fr`, `ht`, `zh`, `ar`, `dr`, `ps`; verify right-to-left layouts and text expansion.
- All seven topics: Personal Emergency, Legal Support, Child / Family Care, Elderly Dependent Care, Pet Care, Work Absences, and Other.
- Multiple messages within each topic, their saved text and recipients, legacy plans, readable import/export, and secure local storage.
- Alert, Plan, FAQ, Feedback, and Settings functionality, even though the prototype only displays four navigation items.
- Existing US-only phone scope, as documented in [the phone decision](./international-phone-numbers.md) and [contribution guidance](../CONTRIBUTING.md).
- Production delivery, referral, notification, reset, and account behavior unless a specific change is separately agreed and tested.

## Compatibility across installed app versions

Protect both users who do not update and users who install the new UI over an existing plan. Local data migration alone does not establish compatibility for an older installed app.

- **Unchanged older app:** keep the deployed URLs, request/payload formats, authentication and device-credential registration/use, response meanings, and SMS delivery dependencies used by released clients working. Do not introduce a minimum-app-version check or require the new Basic Plan/profile fields to send existing messages. Do not revoke working credentials or change Auth0 settings as a side effect of the UI rollout.
- **Updated app with an existing plan:** preserve saved message text, recipients, topics, language, completion, and approved consent meaning. Missing newly introduced owner/medical answers must not make a previously usable plan unsendable or force onboarding before access to its existing valid messages.
- **New app:** keep the new structured domain model behind an adapter that emits the established alert wire format. The current source uses encrypted `{ v: 1, groups }`, with each group containing `body`, `to`, and `names`; see [alert client](../app/services/alert-api.ts) and [alert handler](../twilio/functions/alert.js). This source contract is a starting point, not proof of what every released binary uses.
- **Shared services:** prefer shipping the UI without changing the delivery backend. If a backend change becomes necessary, make it additive and compatible with released requests/responses, or add a separate versioned endpoint while retaining the existing one. Any shared database migration must also retain fields and behavior required by older clients, delivery workers, and callbacks. New UI-only fields must not become mandatory on the legacy API.
- **Release inventory:** before modifying shared services, identify the iOS/Android versions currently distributed or still supported, obtain their exact source/artifacts and build/service configuration, and capture sanitized contract fixtures. Include any older delivery paths still used by those binaries; do not assume the current checkout matches the store release. Do not retire an existing delivery path as part of this UI overhaul.
- **Known external legacy path:** the [deployment guide](../DEPLOYMENT.md#twilio-functions-deployment) identifies `/send-emergency-alerts` as a legacy handler deliberately absent from this repository, with its hostname/auth tracked elsewhere. Include that deployment in the inventory and preserve its existing contract. The guide also describes Classic and Service `/alert` stacks sharing delivery infrastructure; verify their actual deployed configuration and retain the callbacks/retry workers needed by both.

Compatibility is a release gate: verify a released app with unchanged sending logic against the candidate services, an upgraded installation with its saved legacy plan, and a fresh new-UI installation against the same candidate services. Repeat for every distinct supported client contract on iOS and Android. Use synthetic contacts and isolated nonproduction delivery/referral destinations; never use real users' saved plans or recipients. Use archived binaries where they can be isolated safely. If compiled-in URLs prevent that, rebuild the exact released source with only test service configuration changed, and record the differences and verification limits; do not substitute the current client's implementation. Record exact app builds, service revisions, request/response evidence, and controlled end-to-end delivery results. An emulator build of the current checkout or a mocked API test alone is not evidence that an older released binary still works.

### Pre-implementation compatibility checkpoint

Establish this baseline before changing flow, persistence, authentication, or delivery behavior. It establishes what works today and supplies regression evidence for the later implementation; it cannot certify changes that have not been written yet.

- [ ] Identify the actual live iOS/Android versions, archived binaries or release commits, and every delivery hostname/path they use, including the externally maintained legacy handler. Record authentication, payload/encryption, response, callback, and retry contracts using synthetic data.
- [ ] Capture reproducible legacy plan fixtures before modifying storage. Exercise the real transforms and encryption through a controlled SecureStore adapter, then load, save, reload, and build the outbound payload. Compare exact message IDs/text, Unicode, topics, recipient names/numbers, and eligible legal data; cover completed/partial, single-record/chunked, and retired encryption formats. Assert that missing new profile fields do not invalidate existing valid messages. Existing mocked storage tests alone do not satisfy this item.
- [ ] Verify a released client's sending path on iOS and Android using dedicated test identities and controlled recipients. Check actual SMS receipt and delivery callback evidence, retry/deduplication, and the relevant legacy endpoint, following the safe binary/configuration rules above. Record the baseline service revision/configuration; do not re-register an actual user's device as a smoke test.
- [ ] Turn the captured contracts and fixtures into repeatable regression checks. Run them after affected implementation changes and against each proposed shared-service deployment; record the upgraded-install and fresh-install results once the new UI exists. A future UI or backend change is releasable only after the same compatibility checks still pass.

Initial local assessment, 2026-11-30:

- Eight focused suites completed successfully: **167 tests passed**, command exit status `0`. These cover the current alert client, device credentials, encryption/legacy decoding, storage, transforms, reset, backend payload helpers, and callback validation. Fetch/database/native storage boundaries are mocked where the existing suites specify; this is local regression evidence, not a delivery certificate.
- A broader run including [AlertButton tests](../app/components/__tests__/AlertButton.test.tsx) reported **193 tests passed across nine suites**, but exited `1` after an import-after-teardown error and unfinished async-work warning from the alert-screen tests. Resolve that test lifecycle issue before treating the broader run as a clean gate; do not suppress it with forced exit and claim full verification.
- The original [storage tests](../app/utils/__tests__/storage-utils.test.ts) mock encryption and transforms and omit `isAeadCiphertext` from the encryption mock. Load cases can return an empty message array while their shallow assertions still pass. The M2 integration tests below now check exact content using real transforms/encryption; they do not establish full metadata or released-binary preservation.
- No Git release tags or archived mobile release artifacts were found in this checkout. EAS build-history lookup could not proceed because the CLI has no signed-in Expo account. The store versions and external legacy endpoint contract therefore remain unidentified here.
- No production service was changed and no real SMS/referral was sent. Released-client delivery and native upgrade compatibility remain **unverified**; the pre-implementation checkpoint is **not yet complete**.

## Screen and route mapping

Keep `/main` as the sole tab shell. The current Plan tab retains the compatible seven-topic editor after completion; M6 will add the Emergency Plan menu. Incomplete users retain the guarded resume path.
New plan screens should share native navigation/header components and return to this shell rather than create a competing main navigation system.
Existing route changes below are implemented for the M3 account slice; routes explicitly marked proposed remain future work.

- Existing [Welcome](../app/screens/welcome/welcome.tsx): Figma branding/artwork, Continue, and nine-language access; Create Account exposes Login.
- Existing [About](../app/screens/welcome/about.tsx): Figma Safety overview and example-message sheet, then Create Account. The old [How it works](../app/screens/welcome/howitworks.tsx) route remains available but is skipped by this new entry sequence.
- Existing [Create account](../app/screens/welcome/createaccount.tsx): new presentation around actual SMS signup; retain [OTP](../app/otp-verification.tsx) and [crash-reporting choice](../app/screens/welcome/crash-reporting.tsx).
- Existing [phone authentication](../app/phone-auth.tsx): returning-user Login and plan reauthentication; preserve `returnTo="plan"`.
- Existing [Privacy](../app/screens/welcome/privacy.tsx): retained URL for existing callers; the new phone-entry views use a reusable [privacy sheet](../components/account/AccountPrivacy.tsx).
- Existing [plan intro](../app/screens/emergency-plan/index.tsx): Figma How It Works, with the shared resolver retaining preparation for an unprepared account and owned Basic resume/import-create thereafter. Main Menu and contextual preparation/import paths remain guarded.
- Existing [Preparation 1](../app/screens/welcome/beforeyoustart1.tsx) and [Preparation 2](../app/screens/welcome/beforeyoustart2.tsx): rehome reviewed guidance contextually; maintain safe old-route behavior.
- Existing [import option](../app/screens/welcome/plan-import-option.tsx) and [Review](../app/screens/emergency-plan/review.tsx): retain import and legacy-review access outside a forced new-user wizard.
- Implemented [Basic route](../app/screens/emergency-plan/basic/index.tsx) and [journey](../components/plan/BasicPlanSourceJourney.tsx): semantic persisted steps for My Info, Medical, Personal Message, lawyer question/details/sharing/Legal Message, No/Unknown offer/intake, Heads Up and the durable completion modal. These steps share one protected route; separate leaf routes are not required for this implementation.
- Existing [Personal setup](../app/screens/emergency-plan/personal-message-setup.tsx), [legal question](../app/screens/emergency-plan/legal-support-question.tsx), [lawyer message](../app/screens/emergency-plan/legal-support-setup.tsx), [optional intake](../app/screens/emergency-plan/optional-legal-support.tsx) and [Confirmation](../app/screens/emergency-plan/confirmation.tsx): retained compatible legacy routes; new Basic creation uses the P3–P7 journey.
- Existing [PlanTab](../app/components/PlanTab.tsx): compatible seven-topic/multiple-message editor used by P7 More Messages. The six-card menu (My Info, My Family, Legal Support, Messages, Contacts, Share) remains M6 work.
- Proposed maintenance routes under `/screens/emergency-plan/manage/`: `my-info`, `family`, `legal`, `messages`, `contacts`, `share`, and `message-update`.
- Existing [additional topics](../app/screens/emergency-plan/additional-topics.tsx) and [topic setup](../app/screens/emergency-plan/topic-message-setup.tsx): remain compatible legacy paths; P7 More Messages reaches all current topics through the protected Plan editor.
- Existing [Secure copy](../app/screens/emergency-plan/secure-copy.tsx): retained from Plan Options after durable Basic completion and through existing completed-plan access. Import/preparation/saved messages stay discoverable during creation; expanded Share/export/restore remains M6d.

Use typed navigation helpers and validated invoking contexts such as Basic Plan, Messages, and Plan menu.
Route parameters carry only stable IDs, semantic step names, and allowlisted return contexts; never sensitive field values or authority to mark completion/readiness.
Do not assume `/main?tab=plan` works today: [main](../app/main.tsx) currently consumes `planJustCompleted` and stored `intended_tab`, not that query parameter.
Define an explicit menu-return contract; reserve authentication intent storage for the intended reauthentication behavior.
Guard direct/deep-linked sensitive routes with the existing auth/device-access flow, not merely with hidden menu buttons.

## Minimum state and save contract

M2 must supply this contract before functional new editors replace existing writers:

- Structured owner/medical, child, lawyer/legal, contact, consent, message, recipient, and wizard-progress responsibilities with stable identifiers.
- A business/domain schema version distinct from encrypted storage format `5`; schema changes must not be confused with an encryption-envelope change.
- Separate saved records and editable drafts; saved custom message text remains distinct from newly generated draft text.
- Explicit per-step addressed/skipped state and persisted resume position; Basic completion is independent of the currently open editor or route number.
- Awaited saves before success, navigation, or completion; a failed save preserves the draft and offers retry without reporting success.
- One compatible mutation boundary for all writers, including legacy editors; no competing whole-record blur/parent writes that discard another change.
- If a save spans multiple SecureStore keys, define and test a recoverable commit strategy; serialized or dual writes do not make those keys atomic. Alerts read the last committed saved snapshot.
- Alerts project the saved message snapshot and saved recipient assignments into the existing alert-group contract; unsaved edits never enter an alert.
- New data must not be placed inside the existing lossy message-only transformer and expected to survive a save. Extend the model or use explicitly integrated records.
- Encryption failures still fail closed; reads/migration distinguish unreadable data from a genuinely empty plan rather than silently replacing recoverable records.
- Wipe/sign-out/post-alert policies enumerate all new records, drafts, and any migration journal/recovery/backup copies, including the currently omitted legal draft.
- Migration is idempotent and preserves legacy text, IDs, topic cardinality, display names, language, completion, and approved consent meaning without inventing missing profile data.

## M1 — Native design kit

Depends on: the visual reference and current native component conventions; can run alongside M2.
Change entry points: [Button](../app/components/Button.tsx), [EnhancedTextInput](../app/components/EnhancedTextInput.tsx), [global styles](../global.css), [theme](../tailwind.config.js), and [navigation](../app/components/EmergencyPlanBottomNavigation.tsx).

### Implemented foundation slice, 2026-11-30

- Added [shared tokens](../theme/tokens.json) and an additive `ready` theme namespace. Existing theme utilities and legacy button defaults are preserved. The Figma visual follow-up uses primary/link `#5A69CC`, background `#FDFDFF`, ink `#303030`, muted `#4A4A4A`, tonal `#E3E9FE`, and outline `#79747E`. [Static Roboto Regular/Medium/Bold and Inter Bold](../assets/fonts/ready/SOURCES.md) are bundled with upstream OFL licenses. Fonts load within the preview and, after the M3 slice, [account views](../components/account/AccountScreen.tsx); there is no global font change.
- Added [native controls](../components/ui/index.ts): actions, outlined fields, keyboard/safe-area screen wrapper, fractional progress, choices, status badges, menu cards, recipient selection, and modal sheets. These live outside the Expo Router `app` directory so helper components do not become unintended routes. NativeWind scans both component directories.
- Added [synthetic preview compositions](../components/design-preview/DesignPreview.tsx) for Welcome, How it works, a My Information form, and a controls/message/menu gallery. The visual follow-up updates typography, outlined fields, centered Basic Plan header/progress, actions, cards, and sheets. Exact Welcome branding and butterfly groups are exported from Figma; [image provenance](../assets/images/design-preview/SOURCES.md) also records the earlier prototype family images. New shared labels use the [translation registry](../app/translations/index.ts) in all nine languages and remain drafts pending language review.
- Added a [development-only route](../app/design-preview.tsx), still reachable directly at `/design-preview`. Its four preview tabs and language sheet operate on temporary local state. Preview routes are direct QA tools with no entry or design switch in the app's normal flow; release builds redirect both to startup. Get Started, Login, Continue, and menu actions inside the M1 preview never authenticate, save a plan, or send a message.
- At M1, existing screen navigation, authentication, storage/encryption, message readiness, alert endpoints, backend handlers, and native generated projects were outside the slice. The M3 account changes below extend its shared visuals into real routes. Neither slice completes the released-client compatibility checkpoint above.

Figma visual reference for the follow-up: [ReadyNow! Usability Improvement, UI Spec page](https://www.figma.com/design/mLE1cth2VCVH42aLV5EQ9t/ReadyNow--Usability-Improvement?node-id=26-154707). Reference frames are Welcome / Account / First Use (`4006:487`, 390 × 844), My Info / Name / Start (`4001:15508`, 390 × 844), and How it works (`4271:4705`, 390 × 849). Local frame exports are [Welcome](./visual-reference/figma/welcome.png), [My Information](./visual-reference/figma/form.png), and [How it works](./visual-reference/figma/how-it-works.png). The development route accepts `presentation=1` to hide preview chrome, `page=welcome|about|form|components`, and an allowlisted `language` code for repeatable screenshot checks. These compositions remain a visual foundation; M3 integrates account views into real routes, while saved/draft Basic Plan work remains pending.

Validation for the Figma visual follow-up, 2026-11-30:

- Manual visual comparison on iPhone 16 Plus / iOS 18.5 covered Welcome branding/artwork, How it works cards/chips/actions, My Information typography/progress/outlined fields, required-name disabled/enabled actions, and the language sheet. Synthetic first/last names were entered; a software keyboard was displayed. See the [filled form capture](./visual-reference/ios/form-filled.png). These are native screenshot/interaction checks at the simulator's logical width, not an automated pixel-diff test at the 390 px Figma width.
- Device checks identified gutter overrides and action-corner differences, and language options squeezed into a segmented row. Gutters now use explicit side padding; entry actions select the four-point corner class directly; language choices use a vertical list with fixed minimum touch height and native row spacing. The [language-sheet capture](./visual-reference/ios/language-sheet.png) predates the final row-spacing adjustment. The last corner/spacing adjustments still need a fresh native capture.
- The Android development app was restarted and loaded the current Metro bundle, but its Studio viewer had frozen on the older purple preview. Direct device screenshots exposed the stale viewer. Before the new preview could be checked, computer-use access to both native windows stopped with `cgWindowNotFound` / `noWindowsAvailable`; browser access also became unavailable. **Android verification of this Figma slice is incomplete.** Earlier Android smoke results below do not substitute for this check.
- Four preview/Welcome suites passed **20 tests**; `npm run test:compatibility` passed **191 tests across ten suites**, both exit `0`. Scoped ESLint and whitespace checks pass. Type-checking still reports only the previously recorded [AlertButton timer assignment](../app/components/AlertButton.tsx#L702). No production alert/storage/authentication/backend logic changed.
- Remaining visual acceptance: final iOS corner/language-spacing recaptures, Android Welcome/How/form/sheet checks, current Arabic/Dari/Pashto native rendering, 390 px and short-screen layouts, large text, and VoiceOver/TalkBack focus restoration. Navigation icons are native equivalents rather than exact exported Figma artwork. Draft translations and platform glyph fallback require language review. M1 is not fully accepted yet.

Validation for the initial foundation slice, before the Figma visual follow-up:

- Twelve focused suites passed with **187 tests**, command exit `0`: the three new preview/layout suites, existing Welcome tests, and the eight compatibility-baseline suites. New tests cover release gating, whitespace-name validation, completion/reset, local RTL, sheet Back handling, choice/recipient accessibility states, NativeWind layout style forwarding, and the absence of account/plan/settings/storage/network operations inside the preview.
- Scoped ESLint passed using the repository's existing `.eslintrc.js` with `ESLINT_USE_FLAT_CONFIG=false`; no lint configuration was changed. Type-checking still reports the pre-existing [AlertButton timer type error](../app/components/AlertButton.tsx#L702), observed before this slice; no new TypeScript errors remain.
- Both iPhone 16 Plus/iOS 18.5 and Pixel 9/API 36 development builds rendered the preview. Android scrolling reached the form's Continue action; iOS sample input/completion/reset, software keyboard display, language sheet, and Arabic layout were exercised. NativeWind 2 parent-gap margins and natural scroll-content height were corrected during device checks and covered where possible by regression tests.
- iOS swipe automation was inconclusive despite valid scroll geometry; manually confirm long-form/keyboard scrolling. Full large-text/short-screen, VoiceOver/TalkBack focus restoration, native-language review, and font/visual comparison remain open M1 acceptance checks. Do not mark the whole milestone complete from these smoke checks.

Deliverables:

- Shared native buttons, input/textarea fields, Yes/No/Unknown choices, progress header, recipient rows, status badges, menu cards, and sheets.
- Extend the bundled [font](../assets/fonts/ready/SOURCES.md) and [image](../assets/images/design-preview/SOURCES.md) assets as later screens are implemented, using the Figma UI Spec as the current visual reference and recording the source of new assets.
- Safe-area/keyboard-aware screen wrapper and consistent primary-action placement on short screens.
- Reusable validation announcements, loading/disabled states, sheet focus/Back behavior, and accessible text/contrast defaults.
- Translate new shared labels through the existing registry; no English strings embedded in reusable runtime controls.

Exit criteria:

- Reference entry, wizard, message, menu, and sheet compositions render with synthetic data on iOS and Android.
- At 390 px reference width, short supported height, and large text, content and actions remain reachable without overlap.
- VoiceOver/TalkBack identify choice state, progress, validation, and active navigation; sheets close and return focus correctly.
- No web-only `contentEditable`, DOM API, remote CSS font mechanism, or browser download primitive is required by a native screen.

## M2 — Data, navigation, and compatibility foundation

Depends on: agreed minimal record/save contract; can run alongside M1 before visual screens consume it.
Change entry points: [storage](../app/utils/storage-utils.ts), [transforms](../app/utils/emergency-plan-utils.ts), [encryption](../app/utils/encryption-utils.ts), [startup](../app/index.tsx), [OTP](../app/otp-verification.tsx), [main](../app/main.tsx), and [reset](../app/utils/fresh-install-reset.ts).

### Implemented compatibility-test slice, 2026-11-30

- Added [storage integration fixtures](../app/utils/__tests__/legacy-plan-compatibility.test.ts) with a stateful SecureStore adapter, real transforms, real AEAD encryption, and an independent implementation of the retired XOR writer. Synthetic records cover unversioned/explicit version 1 and formats 2–5; expectations are hand-authored rather than generated by the transformer under test.
- Exact load → migration → save → reload checks retain eight messages across all seven topics, multiple messages/recipients, stable IDs, Unicode, custom text, and contact details. Other cases cover partial messages, completion/consent/intake/draft/auth/device-credential key preservation, legal-topic normalization, missing owner phone, idempotent migration, chunk bounds and cleanup, and leaving unreadable sources untouched. Intake/draft values are checked for unchanged storage only; referral eligibility, consent semantics, and submission are not exercised.
- Added [alert integration tests](../app/components/__tests__/legacy-plan-alert.test.tsx) that hold the real alert button, load/migrate the fixture, encrypt the actual `{ v: 1, groups }` payload, and decrypt/hash-check/compose it through the backend's pure helpers. Exact bodies, recipient numbers, names, blank-recipient filtering, and `Other` name suppression are asserted. Inputs to the mocked fire transport retain the same payload after successful staging, unavailable staging, or the separate rebuild path after a thrown staging error. No new profile/medical fields are present or required.
- Alert transports, native bridges, credentials, and context hooks are controlled test boundaries. Hashing/randomness use real Node crypto behind the Expo bridges. No service handler, database, real SMS/referral, authentication, or native SecureStore instance is contacted. Production runtime code and backend contracts are unchanged by this slice.
- Run `npm run test:compatibility`: **10 suites / 191 tests passed**, exit `0`, including **24 new integrated tests**. No forced exit was used. Scoped ESLint and editor diagnostics pass for the new suites. Type-checking still fails only at the previously recorded [AlertButton timer assignment](../app/components/AlertButton.tsx#L702); this slice adds no TypeScript errors.

### Implemented additive draft foundation (P1a), 2026-12-08

The [Figma implementation plan](./plan-creation-implementation-plan.md#implemented-p1a--additive-encrypted-drafts-2026-12-08) records the exact scope. The [new draft domain](../types/basic-plan.ts), [repository](../lib/plan/basic-plan-draft-store.ts), [encrypted record layer](../lib/plan/recoverable-plan-record.ts) and [reset coordinator](../lib/plan/basic-plan-record-storage.ts) support explicit begin/resume/save/discard, revision conflicts, unknown-schema rejection, recoverable staged writes and complete draft cleanup. Generated/custom message drafts remain separate from existing committed sendable messages.

The existing encryption format is retained. Concurrent initial-key creation is coalesced, sensitive-data wiping fences draft operations through key deletion, and the old legal-intake draft is now removed by cleanup. The timer ref type-check issue is corrected without changing alert timing. `test:plan-creation` passes **124 tests / 4 suites**; the legacy compatibility command passes **193 tests / 10 suites**. Type-check passes; scoped lint has no errors and eight existing AlertButton warnings.

### Implemented compatible committed-message persistence (P1b), 2026-12-08

The [P1b implementation notes](./plan-creation-implementation-plan.md#implemented-p1b--compatible-committed-messages-2026-12-08) detail the shared [document adapter](../lib/plan/saved-plan-document.ts), [recoverable transaction](../lib/plan/saved-plan-record.ts) and [storage API](../app/utils/storage-utils.ts). Existing editors now mutate the latest message collection atomically under the reset queue. Independent child blur saves are removed; wizard Save/Continue commits only its loaded IDs and new local messages. Review waits for save/delete completion before its success state.

Language, unknown metadata, all topics and untouched partitions survive rewrites; missing IDs are deterministic. Retired readable records upgrade without a lossy transform. Unreadable/unsupported records have an explicit error state and cannot be replaced by an empty editor. Released canonical keys, format 5 encryption and alert wire contracts remain in use. Encrypted undo copies recover interrupted multi-key writes, are tracked before allocation, and join full sensitive-data wiping. Startup preserves its normal routing when a saved plan is unreadable; an unreadable alert attempt reports failure under the existing wipe policy.

Verification: plan-creation **236 tests / 7 suites**, compatibility **187 tests / 10 suites**, with real legacy round trips retained and the boundary storage suite rewritten around valid records and unreadable-state assertions. The focused editor/startup/navigation run passed **192 tests / 8 suites**; type-check and whitespace checks pass. Scoped production/library lint reports no errors and 13 existing warnings.

P2 adds [authenticated ownership, common entry/resume and route guards](./plan-creation-implementation-plan.md#implemented-p2--owned-entry-guards-and-shell-2026-12-08), a keyboard-aware Basic Plan scaffold and a synthetic development preview. Completed legacy users keep main/sending access independently of new native identity or profile fields. New draft records are never automatically claimed from another account or an older unbound record. P3 connects functional My Info/Medical forms to the owned repository; P4 adds explicit compatible Personal Message publication. M2 remains open for native and released-client evidence. Released binary/configuration inventory, the externally maintained legacy endpoint, actual native upgrade/interruption behavior, SMS receipt/callbacks and eligible referral behavior remain unverified; the release checkpoint remains open.

P2 verification on 2026-12-08: **583 plan-creation tests / 25 suites** and **187 compatibility tests / 10 suites** pass; existing layout/shell suites pass **16 tests**. TypeScript, editor diagnostics and whitespace checks pass; scoped production/library lint has **0 errors / 5 existing unused-catch warnings**. The actual normal-config browser preview passed nine locales at 390 × 844 and 390 × 568, including bundled fonts and RTL navigation. English/Arabic at simulated 200% text on the short viewport passed after fixing progress-label wrapping. This validates the scaffold only; native device access, keyboards, accessibility and delivery remain separate acceptance work.

Deliverables:

- Capture the released-client contract inventory and regression fixtures described above before changing shared API behavior; keep the new domain-to-alert adapter compatible with those contracts.
- Compatibility reader/writer and migration fixtures for legacy message-only plans, partial plans, saved intake/drafts, and current encrypted/chunked records.
- Central destination resolver shared by cold start and OTP: unauthenticated entry, incomplete resume, completed menu, and plan reauthentication return.
- Guarded Basic/maintenance route layout or equivalent shared guard using actual auth and device-access state, including direct links and session expiry.
- Typed saved/draft edit sessions and explicit Save, Back, Cancel, Skip, background/resume, and retry transitions.
- One readiness model for saved messages/recipients and one durable completion model; neither depends on the selected page.
- Map legacy completed users to usable completed access without requiring new owner/medical answers or replacing their reviewed messages.
- Preserve sending eligibility for an upgraded legacy plan's existing valid messages even when newly introduced Basic Plan fields are unanswered; do not apply new onboarding requirements retroactively.
- Account for import completion flags and `planJustCompleted` notification/demo effects; define once-only milestone side effects explicitly.

Exit criteria:

- The same fixture produces the same destination after startup, OTP, interrupted setup, and return from device/phone authentication.
- Direct sensitive routes cannot bypass authentication/device checks; accepted return destinations are whitelisted and restored correctly.
- Saving through either old or new editors retains all structured records, messages, recipients, topics, and language.
- Migration can run twice without duplicate records or content changes; failure preserves a usable source or reports recoverable failure.
- Existing saved legacy messages project to the established alert payload without requiring new fields; contract fixtures cover both staged and inline-fallback handoff where used by the supported client.
- Each reset path removes its approved final/draft/new keys; no stale intake remains actively eligible after a recorded decline.

## M3 — Entry, signup, and returning-user UI

Depends on: M1 entry components and M2 destination/guard outputs.
Change entry points: [Welcome](../app/screens/welcome/welcome.tsx), [About](../app/screens/welcome/about.tsx), [Create account](../app/screens/welcome/createaccount.tsx), [phone auth](../app/phone-auth.tsx), [OTP](../app/otp-verification.tsx), [Privacy](../app/screens/welcome/privacy.tsx), and [plan intro](../app/screens/emergency-plan/index.tsx).

### Implemented account presentation slice, 2026-11-30

The reference is the supplied [Figma Account section, node 4014:866](https://www.figma.com/design/mLE1cth2VCVH42aLV5EQ9t/ReadyNow--Usability-Improvement?node-id=4014-866). Exported frames are [Safety overview](./visual-reference/figma/safety-overview.png) (`4013:1280`), [Create Account](./visual-reference/figma/create-account.png) (`4137:5299`), [filled Create Account](./visual-reference/figma/create-account-filled.png) (`4006:8969`), [access code](./visual-reference/figma/access-code.png) (`4437:7803`), [privacy](./visual-reference/figma/account-privacy.png) (`4001:15418`), and [example message](./visual-reference/figma/example-message.png) (`4356:4629`), alongside the existing Welcome and How It Works references.

- [Shared account views](../components/account/) now render real Welcome → Safety/About → Create Account → OTP → crash consent when unanswered → How It Works. The old How It Works and Privacy URLs remain available for existing callers; the new pre-account sequence skips those two old screens. Local [AccountScreen](../components/account/AccountScreen.tsx) font loading, scroll/keyboard handling, actions, fields, and sheets use the shared visual foundation.
- [Create Account](../app/screens/welcome/createaccount.tsx), [Login](../app/phone-auth.tsx), and [OTP](../app/otp-verification.tsx) retain the existing Auth0/US-phone contract, reviewer branch, device-credential attempt, crash-consent forwarding, onboarding destinations, and `returnTo="plan"`/`intended_tab` behavior. Busy guards, code paste/backspace, resend cooldown, and recoverable errors are exercised without sending real SMS during these checks. [AccessCode](../components/account/AccessCode.tsx) uses one labeled native field behind six visual boxes, avoiding native focus races during fast typing while supporting SMS autofill and explicit digit correction.
- Welcome changes only its language preference. [Strict opt-in settings persistence](../app/utils/app-settings.tsx) awaits the existing `app_language` JSON write before changing memory and propagates failure for inline retry. No plan, legacy `user_data`, or credential is erased; legacy settings callers retain their previous behavior.
- The reusable [privacy sheet](../components/account/AccountPrivacy.tsx) describes the encrypted copy that may be staged before activation and explicitly states that SMS is not end-to-end encrypted. It preserves the existing privacy/terms links rather than repeating the broader design promises. The [example message](../components/account/AccountSafety.tsx) uses fictional details, omits the unverified locator-delay claim and medication dose, and uses a darker green bubble for readable white text. Copy in all nine locales is a draft requiring language review.
- The new design is the default on the real account routes in both development and release builds. Welcome's **Design preview** entry was removed on 2026-12-02; **Continue** proceeds to the real Safety/About → Create Account → OTP flow. The [development account preview](../app/account-preview.tsx) remains directly accessible for QA and mounts the same views with synthetic local handlers and no authentication or saved-plan writes. Allowlisted `page=welcome|safety|create|login|code|how`, `language`, and `presentation=1` parameters support repeatable visual checks; release builds redirect before mounting it. The original M1 `/design-preview` remains reachable directly.
- At the original account-presentation checkpoint, How It Works opened [Preparation 1](../app/screens/welcome/beforeyoustart1.tsx) and the existing wizard. P2 applies the shared entry/resume policy: new unprepared accounts retain preparation, incomplete onboarded accounts resume an owned draft or open import/create, and completed legacy users enter main. Main Menu opens FAQ for incomplete accounts. P3 now connects the source forms; generated messages and M4 completion rules remain pending.

Validation for the account slice, 2026-11-30:

- iPhone 16 Plus / iOS 18.5: Welcome, Safety, example and privacy sheets, empty/filled Create Account, full-code paste, software-keyboard layout, native number-pad digit replacement, How It Works, all nine language choices, and Arabic Safety/Create Account. Retained captures include [Welcome](./visual-reference/account/ios/welcome.png), [filled Create Account](./visual-reference/account/ios/create-filled.png), [code with keyboard](./visual-reference/account/ios/code-keyboard.png), [privacy](./visual-reference/account/ios/privacy.png), [example](./visual-reference/account/ios/example-message.png), [How It Works](./visual-reference/account/ios/how-it-works.png), and [Arabic Safety](./visual-reference/account/ios/safety-ar.png).
- Pixel 9 / API 36: Welcome, Safety, empty/filled Create Account, example and privacy sheets, empty/filled access code, immediate tap followed by fast six-digit entry, middle-digit replacement, How It Works, all nine language choices, and Arabic Welcome/Safety. Retained captures include [Welcome](./visual-reference/account/android/welcome.png), [filled Create Account](./visual-reference/account/android/create-filled.png), [complete code](./visual-reference/account/android/code-filled.png), [corrected code](./visual-reference/account/android/code-edited.png), [privacy](./visual-reference/account/android/privacy.png), [example](./visual-reference/account/android/example-message.png), [How It Works](./visual-reference/account/android/how-it-works.png), [languages](./visual-reference/account/android/languages.png), and [Arabic Safety](./visual-reference/account/android/safety-ar.png). Studio's embedded viewer was stale, so device screenshots were read directly; interactions still used the native UI.
- Device checks exposed and fixed Android phone-mask caret reordering, fast-code focus/selection races, native glyphs showing between code boxes, iOS Fabric's physical text-alignment reversal under local RTL layout, and sheet height/contrast differences. The six code boxes remain in left-to-right order in RTL views. Language changes in the preview stay local; production Welcome writes only the existing language preference.
- The final focused account/settings/preview/navigation/shared-layout run passed **12 suites / 104 tests**. The legacy plan/alert compatibility gate passed **10 suites / 191 tests**. Scoped ESLint and editor diagnostics for the account changes were clean. Overall type-check still fails only at the existing [AlertButton timer assignment](../app/components/AlertButton.tsx#L702), where `number` is assigned to `Timeout`.

These are native screenshot/interaction comparisons using synthetic local account state, not automated pixel-diff certification at the 390 px reference width or a live Auth0/SMS test. Android used hardware text input; software-keyboard resizing there, short-screen/large-text layouts, native-language proofreading, and VoiceOver/TalkBack focus restoration still need acceptance checks. No production service or saved-message delivery contract changed, and no real SMS/referral was sent. Released-binary compatibility remains unverified as described in M2.

M3 acceptance remains partial: P2 addressed startup/OTP destination differences and authenticated-route guards, while P3 adds source-form persistence and contextual preparation/import access. Native interrupted-work, device-access and remaining release checks still require verification. M4 has implemented source forms and Personal Message/contact assignment. Native and release acceptance remains open.

Deliverables:

- Welcome → value proposition → real Create Account → OTP → unanswered crash consent → About Plan → Basic Plan.
- Login → real authentication → completed menu or valid incomplete resume; preserve the separate plan-reauthentication return.
- Language access, approved privacy/terms links, US-phone guidance, loading, invalid-code, resend, and recoverable failure states.
- About Plan explains Basic first and optional messages later; retain discoverable import and reviewed preparation guidance.
- Replace old-route entry points safely rather than leaving duplicate onboarding journeys or unguarded shortcuts.

Exit criteria:

- New and returning accounts reach the resolver-selected destination with no sample profile, fake verification, or lost language selection.
- Crash consent is requested only when required by current policy and forwards to the intended destination after saving the choice.
- Existing readable imports enter review with saved messages visible and do not require reconstructing a new Basic Plan.
- Back/session interruption preserves recoverable work and never sends messages or registers fictional completion.

## M4 — Owner, medical, and Personal Message UI

Depends on: M1, M2, and M3 entry integration; generated/custom-text decisions apply to the functional editor slice.
Change entry points: proposed `basic` screens, [Personal setup](../app/screens/emergency-plan/personal-message-setup.tsx), [MessageSetup](../app/components/MessageSetup.tsx), [default messages](../app/utils/default-messages.ts), and [contact picker](../app/utils/contact-picker.ts).

### Implemented source-form slice (P3), 2026-12-08

[Six native forms](../components/plan/BasicPlanSourceForm.tsx), [validation/transitions](../lib/plan/basic-plan-source.ts) and an [awaited controller](../components/plan/BasicPlanSourceJourney.tsx) now cover owner names, A-number, documents, medications, doctor and other medical needs. Create New Plan opens the [guarded route](../app/screens/emergency-plan/basic/index.tsx); owned drafts resume there. No/Skip retains inactive raw values, and no placeholder becomes saved data. Empty route entry creates no storage record. Continue, Skip, Back and tab/option exits await revisioned encrypted draft saves. Failure retains the visible input; conflicts require explicit reload. Typing is not autosaved, so background/process interruption may lose changes since the last successful action.

At the P3 checkpoint, the final source step reached a saved-information handoff. P4 below replaces that handoff with generated/custom Personal Message, shared contacts and explicit compatible publication. Existing saved messages, completion and alert contracts are untouched by P3.

Verification: **763 plan-creation tests / 30 suites** and **187 compatibility tests / 10 suites** pass, with TypeScript and scoped lint passing. The [P3 implementation notes](./plan-creation-implementation-plan.md#implemented-p3--source-forms-and-explicit-draft-saves-2026-12-08) record save/retry/session coverage and visual/native limits.

Browser acceptance: **162 post-fix layouts** across six forms, nine locales and 390 × 844 / 390 × 568 pass containment, label spacing and uncaught-error checks, including conditional Yes fields. The local six-step journey and three sheets pass interaction/focus-restoration checks. Targeted all-locale 200% label checks and RTL number alignment pass. Visual testing corrected shared floating-label scaling and web sheet-focus defects. The existing account/phone/design-preview gate passes **14 tests / 4 suites** after these shared changes. Native keyboards/accessibility/credentials and actual released-client delivery remain open.

### Implemented Personal Message slice (P4), 2026-12-09

[Personal Message](../components/plan/PersonalMessageForm.tsx) now follows the source forms. Valid answered source fields generate localized highlighted prose; custom text survives exact draft saves and is never silently regenerated. The [shared contact sheet](../components/plan/PersonalContactSheet.tsx) saves account-owned reusable contacts with explicit invoking assignments, retains reviewed snapshots elsewhere, and supports native import/denial/cancellation/multiple phone choices. Android uses a searchable in-app contact list to avoid the external picker activity triggering background revocation; iOS retains its native picker. The privacy guard remains strict and imported choices remain memory-only. Save edits and contact Apply await draft persistence.

[Explicit publication](../lib/plan/personal-message-store.ts) verifies account/phone ownership and saves one stable compatible message ID with an encrypted retry intent and canonical conflict detection. Other messages/topics/partitions and metadata remain intact. Ambiguous legacy fallbacks stay readable through the existing path and are never silently reassigned. Interrupted-save uncertainty blocks editing until unchanged retry or draft review. The centered success confirmation appears only after durable success; Got It separately saves the legal cursor. At the P4 checkpoint the existing legal wizard remained available; P5/P6 below replace its branches and P7 adds completion. No completion, consent, sending, referral, credential or deployed endpoint change is part of P4.

[Full P4 notes](./plan-creation-implementation-plan.md#implemented-p4--personal-message-contacts-and-compatible-publication-2026-12-09) record source/custom semantics, snapshots, recovery and privacy boundaries. The plan-creation gate passes **1,013 tests / 37 suites**, compatibility passes **187 / 10**, and account/preview regressions pass **21 / 5**. TypeScript, scoped lint, editor diagnostics and whitespace checks pass. Browser testing passed **170 synthetic checks** across nine locales, normal/short screens, simulated large text and the in-app import chooser. Native contact-picker/keyboard/accessibility behavior, translation proofreading and released-client delivery still require P8 evidence.

Deliverables:

- My Information → A-number → Documents → Medications → Doctor → Medical Needs, with accurate My Info/Medical progress.
- Explicit optional-step rules, addressed/skipped state, conditional field preservation, localized validation, and resumed values.
- Generated Personal draft with visually distinct structured source values and a native editor that actually captures customized prose.
- Shared-contact picker and inline add/import/review; adding a contact selects it only for the invoking message.
- Awaited Save Message persists text and explicit recipients, then opens Legal; no alert-time side effects occur.

Exit criteria:

- Each conditional/Skip/Back/resume path has the agreed data behavior; examples never auto-populate on Tab or focus changes.
- Personal Save requires valid saved content and at least one explicit recipient; repeated saves retain IDs without duplicates.
- Editing prose, leaving, relaunching, and reopening retains the exact saved text; source changes do not silently overwrite it.
- Existing multiple Personal messages remain accessible and unchanged unless deliberately edited.
- Save failure retains the draft and current step; opening an editor cannot change Basic completion or real/practice eligibility.

## M5 — Legal, Heads Up, and Basic completion

Depends on: M4, M2 saved-state/eligibility outputs, and the localized legal data/consent decisions for affected behavior.
Change entry points: [legal question](../app/screens/emergency-plan/legal-support-question.tsx), [legal messages](../app/screens/emergency-plan/legal-support-setup.tsx), [optional intake](../app/screens/emergency-plan/optional-legal-support.tsx), [LegalSupportForm](../app/components/LegalSupportForm.tsx), [Confirmation](../app/screens/emergency-plan/confirmation.tsx), and [Review](../app/screens/emergency-plan/review.tsx).

Deliverables:

- Has lawyer: approved lawyer details → optional one shared emergency contact → fixed-recipient Legal Message → awaited Save.
- No/Unknown: explicit connection choice → approved intake fields when accepted → Next Steps; decline remains a valid completion path.
- Accurate branch progress, explicit first-time/re-entry consent state, validated DOB conversion, and correct invoking-context returns.
- Preserve existing intake-required fields until the reduced prototype payload is approved; lawyer sharing is not NILRA contact authorization.
- Heads Up copies the full visible approved text, awaits clipboard result, and offers a manual fallback without claiming the text was sent.
- Finish commits addressed steps and saved Basic readiness before showing Complete, then offers Practice or Messages.

Exit criteria:

- All Yes, No, and Unknown acceptance/decline paths return correctly and preserve approved saved answers.
- Decline cannot submit an old saved intake on a later alert; preserving history does not leave an active referral trigger.
- Country/DOB/email/contact/location validation matches the approved integration, not the prototype's reduced form by assumption.
- Cursor-only navigation preserves the new completion milestone; source/message/eligibility changes require valid republishing/review without erasing legacy sending access. Heads Up Back follows the actual preceding branch.
- No setup/save/copy/complete action submits NILRA, obtains alert-time coordinates, sends SMS, or wipes data.

### Implemented has-lawyer slice (P5), 2026-12-09

[The conditional lawyer form](../components/plan/BasicPlanLegalForm.tsx), [optional single shared contact](../components/plan/SharedLegalContactForm.tsx) and [Legal Message](../components/plan/LegalMessageForm.tsx) are connected to the protected Basic Plan controller. Required name/phone and optional practice follow the combined Figma screen. Shared contacts are message content only; the current reviewed lawyer is the fixed sole recipient. Source changes preserve custom prose and require explicit destination review before a changed lawyer can be published.

[Legal publication](../lib/plan/legal-message-store.ts) reuses P4's extracted [publication protocol](../lib/plan/owned-message-publication-store.ts), with stable topic-specific IDs, encrypted retry intents and canonical conflict review. Other Legal/Personal messages and metadata stay intact. Both publication baselines are protected, and pending intents block competing topic/draft writes. Legal success and Got It separately commit the message and Heads Up cursor. At the P5 checkpoint, No/Unknown and Heads Up used explicit working legacy handoffs. P6 below replaces No/Unknown; P5 does not change deployed sending/referral contracts, legacy consent flags or Basic completion. See [P5 notes](./plan-creation-implementation-plan.md#implemented-p5--has-lawyer-branch-and-legal-message-2026-12-09) for final validation and remaining acceptance. The expanded plan gate passes **1,262 tests / 43 suites**, compatibility passes **187 / 10**, and account/preview regressions pass **21 / 5**. TypeScript, scoped lint, editor diagnostics and whitespace checks pass. Browser verification passes **187 synthetic checks**, including all-nine-locale simulated 200% text and explicit lawyer review. Native and released-client acceptance remains open.


### Implemented No/Unknown support slice (P6), 2026-12-09

The [support offer](../components/plan/LegalSupportOfferForm.tsx) and
[full intake](../components/plan/LegalSupportIntakeForm.tsx) now replace the legacy handoff.
Both No/Unknown share an explicit acceptance/decline choice. The full current owner/DOB/contact/email
contract is retained with country required; no reduced integration is assumed. Country, DOB,
emergency-contact fields and consent are draft values until the explicit owned commit succeeds.
Location consent and foreground OS authorization are separate, and final save rechecks permission;
setup requests no coordinates. Intake-only contacts never become SMS recipients.

[Eligibility](../lib/plan/legal-support-store.ts) is committed atomically with the draft inside the existing
encrypted record. Branch choice/acceptance/decline are inactive; only a validated final intake activates
an immutable reviewed payload. Saved withdrawals or intake edits disable it until another explicit full save.
The [alert adapter](../app/components/AlertButton.tsx) keeps legacy fallback when the additive field is absent,
prevents stale fallback after decline, checks ownership/withdrawal and suppresses optional processing on
unreadable/slow data while keeping saved-message delivery independent. Deployed endpoints, auth/credentials,
wire payloads and legacy profile requirements are unchanged. P6 intake/coordinates never enter legacy plaintext storage.

Next Steps follows durable intake success and a separate saved acknowledgement before Heads Up. At the P6
checkpoint, the new completion UI/readiness policy remained P7 work; P7 below implements it.
See [P6 details](./plan-creation-implementation-plan.md#implemented-p6--nounknown-support-branch-m5-2026-12-09).
At that checkpoint the plan gate passed **1,484 tests / 49 suites**, compatibility **194 / 10**, and browser verification
**175 synthetic checks plus 10 final cold checks** across all nine locales, short screens, RTL and simulated
200% text. TypeScript, scoped lint, diagnostics and whitespace checks pass. Native permissions, keyboards,
assistive technology, language proofreading and released-client/actual delivery acceptance remain open.
No real referral/SMS or deployment occurred during setup verification.

### Implemented Heads Up and completion slice (P7), 2026-12-09

[Heads Up](../components/plan/BasicPlanHeadsUp.tsx) reuses the full approved invitation and SMS-source/rates/STOP
copy. The [clipboard adapter](../app/utils/basic-plan-clipboard.ts) awaits verified platform success before
reporting Copied; failure or unavailable clipboard offers selectable text and manual-copy instructions.
Copy remains optional, sends no invitation and never grants texting permission.

The checkbox authorizes the exact published Basic message/recipient assignments: Personal and, on the Yes
branch, the fixed lawyer recipient. Intake-only contacts and shared lawyer-message content are excluded.
Matching name/phone pairs are deduplicated for display; persisted permission retains message/topic/recipient
identity. Changed recipients or assignments require a fresh review. Finish validates addressed source/legal
steps, exact published prose/recipients and active accepted-intake eligibility rather than trusting the cursor.
Old completed users keep existing valid-message sending without completing new profile/lawyer questions.

[Completion](../lib/plan/basic-plan-completion-store.ts) verifies ownership, revision and the canonical saved
message snapshots under the shared mutation lock. An encrypted pending marker precedes the legacy readiness
flag write/read-back, and an encrypted complete marker follows it. Only verified success opens
[Complete](../components/plan/BasicPlanComplete.tsx). Uncertainty keeps retry/reload/correction available;
canonical Personal/Legal conflicts require explicit saved-message review, and pending completion can be
abandoned for correction without deleting saved messages. The modal includes recovery above the native
backdrop and waits for durable acknowledgement before dismissal or destination navigation. Re-entry verifies
the marker, canonical messages and legacy flag; it cannot manufacture completion by loading a URL. Cursor
changes preserve the new milestone, while changed source/message/eligibility invalidates its review without
clearing established legacy readiness. Optional recovery remains a bounded read-only routing hint and must
not block saved-message delivery.

Practice enters the actual [main demo flow](../app/main.tsx), with demo isolation set before the first
AlertButton mount; exiting returns to guarded Basic rather than switching that button to real mode.
More Messages uses the protected intended-tab contract into [PlanTab](../app/components/PlanTab.tsx), which
retains all seven topics, multiple messages and Add actions while M6 remains pending. URL flags alone grant
no private-plan access. Heads Up Back follows the actual lawyer/accepted-intake/declined-offer branch.
Plan Options exposes import/preparation/protected saved messages during creation and secure copy after
durable completion; completed legacy plans retain their existing access.

The final plan gate passes **1,740 tests / 55 suites**, compatibility **198 / 10**, and focused
route/main/clipboard/actual-demo boundaries **120 / 4**. TypeScript, scoped ESLint, editor diagnostics and
whitespace checks pass. Optional recovery/referral reads use a verified read-only peek outside the saved-message
queue, with pointer/reset fencing and no key initialization; unresolved optional native reads do not hold up
real canonical message loading. Only an owned new-user pending projection is hinted back to Basic on startup;
existing/absent/foreign/unreadable/timed-out legacy cases retain main access without native credential refresh.

Focused UI verification passes **33 tests / 2 suites**; browser verification passes **123 synthetic checks**
across all nine locales, 390 × 844 / 390 × 568, RTL and simulated 200% text, with English/Arabic branch and
destination checks. Full invitation, optional copy, explicit permission, completion focus, large-text action
reachability and dismissal/re-entry passed without page errors or horizontal/text overflow. The preview is
memory-only, with no native storage/credential/referral/SMS imports. Native clipboard/permissions, real font
scaling, VoiceOver/TalkBack, translation proofreading and supported released-client/upgraded-install/actual
delivery evidence remain P8. New UI translations are drafts. Setup, copy, completion and navigation send no
SMS/referrals, acquire no alert-time coordinates and wipe nothing; no service was deployed for P7.


### P8 local acceptance started, 2026-12-09

The [P8 acceptance ledger](./plan-creation-acceptance.md) separates automated, synthetic native-preview,
connected-candidate and supported released-client evidence. Six new integration cases carry all seven legacy
topics, multiple messages and published Basic snapshots through real encryption, completion, AlertButton and
server message expansion with controlled OS/auth/transport. They cover all legal branches, draft isolation,
publication interruption, cancellation/retry, withdrawal and post-alert cleanup/stale-save protection.

Native checks led to an adaptive large-font Basic shell with one scroll, full-width progress labels and RTL
Back placement, Android modal keyboard padding, and dismissal-time modal accessibility cleanup. Current gates
pass **1,753 plan tests / 56 suites** and **204 compatibility tests / 11 suites**, plus TypeScript, scoped
lint, editor diagnostics and whitespace checks. Native preview results do not certify actual account guards,
SecureStore, OS adapters or released binaries. Physical VoiceOver/TalkBack, language review, actual upgrades
and isolated SMS/callback/referral checks remain open; identify archived releases and dedicated test services/
identities/recipients before that execution. No shared service or deployed delivery contract was changed.

## M6 — Completed-plan maintenance, delivered in four slices

Depends on: M1/M2, shared editors from M4/M5, and the relevant source-update/share decisions.
Primary entry points: [main](../app/main.tsx), [PlanTab](../app/components/PlanTab.tsx), [saved contacts](../app/utils/saved-contacts-store.ts), [additional topics](../app/screens/emergency-plan/additional-topics.tsx), and [Secure copy](../app/screens/emergency-plan/secure-copy.tsx).
Each slice is independently reviewable; do not combine all maintenance into one UI/data change.

**M6a — Menu and My Info**

- Deliver the six-card menu inside the authenticated Plan tab, with explicit navigation back to the sole main shell.
- Until M6b–M6d land, each card points to a working compatible existing or replacement screen; no card ships with a no-op destination.
- Consolidate owner/medical/insurance editing; save first, then offer Review or Not Now for every agreed relevant addition/change/removal.
- Exit: Not Now preserves saved message text/recipients; Review presents a draft without committing it; old completed plans can still view all messages.
- Keep FAQ, Feedback, and Settings reachable and preserve the device-access gate when returning to Plan.

**M6b — Shared contacts and assignments**

- Deliver address-book list/add/edit/import/delete and per-message assignment through the compatible writer.
- Define referenced versus reviewed-snapshot destination behavior; validate duplicates/phone scope and show affected messages before destructive changes.
- Exit: deleting a contact removes all relevant assignments/shared-lawyer references; affected messages need attention and enforce the approved repair, exclusion, or alert-eligibility rule.
- Preserve legacy display names and message-specific contacts without speculative name splitting or silent phone-based merges.

**M6c — My Family and Messages**

- Deliver child list/add/edit and Child Care guided generation with explicit independent caregiver recipients.
- Show Personal/Legal/Child Care status plus access to every existing topic and multiple messages; distinguish Not in use from incomplete.
- Exit: editing child/source data preserves custom messages until review; Skip never erases saved child details; last-child/last-recipient deletion follows the agreed readiness rule.
- Future unsupported message types must not appear as working actions; existing Elderly/Pet/Work/Other editors remain functional.

**M6d — Share and restoration**

- Rehome existing readable secure copy/export and import entry access; use native clipboard/share with preview and accurate cancel/failure states.
- Add structured versioned export only after scope/security/restore approval; include saved text, recipients, source data, legal eligibility, and schema information when in scope.
- Exit: existing exported text still imports; any expanded format round-trips its stated data and does not expose extra sensitive fields without review.
- The incomplete raw prototype JSON is not a production backup format or a substitute for an implemented restore path.

## M7 — Alert presentation, integrated QA, and release

Depends on: the releasable M3–M6 slices, compatibility/migration coverage, and M1 accessible presentation components.
Change entry points: [AlertTab](../app/components/AlertTab.tsx), [AlertButton](../app/components/AlertButton.tsx), [alert client](../app/services/alert-api.ts), [main](../app/main.tsx), [build profiles](../eas.json), and [deployment guidance](../DEPLOYMENT.md).

Deliverables:

- Apply the visual design to practice/real surfaces while keeping distinct side-effect paths and truthful service-driven status.
- Preserve existing defaults: 1.5-second holds for real and demo, three-second countdown, and current post-attempt wipe behavior, including failed handoff, unless separately changed.
- Preserve existing grouped SMS delivery and NILRA integration; do not broaden location recipients through UI-only copy changes.
- Build integrated new/returning/imported/device-auth flows and complete accessibility, language, migration, reset, and failure verification below.
- Verify supported released clients with unchanged sending logic, upgraded legacy installations, and fresh new-UI installations against the candidate backend configuration; shared delivery changes must pass all applicable client contracts before deployment. Follow the binary/test-configuration evidence rules above.
- Prepare release notes, support expectations, data compatibility evidence, and staged binary distribution using the existing EAS profiles.

Exit criteria:

- Practice sends no SMS/referral, acquires no alert-time location, and wipes nothing; countdown cancellation never fires or delivers an alert, and any encrypted staged payload is cancelled or expires.
- Real success/failure/unknown status comes from the production operation; post-send recovery never falsely claims that messages were unsent.
- All required saved-message readiness checks pass; navigation, duplicate activation, app backgrounding, and reauthentication cannot bypass them.
- The release candidate passes the specified device/fixture matrix and has a documented forward-fix/rollback strategy with data evidence.
- Users who do not update can still send using their original app and saved plan; upgraded users can send their existing valid messages without completing new profile steps. Both require controlled end-to-end evidence, not only a successful HTTP response.

## Localized decision gates

Work can begin on component layouts, guards, compatibility fixtures, entry presentation, and unchanged integration adapters now.
Apply decisions to affected slices while independent work continues; resolve each item before releasing the behavior it governs.

- **Message generation:** decide source/custom-text storage, relevant change/removal triggers, insurance inclusion, lawyer details learned after Personal review, and destination snapshot/reference semantics before M4/M6 saves.
- **Legal payload and consent:** decide actual NILRA fields, consent/withdrawal history versus active eligibility, DOB/country rules, and location timing/necessity before changing M5 referral behavior.
- **Share expansion:** keep readable compatibility while deciding sensitive data preview, complete export/restore schema, and native sharing expectations before M6d expansion.
- **Alert timing/wipe/location:** M7 preserves current operation. Any timing, delivery-state, cancellation, wipe, or legal-only location change is a distinct reviewed integration change.
- **Readiness and migration:** define incomplete/legacy mapping, optional-step rules, last-child deletion, and zero-recipient repair before the affected M2/M4/M6 transitions, including whether one invalid optional message blocks otherwise valid groups.
- Backend changes are not inherently required for the structured UI. If later needed, preserve deployed endpoints/request compatibility under [contribution rules](../CONTRIBUTING.md).

## Testing matrix and evidence

- **Entry/auth:** new signup, invalid/resend OTP, returning complete/incomplete account, device-lock success/failure, phone fallback, crash consent answered/unanswered, expired session, and guarded direct links.
- **Wizard:** each optional skip/conditional choice, each Back transition, relaunch/background at every boundary, saved versus unsaved data, and failed awaited saves.
- **Legal:** Yes lawyer plus optional sharing; No/Unknown accept/decline; re-entry from Basic/Menu/Messages; null consent; stale saved intake after decline; approved DOB/location/permission failures.
- **Maintenance:** custom text survives regeneration offers; Not Now; source removal; multiple messages/topics; contact changes/deletes; last recipient/child; independent caregiver assignments.
- **Compatibility:** current/legacy encrypted and chunked fixtures, partial/unreadable records, existing flags, language, imported readable exports, repeat migration, compatible old/new writes, and all reset paths.
- **Mixed app versions:** released iOS/Android clients with unchanged sending logic, upgraded legacy plans, and fresh new-UI plans against the candidate services; verify the applicable authentication/credential renewal, staged handoff, inline fallback, cancellation, retries/deduplication, response interpretation, and controlled SMS delivery. Preserve any distinct older delivery contract identified by the release inventory; new fields must be absent in legacy-request fixtures. Record any test configuration differences from the shipped binaries.
- **Storage integration:** include a fixture using the real transforms and encryption with controlled SecureStore, exercising save → reload → legacy/new edit → reload, rather than mocking away the known storage integration gaps.
- **Interrupted writes:** terminate between compatibility writes/migration steps, recover the last committed state, then save again; verify every recovery/journal/backup key is covered by the approved wipes.
- **Alert:** demo isolation, early release, cancellation, repeat activation, real staged/handoff success/failure/unknown outcomes, saved snapshot projection, and observed reset behavior using nonproduction/test doubles.
- **Visual/device:** supported iOS/Android devices, 390 px reference, short height, large text, VoiceOver/TalkBack, RTL, translated text expansion, keyboard, safe areas, and native share/clipboard denial/cancellation.

Use [package scripts](../package.json) for type-check, lint, and focused non-watch Jest runs; extend the [existing tests and gaps](./codebase-context.md#existing-tests-and-verification-limits) with meaningful connected-flow coverage.
Do not treat mocked screen tests as proof of SecureStore/Auth0/native permissions or real delivery. Record which cases were automated, device-tested, or still unverified.

## Binary rollout and compatibility constraints

Use the existing [EAS profiles](../eas.json): internal preview builds first, then TestFlight/store testing as applicable, then store distribution after release verification.
The existing `testflight` profile uses the preview service environment. Confirm build/service pairing before each test stage and preserve separation from real production recipients.
Validate fresh installs first, then partial legacy plans, then completed legacy plans in each applicable binary/service pairing; widen distribution only after the preceding cases pass.
Keep supported released clients in this matrix throughout rollout, using the binary/test-configuration evidence rules above. Recheck their sending paths before widening the new-UI distribution and after any shared-service deployment; a regression blocks further rollout and requires restoring compatible service behavior, not asking affected users to update.
The app has no over-the-air update path by product decision. Do not plan an OTA fallback, assumed remote feature flag, or remote kill switch.
An optional in-binary old/new UI gate would be new work, not existing infrastructure, and is safe only when both UIs use the compatible writer, wipes know every new key, and new data survives switching in either direction.
Any such switch occurs after state/auth hydration at a persisted safe navigation boundary, never during editing, OTP verification, alert hold, or countdown.
That gate changes presentation inside one tested binary; it does not make an older installed binary compatible with the new domain schema.
Rolling back to an older binary is unsafe unless fixture/device evidence proves its readers, writers, migrations, and reset logic preserve new data correctly.
Prefer a tested forward-compatible fix when that evidence is unavailable; preserve legacy backend endpoints because older binaries remain in use.
Backend rollback must also preserve both old and new clients already distributed; retain compatible routes, credentials, and required shared schema while fixing the affected service. Stopping or rolling back store distribution does not repair a shared backend that has broken older installations.
Update [codebase context](./codebase-context.md), migration documentation, and support/release notes as implementation lands. This planning task itself runs no production tests or deployments.
