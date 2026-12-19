# Releasing Nova on macOS

## Release record

| Item | Evidence or owner |
| --- | --- |
| First platform and channel | macOS with internal TestFlight is the working sequence. Andrew confirms the target, tester group and whether the same build should be eligible for public review. [Roadmap](ROADMAP.md) |
| Verified baseline | `343da4f8ac18b1b2d7f171f3294eb2c49f166ecb`, inventoried December 7, 2026 UTC. Four portable tests passed. [Baseline](https://github.com/andrew-bierman/nova/tree/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb) |
| Release-source candidate | Pending. The qualification owner pins the full SHA after launch fixes merge and the exact source passes portable and native verification, green CI, the Release build and the development-signed smoke. Record the merged PRs, check URLs, test results, and toolchain. A later documentation-only merge may retain that source SHA after comparing the trees. Requalify when release source or signing settings change. |
| Build and upload | Pending. Andrew confirms the Apple account, app record, test group and unused version/build. The checked-in pair is `1.0.1 (1)`. Record the actual archive and uploaded versions because Xcode can manage build numbers at distribution time. |
| Automation | The baseline has no tracked GitHub Actions workflows or Apple release pipeline. PR #41 proposes a focused macOS test workflow. At qualification record the workflows present on the candidate, the green runs and their SHA, and any account-side automation Andrew confirms. The archive, upload and group assignment below are manual. [PR #41 workflow](https://github.com/andrew-bierman/nova/blob/4763400f24bb2a965b09511c9911effd971a6dd9/.github/workflows/page-summary-tests.yml) |

## Targets and prerequisites

Use the shared `Nova (macOS)` scheme in `Nova.xcodeproj`. Its archive action uses Release, and its host target embeds the `Nova Extension (macOS)` target. Archive from the host scheme to package both targets. [Xcode project](../Nova.xcodeproj/project.pbxproj)

| Target | Bundle ID | Entitlements |
| --- | --- | --- |
| `Nova (macOS)` → `Nova.app` | `andrewbierman.nova` | [Host entitlement file](../macOS%20%28App%29/NovaExtension.entitlements) |
| `Nova Extension (macOS)` → `Nova Extension.appex` | `andrewbierman.nova.Extension` | [Extension entitlement file](../macOS%20%28Extension%29/NovaExtension.entitlements) |

Both targets use automatic signing. Their checked-in entitlements enable App Sandbox, outgoing network connections, and read-only access to user-selected files. Andrew confirms the active Apple Developer Program membership and agreements, a role with App Store Connect access to Nova, the macOS app record for `andrewbierman.nova`, and the authorized signing team. In Xcode **Signing & Capabilities**, confirm that the team can resolve Apple Development signing for the local smoke and App Store distribution signing and provisioning for both bundle IDs. Check the Mac's Xcode against the project's needs and Apple's current upload requirements. Keep credentials and test keys out of the evidence. [Safari extension distribution](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) · [Apple upload requirements and roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) · [App record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)

## Qualify the candidate

In a clean, isolated checkout from current `origin/main`, record `git rev-parse HEAD` and run the portable checks. Repeat them on the reviewed roadmap PR and when the release source differs.

```bash
node --test Tests/agent-search.test.mjs
git diff --check origin/main...HEAD
```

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

In Xcode select `Nova (macOS)`, use the local Mac destination, and choose **Product > Run** with development signing. Verify Safari sees the embedded extension and run the smoke below on the development-signed build. Before upload, record the passing smoke against the candidate SHA, including saving and reopening the same summary after relaunch on that build.

During Mac qualification, verify the native app's API-key refresh. If Nova opens in the minimal host view, click the star seven times in quick succession, choose **Enable** in the **Developer Mode** dialog, and reopen Nova after it quits. In **Nova > Settings > API Configuration**, enter an authorized Perplexity test key. Select **AI** in Nova and confirm a search returns an answer. Clear the key in the same settings field, then run a new AI search without relaunching. Expect **Please configure your API key in settings**. Restore the test key and confirm a fresh search returns an answer, still without relaunching. Record the three outcomes against the candidate SHA and omit the key itself. [Issue #16](https://github.com/andrew-bierman/nova/issues/16)

## Archive and distribute

Andrew handles authenticated actions or expressly authorizes a delegate. Record each checkpoint against the qualified SHA and keep signing, validation, upload and processing evidence together.

| Action | Checkpoint |
| --- | --- |
| Check out the pinned SHA and open `Nova.xcodeproj`. Select `Nova (macOS)` and a Mac archive destination. In the scheme verify Archive uses Release. In both targets verify the signing team, bundle IDs and matching version/build. Compare the build number with App Store Connect. | The source matches the verified SHA, both signing configurations resolve and the team has an available version/build. |
| Choose **Product > Archive** and select the result in Organizer. In the archive inspect `Products/Applications/Nova.app` and its `Contents/PlugIns/Nova Extension.appex`. Verify their bundle IDs, version/build and signatures. Compare the signed entitlements with the project files. Use Organizer's **Validate App** and resolve its findings. | Organizer recognizes a macOS app archive. The signed host and extension are present with the expected identities and entitlements, and validation succeeds. |
| Select **Distribute App** in Organizer. Choose **TestFlight & App Store** if the build may go to App Review later. Choose **TestFlight Internal Only** if Andrew confirms the build is restricted to internal testers. Confirm signing and the final version/build in the upload flow. | Xcode confirms delivery. Once processing finishes, App Store Connect shows the expected macOS build under Nova. Record the uploaded version/build and delivery evidence. |
| In App Store Connect, open **Apps > Nova > TestFlight**. Resolve processing findings and any export-compliance prompt. Under **Internal Testing**, select or create the authorized group, add the build and its `What to Test` notes, and confirm intended testers have access. | The processed build is available to the agreed group. A tester installs that version/build through TestFlight on a supported Mac and repeats the Safari smoke, including saving and reopening the same summary after relaunch. Keep the TestFlight checkpoint pending until the tester records a passing result for the installed version/build. |

Use `codesign --verify --strict` and `codesign -d --entitlements :-` on both archive bundles when inspecting signatures and signed capabilities. Xcode may re-sign during distribution. Record the final signing and distribution validation result in Organizer. If validation or the smoke fails, keep the related gate open, attach the failure, and have Andrew withhold distribution until a reviewed fix is requalified. [Xcode distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [TestFlight internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers) · [Beta export compliance](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/)

## Safari smoke

Run this sequence on both the development-signed candidate and the installed TestFlight build. Make sure Safari is using the expected copy of Nova when both are present.

1. Launch Nova. In **Safari > Settings > Extensions**, enable Nova in a clean test profile and confirm the toolbar popup opens.
2. Open a new tab. Enter an authorized Perplexity test key at Nova's welcome prompt and select **Save & Start**. Confirm the page reloads and the search box is usable.
3. Select **Web** in Nova's new tab, run a search, and confirm it opens web results. Open a fresh Nova tab, select **AI**, and confirm a query renders an answer using the extension's new-tab key.
4. Check the toolbar popup's key setup separately. **Settings > Save Key** stores a session key for the popup. Keep authenticated popup smoke pending until the qualification owner verifies with a dummy value that the candidate's key-save path keeps it out of logs. The reviewed background handler logs the full save request. Once verified, save an authorized test key through the popup, open a public test page, select **Summarize Page**, and confirm the popup renders a summary.
5. In the toolbar popup, select **Save Summary** on the rendered summary and confirm it appears under **Saved Summaries**. Quit and reopen Nova and Safari, reopen the toolbar popup, select the saved entry under **Saved Summaries** to confirm it renders in the summary viewer, then select **Delete** on that entry and confirm it stays removed after another relaunch.
6. Record the source SHA for the development build or the installed version/build for TestFlight, macOS and Safari versions, the public test URL, and the outcome or blocker for each check. Keep test keys out of the evidence. [Running a Safari web extension](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

## Public release

After Andrew approves public distribution, complete the Mac App Store listing, including assets, app privacy and review information. Attach the qualified build eligible for public review and submit it in App Store Connect. An Internal Only upload requires a separately eligible build for App Review. Record App Review status, Andrew's release decision and confirmed availability in the Mac App Store. [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review) · [App Store release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option)
