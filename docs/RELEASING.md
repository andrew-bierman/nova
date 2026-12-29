# Releasing Nova on macOS

## Release record

| Item | Evidence or owner |
| --- | --- |
| First platform and channel | macOS via TestFlight & App Store Connect (`NovaWave Search`, App ID `6751020702`, bundle ID `andrewbierman.nova`). [Roadmap](ROADMAP.md) |
| Verified baseline | `343da4f8ac18b1b2d7f171f3294eb2c49f166ecb`, inventoried December 7, 2026 UTC. Four portable tests passed. [Baseline](https://github.com/andrew-bierman/nova/tree/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb) |
| Release-source candidate | Pending. Pin the full SHA after launch fixes merge and the exact source passes portable and native verification, green CI (`NovaTests`, `NovaExtensionTests`, `NovaUITests`, `Tests/*.test.mjs`), and the Release build. Record the merged PRs, check URLs, test results, and toolchain. A later documentation-only merge may retain that source SHA after comparing the trees. Requalify when release source or signing settings change. |
| Build and upload | The version is the tag; see [Versions](#versions). Record the actual archive and uploaded versions because Xcode and App Store Connect can manage build numbers at distribution time. |
| Automation | Qualification is gated by automated CI (`Tests/*.test.mjs`, `NovaTests`, `NovaExtensionTests`, `NovaUITests`) and Release build checks; no manual Safari or tester QA smoke gates are required. |

## Versions

Nobody edits a version number. A merge to `main` tags the next one (`vX.Y.Z`) once the release checks and E2E pass on that commit, using [`version.yml`](https://github.com/andrew-bierman/.github#versionyml). On `main`, `MARKETING_VERSION` and the extension manifest read `0.0.0`, which marks a development build. The tag points at a child of the merged commit where they hold the number, so build release candidates from the tag. To choose the next number yourself, raise `start` in [`.github/version.json`](../.github/version.json).

A new tag uploads nothing. To send one to TestFlight, run `gh workflow run testflight.yml --ref vX.Y.Z`. The run refuses a branch, a tag not made from `main`, and an archive whose version differs from the tag.

## Targets and prerequisites

Use the shared `Nova (macOS)` scheme in `Nova.xcodeproj`. Its archive action uses Release, and its host target embeds the `Nova Extension (macOS)` target. Archive from the host scheme to package both targets. [Xcode project](../Nova.xcodeproj/project.pbxproj)

| Target | Bundle ID | Entitlements |
| --- | --- | --- |
| `Nova (macOS)` → `Nova.app` | `andrewbierman.nova` | [Host entitlement file](../macOS%20%28App%29/NovaExtension.entitlements) |
| `Nova Extension (macOS)` → `Nova Extension.appex` | `andrewbierman.nova.Extension` | [Extension entitlement file](../macOS%20%28Extension%29/NovaExtension.entitlements) |

Both targets use automatic signing. Their checked-in entitlements enable App Sandbox, outgoing network connections, and read-only access to user-selected files. App Store Connect app record `6751020702` (`andrewbierman.nova`) is active; confirm that the signing team resolves App Store distribution signing and provisioning for both `andrewbierman.nova` and `andrewbierman.nova.Extension`, and check Xcode against Apple's current upload requirements. Keep credentials and test keys out of the evidence. [Safari extension distribution](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) · [Apple upload requirements and roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) · [App record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)

## Qualify the candidate

In a clean, isolated checkout from current `origin/main`, record `git rev-parse HEAD` and run the portable checks. Repeat them on the reviewed roadmap PR and when the release source differs.

```bash
node --test Tests/agent-search.test.mjs
git diff --check origin/main...HEAD
```

The portable suite also carries the release preflight, `Tests/release-preflight.test.mjs`. It reads the shipped files rather than a live build: the macOS bundle IDs and signing team in the project, the extension manifest version against the app version, the App Store Connect export options, the sandbox and network entitlements, and the canonical privacy policy and support URLs in the app config and these docs. A failure means the source no longer matches the configuration the archive needs, so run it before an archive and keep the credential-gated steps for the qualified SHA.

On an authorized Mac, record `xcodebuild -version` and confirm the shared scheme appears in the project listing. Run the focused test on PR #41's reviewed head and confirm its test source is in `NovaTests`. The baseline excludes `PageSummaryTests.swift` from target membership. Require the Xcode log or `.xcresult` to show the eight actual cases, including `testPageSummaryCodableRoundTrip` and `testPageSummaryDecodingFromJSON`. The reported Linux Swift results are model evidence. The historical Actions job failed before Xcode ran. [PR #41 disposition](https://github.com/andrew-bierman/nova/pull/41#issuecomment-7464802228) · [Failed Actions job](https://github.com/andrew-bierman/nova/actions/runs/45557021671/job/139011419491)

```bash
xcodebuild -list -project Nova.xcodeproj
xcodebuild test -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -destination 'platform=macOS' -only-testing:NovaTests/PageSummaryTests \
  CODE_SIGNING_ALLOWED=NO
```

Run the full suite and a Release build on the actual candidate. Review any candidate changes to the project, both entitlement files, the bundle IDs and [the PageSummary model](../Shared%20%28Extension%29/Models/PageSummary.swift) for archive and stored-ID compatibility. Record evaluated CI checks and the effective merge rules alongside the results for the tested SHA. If an authorized Mac supplies independent native evidence while hosted CI is blocked, attach it with the SHA, Xcode version, commands and results, and leave the green CI gate open. Andrew owns any Actions billing follow-up. [Main ruleset](https://github.com/andrew-bierman/nova/rules/13639811)

```bash
xcodebuild test -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -destination 'platform=macOS' -only-testing:NovaTests CODE_SIGNING_ALLOWED=NO
xcodebuild build -project Nova.xcodeproj -scheme 'Nova (macOS)' \
  -configuration Release -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO
```

Qualification relies on automated CI (`NovaTests`, `NovaExtensionTests`, `NovaUITests`, and `Tests/*.test.mjs`) and Release build verification. Manual Safari or tester QA smoke gates are not required.

## Archive and distribute

Andrew handles authenticated actions or expressly authorizes a delegate. Record each checkpoint against the qualified SHA and keep signing, validation, upload and processing evidence together.

| Action | Checkpoint |
| --- | --- |
| Check out the version tag made from the pinned SHA and open `Nova.xcodeproj`. Select `Nova (macOS)` and a Mac archive destination. In the scheme verify Archive uses Release. In both targets verify the signing team, bundle IDs and matching version/build. Compare the build number with App Store Connect. | The source matches the verified SHA, both signing configurations resolve and the team has an available version/build. |
| Choose **Product > Archive** and select the result in Organizer. In the archive inspect `Products/Applications/Nova.app` and its `Contents/PlugIns/Nova Extension.appex`. Verify their bundle IDs, version/build and signatures. Compare the signed entitlements with the project files. Use Organizer's **Validate App** and resolve its findings. | Organizer recognizes a macOS app archive. The signed host and extension are present with the expected identities and entitlements, and validation succeeds. |
| Select **Distribute App** in Organizer. Choose **TestFlight & App Store** if the build may go to App Review later. Choose **TestFlight Internal Only** if Andrew confirms the build is restricted to internal testers. Confirm signing and the final version/build in the upload flow. | Xcode confirms delivery. Once processing finishes, App Store Connect shows the expected macOS build under Nova. Record the uploaded version/build and delivery evidence. |
| In App Store Connect, open **Apps > Nova > TestFlight**. Resolve processing findings and any export-compliance prompt. Under **Internal Testing**, select or create the authorized group, add the build and its `What to Test` notes, and confirm intended testers have access. | The processed build is available in TestFlight for the configured tester group. |

Use `codesign --verify --strict` and `codesign -d --entitlements :-` on both archive bundles when inspecting signatures and signed capabilities. Xcode may re-sign during distribution. Record the final signing and distribution validation result in Organizer. If validation fails, keep the related gate open, attach the failure, and withhold distribution until a reviewed fix is requalified. [Xcode distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [TestFlight internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers) · [Beta export compliance](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/)

## Public release

Complete the Mac App Store listing with the canonical metadata and assets, attach the qualified build, and submit for App Review in App Store Connect:

- **Privacy Policy URL:** `https://biermancollective.com/privacy-policy` (App Privacy: Data Not Collected; see [PRIVACY_POLICY.md](../PRIVACY_POLICY.md))
- **Support URL:** `https://github.com/andrew-bierman/nova/issues`

An Internal Only upload requires a separately eligible build for App Review. Record App Review status and confirmed availability in the Mac App Store. [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review) · [App Store release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)
