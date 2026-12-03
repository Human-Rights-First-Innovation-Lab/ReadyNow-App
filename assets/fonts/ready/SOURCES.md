# ReadyNow design font assets

These are unchanged upstream static TrueType fonts bundled for the native design preview. They do not require a font download at runtime.

## Roboto

- Project: [Google Fonts Roboto Classic](https://github.com/googlefonts/roboto-classic).
- Release: [v3.016](https://github.com/googlefonts/roboto-3-classic/releases/tag/v3.016).
- Download: [Roboto_v3.016.zip](https://github.com/googlefonts/roboto-3-classic/releases/download/v3.016/Roboto_v3.016.zip).
- Archive members: `unhinted/static/Roboto-Regular.ttf`, `unhinted/static/Roboto-Medium.ttf`, and `unhinted/static/Roboto-Bold.ttf`.
- License: SIL Open Font License 1.1. The original, unmodified license is included as [OFL-Roboto.txt](./OFL-Roboto.txt), downloaded from [the matching release tag](https://raw.githubusercontent.com/googlefonts/roboto-3-classic/v3.016/OFL.txt).
- The unhinted static builds keep a single fixed weight per font and avoid platform-specific Android/ChromeOS metric variants. No subsetting, name changes, or font conversion was applied.

## Inter

- Project: [Inter by Rasmus Andersson and contributors](https://github.com/rsms/inter).
- Release: [v4.1](https://github.com/rsms/inter/releases/tag/v4.1).
- Download: [Inter-4.1.zip](https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip).
- Archive member: `extras/ttf/Inter-Bold.ttf`.
- License: SIL Open Font License 1.1. The original, unmodified archive `LICENSE.txt` is included as [OFL-Inter.txt](./OFL-Inter.txt).
- This is the static hinted upright Bold design, not Inter Display or Inter Variable. No subsetting, name changes, or font conversion was applied.

## Verification

The fonts were downloaded on 2026-11-30. TrueType table inspection confirmed each weight in `OS/2.usWeightClass`, the expected family/PostScript names, and the absence of an `fvar` table. Files retain their original bytes. Checksums below identify the exact assets used. English preview typography was compared manually on iOS; Android and translated-script visual checks remain open in the [migration plan](../../../docs/ui-migration-plan.md#m1--native-design-kit). These families do not include every script supported by ReadyNow; keep native glyph fallback available for translated content.

### Roboto-Regular.ttf

- Weight: 400; static upright TrueType.
- Version: Version 3.016
- PostScript name: `Roboto-Regular`.
- Bytes: 396752.
- SHA-256: `39548fd9d6250717a5fcfe00b1b0ade234c1f5be8a40818c37e995c13c844df1`.

### Roboto-Medium.ttf

- Weight: 500; static upright TrueType.
- Version: Version 3.016
- PostScript name: `Roboto-Medium`.
- Bytes: 397140.
- SHA-256: `663bedb17df44144ea2ccf4c3a3c1853547bcfed2395ad29904502ea92c74bcb`.

### Roboto-Bold.ttf

- Weight: 700; static upright TrueType.
- Version: Version 3.016
- PostScript name: `Roboto-Bold`.
- Bytes: 398984.
- SHA-256: `15216b8c5fd9ccfe4ecfc316eb8038ecb556814cea2f1eabda4c9d41e434becb`.

### Inter-Bold.ttf

- Weight: 700; static upright TrueType.
- Version: Version 4.001;git-9221beed3
- PostScript name: `Inter-Bold`.
- Bytes: 420428.
- SHA-256: `288316099b1e0a47a4716d159098005eef7c0066921f34e3200393dbdb01947f`.

