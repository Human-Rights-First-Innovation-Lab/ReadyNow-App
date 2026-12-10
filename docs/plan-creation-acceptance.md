# Basic Plan P8 acceptance ledger and runbook

Started: 2026-12-09. **P8 is in progress; release acceptance is not complete.**

This is the execution companion to [P8](./plan-creation-implementation-plan.md#p8--connected-native-and-compatibility-acceptance-cross-cutting-release-evidence-feeds-m7), the [compatibility requirements](./ui-migration-plan.md#compatibility-across-installed-app-versions) and [binary rollout constraints](./ui-migration-plan.md#binary-rollout-and-compatibility-constraints). Record observed results here; an unchecked scenario is not a pass.

## Evidence levels and current result

- **Source/automated:** real domain, encryption and compatible message transforms with controlled native/auth/transport boundaries. Proves the assertions exercised, not a native upgrade or real delivery.
- **Development preview:** the actual native views with synthetic in-memory handlers, entered through [basic-plan-preview](../app/basic-plan-preview.tsx). Proves the observed rendering/interactions. It does not exercise the production account guard, SecureStore, native credential registration, durable publication/completion or real delivery. Release builds redirect this route before mounting it.
- **Connected candidate:** a normal guarded route on an identified native candidate build, with a dedicated account and isolated services. Needed for actual auth, SecureStore, interruption, OS permission and completion checks.
- **Released client:** an exact supported released binary or exact released source rebuilt with documented test-configuration-only changes. Needed for the promise that users who do not update keep sending. A current development build is not a substitute.

Evidence summary, 2026-12-09:

- [P7 results](./plan-creation-implementation-plan.md#implemented-p7--heads-up-durable-completion-and-handoff-m5-2026-12-09): 1,740 plan tests / 55 suites, 198 compatibility tests / 10 suites, 123 synthetic browser checks. These are the prior implementation checkpoint, not a newly executed P8 gate.
- P8 integrated automated rerun: **pass on the final changes** — 1,753 plan tests / 56 suites and 204 compatibility tests / 11 suites. TypeScript, scoped lint, editor diagnostics and whitespace checks pass.
- P8 iOS development-preview observation: **observed checks pass, full native acceptance remains partial** — English editing/contact/decline/completion checks and final largest-font Arabic owner/Heads Up/completion checks passed on iPhone 16 Plus / iOS 18.5, installed version `1.3.0` / build `1` running current JavaScript from Metro. The repeated-modal accessibility snapshot issue was not reproduced in final fresh-bundle retests; physical VoiceOver remains untested. Large-font reachability was observed through accessibility scrolling, not verified touch-drag scrolling.
- P8 Android development-preview observation: **36 matrix checks and branch smokes pass, full native acceptance remains partial** — Android 16 / API 36 on the arm64 emulator, installed debug client `1.3.0` / code `1`, current JavaScript from Metro. Covers all nine locales on three initial screens and OS font `2.0` reachability for English/French/Arabic, plus native keyboard and synthetic P3–P7 branch interactions. Actual OS permission/import/clipboard adapters and connected storage/auth were not exercised.
- Connected guarded-route/native storage acceptance: **not run**.
- Supported released-client, actual upgrade, SMS receipt/callback and eligible referral acceptance: **not run**.
- VoiceOver/TalkBack and nine-language proofreading: **not run**. Browser ARIA checks and simulated large text do not close these items.

No production deployment, endpoint change, real SMS/referral or real-user device registration is part of this ledger's initial local execution.

## Build and protocol inventory

The local audit read source/configuration, Git tags and artifacts under this checkout only. It did not read environment values, tokens or personal device data.

- Source base: `512cd65474ce2ed3be0ae9fbf728a7f2bac12443`, with uncommitted implementation and P8 acceptance work. This base commit alone does not identify the candidate's current source; capture the eventual candidate commit and artifact hash in each run.
- `git tag --list` returned no release tags. Actual supported App Store/Play Store versions and exact release commits remain **unknown**.
- [app configuration](../app.json) declares version `1.3.0`, iOS bundle identifier and Android package `com.innovationlab.alertbuttonexpo`, Hermes by default/JSC on iOS, and the new architecture. Android generated configuration has minimum SDK 26; iOS generated project has deployment target 15.1. These describe this checkout, not the supported store inventory.
- [EAS configuration](../eas.json) uses remote app build numbering. The user-facing version is not sufficient to identify a released binary. `development` uses the development environment; `preview` and `testflight` use preview; `production` uses production. The [deployment guide](../DEPLOYMENT.md#environment-configuration) describes staging/live intent; actual compiled service pairing must still be recorded from the tested build. A `testflight` build must not be promoted as a production build.
- Repo-local Android artifact found: `android/app/build/outputs/apk/debug/app-debug.apk`; output metadata identifies `debug`, application ID above, version name `1.3.0`, version code `1`. Audit-time SHA-256: `730a73253d4708751ee757e6344c52e1c3b00d8e190f5e1ff8afbd799ee3391a`. It is a development artifact, not an archived released client. Recompute after any rebuild.
- No release APK/AAB/IPA/XCArchive or built iOS application was found under `android/app/build` and `ios/build`. The generated [iOS plist](../ios/ReadyNow/Info.plist) says `1.3.0` / build `1`; it is source configuration, not an identified built artifact or remote EAS counter.

Current-source contracts with automated coverage:

1. [Alert client](../app/services/alert-api.ts): encrypted `{ v: 1, groups }`; each group has `body`, `to` and `names`. `register` uses an Auth0 access token; subsequent requests use a device credential. `stage` carries encrypted content and hash; `fire` carries the ephemeral key, location and inline content/hash when staging was unavailable. A staged-payload `409` retries inline; bounded retries reuse the alert identity. `cancel` is best effort. These are current-source facts, not evidence of every released client's protocol.
2. [Current alert handler](../twilio/functions/alert.js), [status callback](../twilio/functions/alert-status.js), shared database and retry/sweep dependencies require their deployed revisions/configuration to be identified. The [deployment guide](../DEPLOYMENT.md#two-live-alert-stacks) describes Classic and Service stacks that must remain compatible together. A `200` from alert handoff does not establish SMS receipt; delivery/callback evidence is separate.
3. External `/send-emergency-alerts`: deliberately absent from this repository. The [deployment guide](../DEPLOYMENT.md#twilio-functions-deployment) says its hostname/auth status are tracked elsewhere. Actual URL, auth, request/response, callback/retry behavior, supported clients and deployed revision remain **unknown**; do not remove or replace it by inference from the current handler.
4. Local saved-message compatibility uses the established canonical saved-message store, retained topics and exact reviewed recipient snapshots. The additive Basic Plan business schema is `1`; encryption format remains `5`. [Legacy integration fixtures](../app/utils/__tests__/legacy-plan-compatibility.test.ts) exercise retired formats and exact message preservation with real encryption/transforms behind a controlled SecureStore adapter. Actual installed Keychain/Keystore upgrade remains pending.
5. Optional support eligibility is separate from sending. A recorded decline disables a stale intake; missing/unreadable optional data must not block valid saved messages. Setup never submits a referral. Actual referral destination, authorization and alert-time coordinate behavior remain pending isolated service/native evidence.

**Identity isolation:** [server registration](../twilio/functions/alert.js) revokes other active credentials for the same Auth0 user. [Client registration](../app/utils/device-credential.ts) may also run automatically when a credential is absent. Use a different dedicated test identity for each concurrently tested install/client. Do not sign a real user's account into a QA device or re-register it as a smoke test. Upgrade the same test installation in place when testing credential preservation.

## Evidence record for each run

Copy this block for each platform/client-contract/service pairing. Keep credential secrets, raw access tokens, encryption keys, phone numbers and personal intake out of repository evidence. Use aliases for dedicated recipients and correlate sanitized service event IDs in access-controlled test records.

```text
Run ID / UTC time / tester:
Scope: source | development preview | connected candidate | released client
Source commit + worktree/change identifier:
Platform / device model / OS / viewport or font scale / locale:
App version + build number/versionCode / distribution profile:
Artifact origin + SHA-256 / signing identity continuity:
Released source rebuild differences, if applicable:
Service environment + deployed revision / protocol family:
Auth0 tenant/connection alias + dedicated test identity alias:
Controlled recipient aliases / callback and retry-worker pairing:
Scenario IDs below:
Result: pass | fail | pending | not run
Observed behavior + expected behavior / sanitized screenshot or log reference:
SMS receipt + provider status/callback event references, if applicable:
Failures / reproduction / remaining limitation / next action:
```

## Local execution and development-preview checks

Use the existing [package scripts](../package.json); these do not send real alerts:

```bash
npm run test:plan-creation -- --silent
npm run test:compatibility -- --silent
npm run type-check
git diff --check
```

Read-only device/artifact inventory commands (replace the angle-bracket identifiers):

```bash
xcrun simctl list devices booted
adb devices -l
adb -s <ANDROID_SERIAL> shell dumpsys package com.innovationlab.alertbuttonexpo
shasum -a 256 android/app/build/outputs/apk/debug/app-debug.apk
```

When the development client is already connected to Metro, open the memory-only preview with the native scheme. Do not treat this as a guarded-route test:

```bash
xcrun simctl openurl <IOS_SIMULATOR_UDID> 'com.innovationlab.alertbuttonexpo://basic-plan-preview?step=owner&language=en'
adb -s <ANDROID_SERIAL> shell am start -a android.intent.action.VIEW -d 'com.innovationlab.alertbuttonexpo://basic-plan-preview?step=owner&language=en' com.innovationlab.alertbuttonexpo
```

Repeat with `personal-message`, `legal-choice`, `share-contact`, `legal-message`, `legal-offer`, `legal-intake` and `heads-up`. Use the actual local preview controls for its synthetic save/copy/permission outcomes; those outcomes do not establish native production effects.

- [ ] **V1, both platforms:** compare the six source forms and message/legal/support/Heads Up states with the [Figma reference](./visual-reference/figma/basic-plan-section.png). Record empty, selected, filled, invalid, disabled, long-message, saved/Next Steps and Complete modal states.
- [ ] **V2, both platforms:** show the software keyboard on phone/name and multiline fields; type, correct the middle of the value, scroll to errors/actions, dismiss keyboard, and use Back. Check the active field, primary action and navigation remain reachable. Hardware-keyboard input alone does not pass this.
- [ ] **V3, both platforms:** repeat short-screen checks and real OS large-font settings. Verify wrapped actions/nav, multiline previews, modal scrolling and numeric inputs. Browser zoom/simulated 200% is separate evidence.
- [ ] **V4, both platforms:** inspect all `en`, `es`, `kr`, `fr`, `ht`, `zh`, `ar`, `dr`, `ps`; exercise Arabic/Dari/Pashto editing with names and US phone/A-number values. Surrounding UI follows RTL while number entry remains predictable. Record language proofreading separately from layout.
- [ ] **V5, physical iOS/Android:** use VoiceOver/TalkBack through required/error fields, choices, single shared contact, fixed lawyer, permission checkbox and both modal actions. Check spoken checked/disabled/error states, first-invalid-field focus, modal focus containment and focus restoration after closing.

## Connected candidate: real native account, storage and permissions

Run these on a normal guarded candidate build with isolated test configuration. Do not use the preview, reviewer shortcut, copied SecureStore files or a mocked account to claim a pass. Run fresh-install scenarios first, then partial and completed legacy upgrade scenarios.

- [ ] **N1, fresh install:** complete actual phone/OTP verification using a dedicated identity, crash choice and preparation/import/create entry. Verify authenticated stable account identity is available before the Basic draft can be read or mutated. Cancel OTP/device lock and retry; direct Basic URLs must not reveal data before admission. Record actual callback/return-to behavior.
- [ ] **N2, source persistence:** enter synthetic owner/medical values. Continue/Skip/Back/tab-exit and cold-start after each successful save restore the expected values/status/step. No/Skip retain inactive raw values without including them in generated content. Uncommitted typing may be lost after process termination; do not report that as saved recovery.
- [ ] **N3, lifecycle isolation:** background/foreground and lock/unlock during fields and an open sheet; verify sensitive data is covered during revalidation. Cancel unlock, expire/revoke the dedicated session and change test accounts; late callbacks must not write or reveal the old account's draft. Confirm the next valid test session can recover its own saved work.
- [ ] **N4, Personal publication:** add/import/edit/cancel contacts, including denial, cancellation and a contact with multiple phone numbers. Confirm only the reviewed recipients are selected, exact custom text survives restart, and Save confirmation appears only after durable commit. Inspect through the protected seven-topic editor; preserve additional messages and every existing topic.
- [ ] **N5, Yes-lawyer branch:** save lawyer details, choose zero/one shared contact, and save exact Legal prose to the fixed lawyer recipient. Shared contact appears in content only. After first viewing/publishing Legal, change the lawyer; explicit recipient review is required before resave and custom prose remains intact. Restart before/after explicit review and confirm snapshots.
- [ ] **N6, No/Unknown branch:** accept support and exercise the full intake with invalid/valid DOB, country, contact and email. Toggle consent independently from OS permission; denying/revoking location must not be displayed as granted. Return from Settings, retry permission, and test unavailable/error states where the device supports them. Saving/Next Steps must not fetch coordinates or submit a referral.
- [ ] **N7, withdrawal:** save accepted eligibility, return and explicitly decline, then cold-start. The decline remains active and old intake cannot reactivate eligibility. Saved-message access remains available. Verify alert-time suppression through the isolated delivery cases below, not by inspecting the switch alone.
- [ ] **N8, Heads Up/completion:** native Copy reports success only when the expected text can be verified; exercise manual fallback if unavailable. Copy never grants texting permission. Finish is allowed without Copy after permission for the displayed saved recipients. Change a bound recipient and verify fresh permission review is required. Complete appears only after durable completion; dismiss/restart and separately acknowledge both Practice/More Messages handoffs.
- [ ] **N9, destinations:** Practice countdown/cancel/finish never calls real alert transport, location, credentials, referral or wipe; ending it returns to guarded Basic. More Messages opens the protected existing seven-topic editor with multiple messages intact. Secure copy, import, FAQ, Feedback and Settings remain reachable through their intended routes.
- [ ] **N10, reset:** on a disposable synthetic install, exercise the intended reset/sign-out/post-alert wipe policies. Confirm no Basic record/recovery copy, legal draft, eligibility/completion marker or pending write can resurrect after a full sensitive-data wipe. Account/settings retained by a particular policy must follow that policy; do not assume every reset is identical.
- [ ] **N11, interruption/failure:** terminate/relaunch before and after acknowledged saves/publications/completion; duplicate actions stay idempotent and recovery/reload errors are honest. Actual interruption inside a native write/commit window and native read/write failure injection need instrumented evidence; ordinary fast restart cannot establish every atomic boundary. The unit integration suites model these failures, but that is a separate evidence level.

## Released clients and in-place upgrade

Create one evidence record per **distinct supported protocol family on each platform**, not merely per UI version. Maintain a separate untouched released installation and dedicated identity to verify continued sending while the candidate is tested elsewhere. Android requires compatible signing/version progression for an actual in-place upgrade; iOS needs a distribution path that preserves the tested app container and Keychain entitlements. Uninstall/reinstall, a different package/bundle ID or manually copying encrypted files does not establish upgrade compatibility.

- [ ] **R1, inventory:** identify supported store version/build numbers, exact artifacts or source commits, signing/entitlements and compiled delivery/Auth0 configuration. Capture sanitized request/response contract fixtures, including external `/send-emergency-alerts` if used. If an exact released-source test rebuild is necessary, document that only service configuration changed and retain the archived-binary limitation.
- [ ] **R2, baseline:** in each released client create a synthetic partial plan and, separately, a completed plan containing custom Unicode prose, all seven topics, multiple same-topic messages/recipients and non-English language. Record IDs/text/recipient aliases and existing completion/consent before upgrading. Do not invent new profile fields.
- [ ] **R3, completed upgrade:** install the candidate over the completed released installation without uninstalling or resetting storage. Existing valid messages remain accessible/sendable without new owner/medical/intake answers. Stable IDs, exact prose, topics, cardinality, language, metadata and approved consent/completion meaning survive load, edit, save, cold restart and protected access. Verify the existing device credential survives without unnecessary re-registration.
- [ ] **R4, partial upgrade:** repeat for partial/unprepared plans and readable legacy import. Resume/import/create stays discoverable and no unknown source name/medical details are inferred from old prose. Readable saved messages remain intact. Unreadable records show recovery and cannot be silently replaced with empty data.
- [ ] **R5, mixed editing:** use the retained compatible editor after new Basic publication, then reopen Basic. Changes/conflicts require explicit review; unrelated messages, additive records, legal eligibility and completion are not discarded. Confirm draft edits do not change the next alert until explicitly published.
- [ ] **R6, unupdated client:** leave a supported old client unchanged while exercising the candidate against the same isolated candidate services. The old client can still authenticate/use its existing credential and deliver its saved messages through its compiled contract. Do not register the same test identity on the second install and accidentally revoke its credential.
- [ ] **R7, rollback claim:** test an older binary reading/writing/resetting new records only if binary downgrade compatibility is being promised. Otherwise leave this **not claimed** and use a tested compatible forward fix. Stopping store rollout does not repair a broken shared endpoint; preserve old routes and credentials throughout.

## Controlled real delivery and optional referral

These cases need identified isolated services and controlled recipients. Use the actual alert flow on each accepted client-contract pairing; no request replay with real-user credentials. Record exact app/service revisions, alert correlation, handoff outcome, controlled phone receipt, signed callback and retry/dedupe results. Never commit keys/tokens/raw phone numbers to this ledger.

- [ ] **D1, staged delivery:** stage then fire the reviewed published synthetic messages. Observe actual SMS receipt with exact composed text and intended recipients, plus the corresponding delivery callback/database state. Confirm drafts/new profile fields do not enter the established wire payload or become required by the old client.
- [ ] **D2, inline/retry:** with an isolated test-network/service fault, make staging unavailable; observe bounded inline fallback. Exercise lost/expired staged payload and safe duplicate fire/retry. Verify delivery count/deduplication and callback outcome rather than treating a client success response as receipt.
- [ ] **D3, honest failure:** offline/unreachable/rejected/unconfigured cases must not claim successful handoff. Record the existing post-attempt wipe/retry policy as actually implemented; do not assume failed-send local data is retained. No current UI change may silently alter that established policy.
- [ ] **D4, all supported endpoints:** repeat the applicable released-client delivery cases against its actual contract, including the external legacy handler and each retained Classic/Service stack. Verify callback URL/signature and retry/sweeper dependencies for that stack; do not infer deployed configuration from repository code.
- [ ] **D5, eligible support:** on a disposable accepted-intake identity, observe real alert-time permission/coordinates and only the intended staging referral destination. Setup alone creates no referral. Coordinate denial/revocation or unavailable optional support data cannot block otherwise valid saved-message delivery or claim a location it did not obtain.
- [ ] **D6, declined support:** after N7, fire only to controlled recipients and verify saved messages still arrive with no stale optional referral. A legacy supported client's unchanged approved fallback must also remain working when no new eligibility exists.

## Missing inputs and release decision

To execute the still-open connected/released tests, supply the actual supported iOS/Android build inventory (artifacts or exact release source), each compiled endpoint/auth contract including the externally maintained legacy handler, isolated candidate service revisions/configuration with delivery/callback/retry observability, and dedicated test identities/controlled recipient and referral destinations. Account access is not itself evidence; record what is actually observed.

P8 remains open until the applicable N/R/D scenarios have identified-build evidence on both platforms, native accessibility and language review are recorded, and failures are fixed/retested. Keep unexecuted scenarios explicit. Follow the existing preview → store-test → production sequencing in the [rollout plan](./ui-migration-plan.md#binary-rollout-and-compatibility-constraints); this document creates no deployment or approval mechanism and does not authorize changing live delivery contracts.

## P8 execution log

- 2026-12-09 — Repository-only release audit completed; identifiers and missing release inputs recorded above. No Git tags or repo-local released artifacts found. Current automated/native observations will be appended as their execution completes.
- 2026-12-09 — New cross-layer acceptance suite: **6 tests / 1 suite pass**. Integrated `npm run test:plan-creation -- --silent`: **1,746 / 56 pass**; `npm run test:compatibility -- --silent`: **204 / 11 pass**. These were run before the subsequent real large-font layout correction. They remain source/integration evidence with controlled native/service boundaries.
- 2026-12-09 — **iOS development preview, partial pass:** iPhone 16 Plus simulator, iOS 18.5, installed app `1.3.0` / build `1`, current JavaScript from Metro. English exact custom Unicode and newline editing applied to the memory-only draft; manually entered contact name and US phone were selected; editor Save was reachable with the OS software keyboard, and contact phone remained above the full keypad with Done. Personal saved confirmation → No lawyer → explicit decline → Heads Up permission → Finish without Copy → Complete modal passed. Captures are in the session's temporary `/tmp/readynow-p8/ios` directory (`personal-exact-edits.png`, `contact-phone-keyboard.png`, `declined-support-complete.png`). These are actual native rendering/interactions with synthetic preview handlers; the saved/complete labels do not establish SecureStore publication, native ownership guard or durable readiness.
- 2026-12-09 — **iOS largest OS font, original failure superseded by final pass:** Arabic Heads Up originally left no usable form area because fixed header/action/navigation chrome consumed the viewport. The adaptive layout now places progress, form, actions and navigation in one scroll stack at OS font scales of at least `1.5`; ordinary-scale composition is retained. At actual iOS scale `3.12`, final Arabic owner checks show semantic Back on the right and natural right-aligned labels. Heads Up exposed all content to the accessibility tree; pressing permission scrolled it into view, showed checked state and allowed Finish → Complete → synthetic Practice handoff. Captures: `arabic-largest-text-permission.png` and `arabic-largest-text-header-final.png` under `/tmp/readynow-p8/ios`. Native computer-use scroll/drag did not itself move the viewport, so this establishes accessibility-driven reachability only, not successful touch-gesture scrolling. Small existing intake subsection headings still have a cosmetic native RTL alignment follow-up; no release-wide RTL claim is made.
- 2026-12-09 — **iOS modal AX observation, earlier failure superseded by fresh final retests:** initially, the first opened sheet exposed its controls while subsequent sibling or same-host presentations had visible/touch-usable content but omitted controls from Simulator accessibility snapshots. Both contact → editor and editor → contact were reproduced after stable dismissal, independently of typing or the 350 ms focus timer. An initial exposure-flag diagnostic alone did not resolve that session's observation. Dismissed sheets now explicitly clear their modal accessibility boundary. On the final fresh Metro bundle, cold English Edit → Cancel → Add Contact exposed all contact fields/actions, and the inverse transition also passed. The earlier capture `second-modal-ax-observation.png` is historical. These fresh snapshot results supersede the unresolved status for the observed sequences; they do not prove physical VoiceOver behavior or identify a general Simulator/runtime cause. V5 remains open.
- 2026-12-09 — **Final source gate:** `npm run test:plan-creation -- --silent` **1,753 tests / 56 suites pass**, `npm run test:compatibility -- --silent` **204 / 11 pass** after the native-driven layout/accessibility changes. TypeScript, scoped lint, editor diagnostics and whitespace checks pass. The six initial cross-layer acceptance cases remain included; additional layout assertions cover the adaptive large-font behavior. Connected guarded routes, actual native storage/upgrade and controlled delivery/referral scenarios remain unexecuted.
- 2026-12-09 — **Android development preview, observed checks pass:** `emulator-5554` / `sdk_gphone64_arm64`, Android 16 / API 36 arm64, 1080 × 2424 pixels at 420 dpi (approximately 411 dp wide). Installed `com.innovationlab.alertbuttonexpo`, `1.3.0` / version code `1`, debuggable native development client using current Metro JavaScript; no native rebuild, uninstall or data clear. **27/27** initial checks passed (`owner`, `legal-intake`, `heads-up` × all nine locales). **9/9** real OS font-scale `2.0` checks passed on the same screens in English/French/Arabic with actions/navigation reachable in the single scroll layout. Final Arabic owner Back and progress labels appear on the right. Android source and intake typing/keyboard checks, Personal manual add/save, simulated import chooser/explicit multiple-phone selection, Yes-lawyer sharing/content-only/fixed-recipient/exact-edit/save, No-lawyer accepted full intake/privacy/consent/Allow Location/Next Steps, French decline, and Heads Up permission/Complete/synthetic Practice passed. The copy/import/location handlers were simulated; these do not establish the actual OS adapters or permissions.
- 2026-12-09 — **Android keyboard fix retest:** Sheet keyboard avoidance uses padding so the focused phone input moved from y=1773–1836 to y=1375–1438, above the docked keypad's y=1541 top. `contact-padding-fresh.png` records that actual software-keyboard geometry. Dismissal/scroll reached Add. The final ordinary-font fresh-source manual contact → Personal saved modal also passed (`final-personal-saved.png`); that last Gboard instance was floating and dismissed before Add, so it is not the docked-keypad evidence. Matrix results, accessibility XML and captures are under `/tmp/readynow-p8/android`; `acceptance-summary.json`, `matrix-results.json` and `large-results.json` record the detailed scope. Arabic intake's short headings/name retain the cosmetic left-alignment follow-up without clipping. One early development-launcher/Metro startup failure was bypassed by loading the development-client URL before warm preview links; it is not classified as a production crash or accepted cold-start/auth result.
- 2026-12-09 — **Test settings restored:** Android font scale `1.0`, software keyboard with hardware keyboard setting `0`, stylus handwriting setting absent (`null`), all verified. iOS enlarged-font test setting restored and verified. No real accounts/recipients, actual user plan, credential registration, SMS, referral or deployed service was changed by these preview checks. Physical VoiceOver/TalkBack, native language proofreading and the connected N/R/D scenarios above remain open.
