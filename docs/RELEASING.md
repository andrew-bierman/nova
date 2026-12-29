# Releasing Nova on macOS

## Release record

| Item | Evidence or owner |
| --- | --- |
| First platform and channel | macOS via TestFlight & App Store Connect (`NovaWave Search`, App ID `6751020702`, bundle ID `andrewbierman.nova`). [Roadmap](ROADMAP.md) |
| Verified baseline | `343da4f8ac18b1b2d7f171f3294eb2c49f166ecb`, inventoried December 7, 2026 UTC. [Baseline](https://github.com/andrew-bierman/nova/tree/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb) |
| Release-source candidate | Pending ([#63](https://github.com/andrew-bierman/nova/issues/63)). Pin a `vX.Y.Z` tag cut from a green `main` merge whose source passes [`release-checks.yml`](../.github/workflows/release-checks.yml), [`e2e.yml`](../.github/workflows/e2e.yml), [`page-summary-tests.yml`](../.github/workflows/page-summary-tests.yml), and [`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs). Record the tag, commit SHA, check URLs, and Xcode version. Requalify whenever release source or signing settings change. |
| Build and upload | The marketing version comes from the `vX.Y.Z` tag; see [Versions](#versions). `CFBundleVersion` is resolved monotonically against App Store Connect builds by [`scripts/resolve-asc-build-number.mjs`](../scripts/resolve-asc-build-number.mjs) (or overridden via `testflight.yml` `build_number` input). |
| Automation | Qualification is gated by automated CI (`Tests/*.test.mjs`, Playwright `Tests/e2e/extension.e2e.mjs`, `NovaTests`, `NovaExtensionTests`, `NovaUITests`, and Release build checks); no manual Safari or tester QA smoke gates are required. |

## Versions

Nobody edits version numbers on `main` by hand. Before [PR #97](https://github.com/andrew-bierman/nova/pull/97), `MARKETING_VERSION` was bumped statically on `main` (most recently `1.0.2` in [PR #84](https://github.com/andrew-bierman/nova/pull/84)). On current `main`, both `MARKETING_VERSION` in [`Nova.xcodeproj/project.pbxproj`](../Nova.xcodeproj/project.pbxproj) and `version` in [`Shared (Extension)/Resources/manifest.json`](../Shared%20%28Extension%29/Resources/manifest.json) read `0.0.0` to mark a development build.

After each merge to `main`, [`.github/workflows/version.yml`](../.github/workflows/version.yml) waits for `release-checks.yml` and `e2e.yml` to pass, then creates a tagged child commit (`vX.Y.Z`, seeded from `"start": "1.0.3"` in [`.github/version.json`](../.github/version.json)) that updates only `Nova.xcodeproj/project.pbxproj` and `Shared (Extension)/Resources/manifest.json` using [`version.yml`](https://github.com/andrew-bierman/.github#versionyml). To jump to a specific next version, raise `start` in [`.github/version.json`](../.github/version.json).

Tags pushed by `version.yml` with the default `GITHUB_TOKEN` do not trigger downstream uploads automatically. To archive and upload a tagged release to TestFlight via [`.github/workflows/testflight.yml`](../.github/workflows/testflight.yml), dispatch the workflow on the tag (or push a `vX.Y.Z` tag directly):

```sh
gh workflow run testflight.yml --ref vX.Y.Z
```

`testflight.yml` enforces strict `refs/tags/vX.Y.Z` rules before running tests or touching Apple credentials:

- `GITHUB_REF` must match `^refs/tags/v([0-9]+\.[0-9]+\.[0-9]+)$` — branches and non-semver refs are rejected.
- The tagged commit must be an ancestor of `origin/main`, or its parent must be an ancestor of `origin/main` with the tag commit modifying only `Nova.xcodeproj/project.pbxproj` and `Shared (Extension)/Resources/manifest.json`.
- Version `0.0.0` is rejected, `Nova.xcodeproj/project.pbxproj` must contain `MARKETING_VERSION = X.Y.Z;`, and the exported `.xcarchive`'s `CFBundleShortVersionString` must match `X.Y.Z`.

## Targets and prerequisites

Use the shared `Nova (macOS)` scheme in `Nova.xcodeproj`. Its archive action uses Release, and its host target embeds `Nova Extension (macOS)`. Archive from the host scheme to package both targets. [Xcode project](../Nova.xcodeproj/project.pbxproj)

| Target | Bundle ID | Entitlements |
| --- | --- | --- |
| `Nova (macOS)` → `Nova.app` | `andrewbierman.nova` | [Host entitlement file](../macOS%20%28App%29/NovaExtension.entitlements) |
| `Nova Extension (macOS)` → `Nova Extension.appex` | `andrewbierman.nova.Extension` | [Extension entitlement file](../macOS%20%28Extension%29/NovaExtension.entitlements) |

Both targets use automatic signing (`DEVELOPMENT_TEAM = 666HGMV2LU`). Their checked-in entitlements enable App Sandbox (`com.apple.security.app-sandbox`), outgoing network connections (`com.apple.security.network.client`), and read-only access to user-selected files (`com.apple.security.files.user-selected.read-only`). App Store Connect app record `6751020702` (`andrewbierman.nova`) is active; confirm that the signing team resolves App Store distribution signing and provisioning for both `andrewbierman.nova` and `andrewbierman.nova.Extension`, and check Xcode against Apple's current upload requirements. Keep credentials and test keys out of the evidence. [Safari extension distribution](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) · [Apple upload requirements and roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) · [App record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)

## Preflight checklist

[`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs) verifies the checked-in release metadata and configuration against drift on every `Release checks`, `PageSummary tests`, and `TestFlight Release` run:

- [ ] **Bundle IDs:** `Nova (macOS)` uses `andrewbierman.nova` and `Nova Extension (macOS)` uses `andrewbierman.nova.Extension` across both Debug and Release configurations.
- [ ] **Signing & team:** Both macOS targets set `CODE_SIGN_STYLE = Automatic` and `DEVELOPMENT_TEAM = 666HGMV2LU`.
- [ ] **Version alignment:** [`Shared (Extension)/Resources/manifest.json`](../Shared%20%28Extension%29/Resources/manifest.json) `version` matches `MARKETING_VERSION` on both `Nova (macOS)` and `Nova Extension (macOS)` (`^\d+\.\d+\.\d+$`), and [`.github/version.json`](../.github/version.json) declares both `Nova.xcodeproj/project.pbxproj` and `Shared (Extension)/Resources/manifest.json`.
- [ ] **App Store Connect export options:** [`macOS (App)/ExportOptions-AppStore.plist`](../macOS%20%28App%29/ExportOptions-AppStore.plist) sets `destination = upload`, `method = app-store-connect`, `signingStyle = automatic`, `teamID = 666HGMV2LU`, `uploadSymbols = true`, and `stripSwiftSymbols = true`.
- [ ] **Safari Web Extension identity:** [`macOS (Extension)/Info.plist`](../macOS%20%28Extension%29/Info.plist) sets `SFSafariWebExtension.BundleIdentifier = $(PRODUCT_BUNDLE_IDENTIFIER)` and `NSExtensionPointIdentifier = com.apple.Safari.web-extension`.
- [ ] **Export compliance:** `Nova (macOS)` sets `INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO` and [`macOS (Extension)/Info.plist`](../macOS%20%28Extension%29/Info.plist) sets `ITSAppUsesNonExemptEncryption = false`.
- [ ] **Entitlements:** Both [`macOS (App)/NovaExtension.entitlements`](../macOS%20%28App%29/NovaExtension.entitlements) and [`macOS (Extension)/NovaExtension.entitlements`](../macOS%20%28Extension%29/NovaExtension.entitlements) enable `com.apple.security.app-sandbox` and `com.apple.security.network.client`.
- [ ] **Canonical app config & docs:** [`Shared (App)/AppConfig.swift`](../Shared%20%28App%29/AppConfig.swift), `docs/RELEASING.md`, and [docs/ROADMAP.md](ROADMAP.md) agree on bundle IDs, team `666HGMV2LU`, Privacy Policy URL (`https://biermancollective.com/privacy-policy`), and Support URL (`https://github.com/andrew-bierman/nova/issues`).

## Qualify the candidate

In a clean, isolated checkout from `origin/main` (or the candidate `vX.Y.Z` tag), record `git rev-parse HEAD` and run the portable suite (which includes [`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs), [`Tests/xcode-test-membership.test.mjs`](../Tests/xcode-test-membership.test.mjs), [`Tests/resolve-asc-build-number.test.mjs`](../Tests/resolve-asc-build-number.test.mjs), and [`Tests/docs-links.test.mjs`](../Tests/docs-links.test.mjs)):

```bash
node --test --test-concurrency=2 Tests/*.test.mjs
git diff --check origin/main...HEAD
```

On macOS, run the same verification commands enforced by [`.github/workflows/release-checks.yml`](../.github/workflows/release-checks.yml) (and re-run in the `verify` job of [`.github/workflows/testflight.yml`](../.github/workflows/testflight.yml) alongside Playwright E2E):

```bash
xcodebuild -version
xcodebuild -list -project Nova.xcodeproj
xcodebuild test -jobs 3 -parallel-testing-enabled NO \
  -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -destination 'platform=macOS' -derivedDataPath .build/ReleaseChecks \
  CODE_SIGNING_ALLOWED=NO
nice -n 10 xcodebuild build -jobs 3 \
  -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -configuration Release -destination 'platform=macOS' \
  -derivedDataPath .build/ReleaseChecks CODE_SIGNING_ALLOWED=NO
```

Review any candidate changes to `Nova.xcodeproj/project.pbxproj`, both entitlement files, bundle IDs, and [the PageSummary model](../Shared%20%28Extension%29/Models/PageSummary.swift) for archive and stored-ID compatibility. Record evaluated CI checks and the effective merge rules alongside the results for the tested SHA. If an authorized Mac supplies independent native evidence while hosted CI is blocked, attach it with the SHA, Xcode version, commands, and results, and leave the green CI gate open. Andrew owns any Actions billing follow-up. [Main ruleset](https://github.com/andrew-bierman/nova/rules/13639811)

Qualification relies on automated CI (`NovaTests`, `NovaExtensionTests`, `NovaUITests`, Playwright `Tests/e2e/extension.e2e.mjs`, and `Tests/*.test.mjs`) and Release build verification. Manual Safari or tester QA smoke gates are not required.

## Archive and distribute

### Automated TestFlight workflow (`testflight.yml`)

[`.github/workflows/testflight.yml`](../.github/workflows/testflight.yml) automates archive and upload once the `verify` job (tag check, `Tests/*.test.mjs`, Playwright E2E, and `Nova (macOS)` `xcodebuild test`) passes on `refs/tags/vX.Y.Z`:

- **Required repository secrets:** `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_BASE64` (plus optional `APPLE_TEAM_ID`, defaulting to `666HGMV2LU`).
- **Build number:** resolved via [`scripts/resolve-asc-build-number.mjs`](../scripts/resolve-asc-build-number.mjs) (strictly greater than existing builds on App ID `6751020702`, or overridden by `workflow_dispatch` input `build_number`).
- **Export & upload:** archives `Nova (macOS)` in Release, confirms `CFBundleShortVersionString` matches the tag version, exports/uploads via `xcodebuild -exportArchive` with [`macOS (App)/ExportOptions-AppStore.plist`](../macOS%20%28App%29/ExportOptions-AppStore.plist), and deletes the temporary `.p8` key in an `always()` cleanup step.

### Manual Xcode Organizer fallback

Andrew handles authenticated actions or expressly authorizes a delegate. Record each checkpoint against the qualified tag/SHA and keep signing, validation, upload, and processing evidence together.

| Action | Checkpoint |
| --- | --- |
| Check out the `vX.Y.Z` tag made from the pinned SHA and open `Nova.xcodeproj`. Select `Nova (macOS)` and a Mac archive destination. In the scheme verify Archive uses Release. In both targets verify the signing team, bundle IDs, and matching version/build. Compare the build number with App Store Connect. | The source matches the verified tag, both signing configurations resolve, and the team has an available version/build. |
| Choose **Product > Archive** and select the result in Organizer. In the archive inspect `Products/Applications/Nova.app` and its `Contents/PlugIns/Nova Extension.appex`. Verify their bundle IDs, version/build, and signatures. Compare the signed entitlements with the project files. Use Organizer's **Validate App** and resolve its findings. | Organizer recognizes a macOS app archive. The signed host and extension are present with the expected identities and entitlements, and validation succeeds. |
| Select **Distribute App** in Organizer. Choose **TestFlight & App Store** if the build may go to App Review later. Choose **TestFlight Internal Only** if Andrew confirms the build is restricted to internal testers. Confirm signing and the final version/build in the upload flow. | Xcode confirms delivery. Once processing finishes, App Store Connect shows the expected macOS build under Nova. Record the uploaded version/build and delivery evidence. |
| In App Store Connect, open **Apps > Nova > TestFlight**. Resolve processing findings and any export-compliance prompt. Under **Internal Testing**, select or create the authorized group, add the build and its `What to Test` notes, and confirm intended testers have access. | The processed build is available in TestFlight for the configured tester group. |

Use `codesign --verify --strict` and `codesign -d --entitlements :-` on both archive bundles when inspecting signatures and signed capabilities. Xcode may re-sign during distribution. Record the final signing and distribution validation result in Organizer. If validation fails, keep the related gate open, attach the failure, and withhold distribution until a reviewed fix is requalified. [Xcode distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [TestFlight internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers) · [Beta export compliance](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/)

## Public release

Complete the Mac App Store listing with the canonical metadata and assets, attach the qualified build, and submit for App Review in App Store Connect:

- **Privacy Policy URL:** `https://biermancollective.com/privacy-policy` (App Privacy: Data Not Collected; see [`PRIVACY_POLICY.md`](../PRIVACY_POLICY.md))
- **Support URL:** `https://github.com/andrew-bierman/nova/issues`

An Internal Only upload requires a separately eligible build for App Review. Record App Review status and confirmed availability in the Mac App Store. [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review) · [App Store release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)
