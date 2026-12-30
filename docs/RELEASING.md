# Releasing Nova on macOS

## Release record

| Item | Evidence or owner |
| --- | --- |
| First platform and channel | macOS via TestFlight & App Store Connect (`NovaWave Search`, App ID `6751020702`, bundle ID `andrewbierman.nova`). [Roadmap](ROADMAP.md) |
| Verified baseline | `343da4f8ac18b1b2d7f171f3294eb2c49f166ecb`, inventoried December 7, 2026 UTC. Four portable tests passed. [Baseline](https://github.com/andrew-bierman/nova/tree/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb) |
| Release-source candidate | Pending. Pin the full SHA after launch fixes merge and the exact source passes portable and native verification, green CI (`NovaTests`, `NovaExtensionTests`, `NovaUITests`, `Tests/*.test.mjs`, `Tests/e2e/extension.e2e.mjs`), and the Release build. Record the merged PRs, check URLs, test results, and toolchain. A later documentation-only merge may retain that source SHA after comparing the trees. Requalify when release source or signing settings change. |
| Build and upload | The version is the tag; see [Versions](#versions). Build numbers (`CFBundleVersion`) auto-increment via [`scripts/resolve-asc-build-number.mjs`](../scripts/resolve-asc-build-number.mjs) (overridable with the `build_number` workflow input). Record the actual archive and uploaded versions. |
| Automation | Qualification is gated by automated CI (`Tests/*.test.mjs`, `Tests/e2e/extension.e2e.mjs`, `NovaTests`, `NovaExtensionTests`, `NovaUITests`) and Release build checks; no manual Safari or tester QA smoke gates are required. |

## Versions

Nobody edits a version number by hand. A merge to `main` tags the next version (`vX.Y.Z`) once release checks and E2E pass on that commit, using [`.github/workflows/version.yml`](../.github/workflows/version.yml). On `main`, `MARKETING_VERSION` and the extension manifest read `0.0.0`, which marks a development build. The tag points at a child of the merged `main` commit that modifies only [`Nova.xcodeproj/project.pbxproj`](../Nova.xcodeproj/project.pbxproj) and [`Shared (Extension)/Resources/manifest.json`](../Shared%20%28Extension%29/Resources/manifest.json) to stamp `X.Y.Z`. To choose the next number yourself, raise `start` in [`.github/version.json`](../.github/version.json).

### TestFlight workflow rules ([`testflight.yml`](../.github/workflows/testflight.yml))

A new tag from the Version workflow uploads nothing, because a tag pushed by that workflow does not start another one. To send it to TestFlight, run `gh workflow run testflight.yml --ref vX.Y.Z`. A `v*` tag pushed by hand also starts `testflight.yml`. Either way the workflow enforces these automated guards before archiving:

1. **Strict tag format & lineage:** `$GITHUB_REF` must match `refs/tags/vX.Y.Z` (`X.Y.Z != 0.0.0`), the tagged commit (or its first parent, when it is a version-bump child commit touching only `Nova.xcodeproj/project.pbxproj` and `Shared (Extension)/Resources/manifest.json`) must be an ancestor of `origin/main`, and `Nova.xcodeproj/project.pbxproj` must contain `MARKETING_VERSION = X.Y.Z;`.
2. **Pre-upload `verify` gate:** runs `node --test --test-concurrency=2 Tests/*.test.mjs`, Chromium Playwright E2E (`Tests/e2e/extension.e2e.mjs`), and `xcodebuild test` for `Nova (macOS)` before the `testflight` upload job begins.
3. **Build number & export compliance:** resolves `CURRENT_PROJECT_VERSION` via [`scripts/resolve-asc-build-number.mjs`](../scripts/resolve-asc-build-number.mjs) (or optional `build_number` input), validates numeric `CFBundleVersion` format, and checks that the archived `CFBundleShortVersionString` equals `${GITHUB_REF_NAME#v}` before `xcodebuild -exportArchive`.
4. **Required repository secrets:** `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_BASE64` (plus optional `APPLE_TEAM_ID`, defaulting to `666HGMV2LU`). Temporary `.p8` key material is removed in an `if: always()` cleanup step.

## Targets and prerequisites

Use the shared `Nova (macOS)` scheme in `Nova.xcodeproj`. Its archive action uses Release, and its host target embeds the `Nova Extension (macOS)` target. Archive from the host scheme to package both targets. [Xcode project](../Nova.xcodeproj/project.pbxproj)

| Target | Bundle ID | Entitlements |
| --- | --- | --- |
| `Nova (macOS)` → `Nova.app` | `andrewbierman.nova` | [Host entitlement file](../macOS%20%28App%29/NovaExtension.entitlements) |
| `Nova Extension (macOS)` → `Nova Extension.appex` | `andrewbierman.nova.Extension` | [Extension entitlement file](../macOS%20%28Extension%29/NovaExtension.entitlements) |

Both targets use automatic signing (`DEVELOPMENT_TEAM = 666HGMV2LU`). Their checked-in entitlements enable App Sandbox (`com.apple.security.app-sandbox`), outgoing network connections (`com.apple.security.network.client`), and read-only access to user-selected files. Both bundles declare non-exempt encryption export compliance (`INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO` on the app target and `ITSAppUsesNonExemptEncryption = false` in [`macOS (Extension)/Info.plist`](../macOS%20%28Extension%29/Info.plist)). App Store Connect app record `6751020702` (`andrewbierman.nova`) is active; confirm that the signing team resolves App Store distribution signing and provisioning for both `andrewbierman.nova` and `andrewbierman.nova.Extension`, and check Xcode against Apple's current upload requirements. Keep credentials and test keys out of the evidence. [Safari extension distribution](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) · [Apple upload requirements and roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) · [App record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)

## Qualify the candidate

In a clean, isolated checkout from current `origin/main`, record `git rev-parse HEAD` and run the portable checks. Repeat them on the reviewed roadmap PR and when the release source differs.

```bash
node --test --test-concurrency=2 Tests/*.test.mjs
git diff --check origin/main...HEAD
```

### Automated release preflight checklist ([`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs))

`Tests/release-preflight.test.mjs` verifies the shipped configuration files on every PR and `main` build so drift fails before archiving:

- [ ] **Bundle IDs:** `Nova (macOS)` = `andrewbierman.nova`, `Nova Extension (macOS)` = `andrewbierman.nova.Extension` (consistent across Debug & Release).
- [ ] **Signing:** `CODE_SIGN_STYLE = Automatic` and `DEVELOPMENT_TEAM = 666HGMV2LU` on both macOS targets.
- [ ] **Version parity:** `Shared (Extension)/Resources/manifest.json` `version` matches `MARKETING_VERSION` on both macOS targets and matches `^\d+\.\d+\.\d+$`; [`.github/version.json`](../.github/version.json) declares both `Nova.xcodeproj/project.pbxproj` and `Shared (Extension)/Resources/manifest.json`.
- [ ] **Export options:** [`macOS (App)/ExportOptions-AppStore.plist`](../macOS%20%28App%29/ExportOptions-AppStore.plist) sets `destination = upload`, `method = app-store-connect`, `signingStyle = automatic`, `teamID = 666HGMV2LU`, `uploadSymbols = true`, `stripSwiftSymbols = true`.
- [ ] **Extension Info.plist:** [`macOS (Extension)/Info.plist`](../macOS%20%28Extension%29/Info.plist) sets `SFSafariWebExtension.BundleIdentifier = $(PRODUCT_BUNDLE_IDENTIFIER)` and `NSExtensionPointIdentifier = com.apple.Safari.web-extension`.
- [ ] **Export compliance:** `INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO` on `Nova (macOS)` and `ITSAppUsesNonExemptEncryption = false` in `macOS (Extension)/Info.plist`.
- [ ] **Entitlements:** both [`macOS (App)/NovaExtension.entitlements`](../macOS%20%28App%29/NovaExtension.entitlements) and [`macOS (Extension)/NovaExtension.entitlements`](../macOS%20%28Extension%29/NovaExtension.entitlements) enable `com.apple.security.app-sandbox` and `com.apple.security.network.client`.
- [ ] **Metadata parity:** [`Shared (App)/AppConfig.swift`](../Shared%20%28App%29/AppConfig.swift), `docs/RELEASING.md`, and `docs/ROADMAP.md` agree on `andrewbierman.nova`, `andrewbierman.nova.Extension`, `666HGMV2LU`, `https://biermancollective.com/privacy-policy`, and `https://github.com/andrew-bierman/nova/issues`.

### Native macOS verification

On an authorized Mac, record `xcodebuild -version` and confirm the shared scheme appears in the project listing. Run the focused `PageSummaryTests` check as well as the full `Nova (macOS)` suite (`NovaTests` + `NovaExtensionTests`) and Release build:

```bash
xcodebuild -list -project Nova.xcodeproj
xcodebuild test -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -destination 'platform=macOS' -only-testing:NovaTests/PageSummaryTests \
  CODE_SIGNING_ALLOWED=NO
xcodebuild test -jobs 3 -parallel-testing-enabled NO \
  -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO
xcodebuild build -jobs 3 -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -configuration Release -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO
```

Review any candidate changes to the project, both entitlement files, the bundle IDs, and [the PageSummary model](../Shared%20%28Extension%29/Models/PageSummary.swift) for archive and stored-ID compatibility. Record evaluated CI checks and the effective merge rules alongside the results for the tested SHA. [Main ruleset](https://github.com/andrew-bierman/nova/rules/13639811)

## Archive and distribute

Andrew handles authenticated actions or expressly authorizes a delegate. Record each checkpoint against the qualified SHA and keep signing, validation, upload, and processing evidence together.

| Action | Checkpoint |
| --- | --- |
| Check out the version tag made from the pinned SHA and open `Nova.xcodeproj`. Select `Nova (macOS)` and a Mac archive destination. In the scheme verify Archive uses Release. In both targets verify the signing team, bundle IDs, and matching version/build. Compare the build number with App Store Connect. | The source matches the verified SHA, both signing configurations resolve, and the team has an available version/build. |
| Choose **Product > Archive** and select the result in Organizer. In the archive inspect `Products/Applications/Nova.app` and its `Contents/PlugIns/Nova Extension.appex`. Verify their bundle IDs, version/build, and signatures. Compare the signed entitlements with the project files. Use Organizer's **Validate App** and resolve its findings. | Organizer recognizes a macOS app archive. The signed host and extension are present with the expected identities and entitlements, and validation succeeds. |
| Select **Distribute App** in Organizer. Choose **TestFlight & App Store** if the build may go to App Review later. Choose **TestFlight Internal Only** if Andrew confirms the build is restricted to internal testers. Confirm signing and the final version/build in the upload flow. | Xcode confirms delivery. Once processing finishes, App Store Connect shows the expected macOS build under Nova. Record the uploaded version/build and delivery evidence. |
| In App Store Connect, open **Apps > Nova > TestFlight**. Resolve processing findings and any export-compliance prompt. Under **Internal Testing**, select or create the authorized group, add the build and its `What to Test` notes, and confirm intended testers have access. | The processed build is available in TestFlight for the configured tester group. |

Use `codesign --verify --strict` and `codesign -d --entitlements :-` on both archive bundles when inspecting signatures and signed capabilities. Xcode may re-sign during distribution. Record the final signing and distribution validation result in Organizer. If validation fails, keep the related gate open, attach the failure, and withhold distribution until a reviewed fix is requalified. [Xcode distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [TestFlight internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers) · [Beta export compliance](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/)

## Public release

Complete the Mac App Store listing with the canonical metadata and assets, attach the qualified build, and submit for App Review in App Store Connect:

- **Privacy Policy URL:** `https://biermancollective.com/privacy-policy` (App Privacy: Data Not Collected; see [PRIVACY_POLICY.md](../PRIVACY_POLICY.md))
- **Support URL:** `https://github.com/andrew-bierman/nova/issues`

An Internal Only upload requires a separately eligible build for App Review. Record App Review status and confirmed availability in the Mac App Store. [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review) · [App Store release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)
