---
title: "Nova: Trustworthy Search, Collections and Proof - Plan"
type: feat
date: 2026-12-25
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Nova: Trustworthy Search, Collections and Proof - Plan

## Goal Capsule

- **Objective:** A person who types an address, a question or a term into Nova lands where they expect, can see and control what leaves their browser, and can use every control with a keyboard or VoiceOver.
- **Means:** Fix routing in one shared classifier (KTD1), make page context explicit (KTD3), rebuild collections as real controls (KTD4), and run the extension's own scripts in E2E (KTD2).
- **Authority hierarchy:** Requirements R1-R16 win on behavior, KTD1-KTD6 on mechanism. Units carry only local deltas.
- **Stop conditions:** Stop and report if Safari's extension model rejects a planned change, if a change needs an Apple account, signing or App Store Connect, or if a fix would discard a user's stored favorites, collections or summaries.
- **Execution profile:** Four PRs. PR1 lands first because it makes the later proof real. PR2, PR3 and PR4 build on it.
- **Finisher:** `ce-work` implements, runs `ce-code-review`, and merges each PR once review and checks are clean. Merging to `main` ships nothing: `testflight.yml` runs only on a `v*` tag or by hand.

---

## Product Contract

### Summary

Nova's search sends plain addresses to Google or to an AI provider, its collections cannot be filled or reopened, and its main app reports an enabled extension without checking.
This plan fixes those, tells people what page content is shared before it is sent, and replaces an E2E shim that currently stands in for the code it should test.

### Problem Frame

Everything below was read at `f765b5b`, the head of `main`.
The new-tab box is the product's front door, and `github.com/user` there falls through to AI because the only path to navigation requires `http(s)://` or `www.` (`Shared (Extension)/Resources/nova-shared.js`, `performSearch`).
The popup sends the full page URL and page text to Perplexity (`popup.js`, `summarizePage`), while `PRIVACY_POLICY.md` says only search queries leave the device.
The Playwright suite cannot catch message-contract breaks, because `installBrowserShim` in `Tests/e2e/extension.e2e.mjs` reimplements every background action.

### Requirements

**Search routing**

- R1. In Smart mode, a bare host with an optional port, path, query or fragment navigates to it over HTTPS, and `localhost` and IPv4 hosts navigate over HTTP.
- R2. In Smart mode, dotted terms that are not plausible hosts, such as `Node.js` or `v1.2.3`, and email addresses do not navigate.
- R3. Explicit AI and Web modes never reinterpret a term as an address unless it starts with `http://` or `https://`, in the extension and in the native app.
- R4. Smart mode matches question words as whole words, so `dominos` and `island hotels` are not routed to AI by a fragment.

**Privacy and data sharing**

- R5. A page URL sent to the AI provider carries only scheme, host and path: no credentials, query or fragment.
- R6. Before a question is sent, the popup shows whether page text will be included, and the person can turn it off for that question.
- R7. Site domains are not sent to a third-party favicon service. Sites show their emoji or first letter.
- R8. `PRIVACY_POLICY.md` and in-app privacy links describe the shipped behavior, including page content, key storage and web search provider.

**Collections and saved data**

- R9. A person can make a collection active, see that it is active, search into it, and stop.
- R10. A saved query in a collection reruns when activated.
- R11. Deleting a favorite, a saved summary or a collection offers Undo, and clearing search history asks first.

**Accessibility and polish**

- R12. Every control in the popup and new tab is reachable and operable by keyboard, has an accessible name, and shows a visible focus ring.
- R13. Dialogs take focus, trap it, close on Escape and return focus to the control that opened them. Loading and errors are announced.
- R14. The popup is fully legible in light and dark appearance, with body and secondary text at 4.5:1 or better.
- R15. The macOS app shows the extension as enabled, disabled or unknown from Safari's own answer, and its version from the bundle.

**Proof**

- R16. Extension E2E runs the shipped `background.js`, `content.js`, `popup.js` and `newtab.js` together, with only the AI provider's network mocked.

### Key Decisions

- **Remove remote favicons rather than make them optional.** Fewer settings and no hidden disclosure. Governs R7.
- **Undo for single items, confirmation only for clearing history.** Undo is faster and history cannot be rebuilt. Governs R11.
- **Repeat work on `PopupView.swift` is out.** The owner has an open question on deleting it. Governs Scope Boundaries.

### Key Flows

- F1. Ask about a page
  - **Trigger:** The person types a question in the popup.
  - **Steps:** The question looks page-related; an "Include this page" control appears, on; the person may turn it off; the request is sent with or without page text; the answer renders.
  - **Covered by:** R5, R6
- F2. Search into a collection
  - **Trigger:** The person opens a collection and chooses "Search into this collection".
  - **Steps:** The dialog closes; a chip by the search box names the collection; each search is saved to it; the chip's close button ends it.
  - **Covered by:** R9, R10

### Acceptance Examples

- AE1. Covers R1, R2. Given Smart mode, `example.com`, `github.com/user?tab=repositories`, `localhost:3000` and `192.168.1.10/admin` navigate; `Node.js`, `v1.2.3`, `me@example.com` and `example.com reviews` do not.
- AE2. Covers R3. Given AI mode, `Node.js` asks the AI. Given Web mode, it runs a web search.
- AE3. Covers R5. Given an active tab at `https://user:pw@site.test/doc?token=abc#x`, the provider request contains `https://site.test/doc` and none of `pw`, `token` or `#x`.
- AE4. Covers R9. Given an active collection, closing and reopening the dialog leaves it active, and reloading the page ends it.

### Success Criteria

- Removing any one message handler from `background.js` fails at least one E2E test.
- A reviewer can complete F1 and F2 using only the keyboard.

### Scope Boundaries

- Issue #63: release qualification, signing, TestFlight and App Store Connect belong to the owner.
- `Shared (Extension)/Views/*.swift` views, unless a compile error forces a touch.
- The hosted privacy page. Draft the text in the repository and report that the hosted copy needs publishing.
- Streaming answers, other AI providers, sync between devices.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **One address classifier in `nova-shared.js`, mirrored by `SearchService.detectURL`.** It parses with `new URL("https://" + input)` and accepts a host when it is `localhost`, IPv4, or has a final label on an allowlist of common TLDs. A list is needed because `.js`, `.md` and `.py` look like hosts; keep `.io`, `.dev`, `.app`, `.ai` and country codes, and leave `.md`, `.py`, `.rs` and `.sh` needing a path or scheme. Both languages read the same table of cases from one fixture file, so they cannot drift.
- KTD2. **Load real scripts behind a thin `browser` shim.** The shim keeps storage, tab and event plumbing and routes `runtime.sendMessage` to listeners that `background.js` registered, and `tabs.sendMessage` to `content.js` in a second page. It answers no action itself. Perplexity stays mocked with Playwright `route`. Safari itself is not driven in CI, so record that limit in `docs/development.md`.
- KTD3. **Build provider prompts in one exported function in `nova-shared.js`.** It takes the question, title, URL and optional page text, applies R5, and is the only place page data enters a prompt.
- KTD4. **Collection state is in memory for the page's life.** Active collection lives on `NovaApp`, separate from which dialog is open, so closing the dialog no longer clears it. No storage migration.
- KTD5. **Undo restores the removed record.** Remove at once, keep the removed record and its index in memory, and write it back on Undo. A closed page makes the deletion final.
- KTD6. **Use native `<button>`, `<dialog>` and `aria-live`.** Replace `prompt()` and `alert()` in the new tab with dialogs from the same component, because `prompt()` cannot be styled or tested for focus.

### Assumptions

- `<dialog>` is available in every Safari version the extension supports (Safari 15.4 and later). Check the deployment target before relying on it.
- The privacy policy's DuckDuckGo section describes the native app's Web mode, while the extension's Web mode opens Google. Confirm in `SearchService.performWebSearch` before writing R8.

### Risks & Dependencies

| Risk | Mitigation |
| --- | --- |
| Real `background.js` is an ES module and may not load in a plain page | Import it from a same-origin test page served by `startResourcesServer`, which already serves the Resources folder |
| TLD allowlist misses a real site | Typing `http(s)://` always navigates, and the fixture table is one line to extend |
| `macos-15` runners queue for a long time | Run Node and Playwright suites locally first; push once per finished unit group |
| Popup is fixed at 350 x 500 and dialogs may clip | Add a visual check at that exact size |

### Sources

- `docs/ROADMAP.md`, `docs/development.md`, `AGENTS.md` for worktree, test and evidence rules.
- `Tests/nova-shared.test.mjs` "detects URLs, domains..." asserts some of today's routing and will need changing with U3.

---

## Implementation Units

### PR1: Prove the real extension

Waits on: nothing.

### U1. Run shipped scripts in the E2E suite

- **Goal:** Tests fail when the popup, background and content scripts disagree.
- **Requirements:** R16
- **Dependencies:** none
- **Files:** `Tests/e2e/extension.e2e.mjs`, new `Tests/e2e/browser-shim.mjs`, `docs/development.md`
- **Approach:** Per KTD2. Delete the action branches in `installBrowserShim`. Keep the existing journeys and their assertions, changing only setup.
- **Patterns to follow:** `createExtensionContext` for provider mocking.
- **Test scenarios:**
  - Popup summarize: page text comes from `content.js` running in a fixture article page, reaches the mocked provider, and the answer renders.
  - Save, reopen, delete a summary through `handleSaveSummary` and `handleDeleteSummary`, across a reload.
  - No API key: the popup shows the missing-key message from `background.js`.
  - Provider 401, 429 and timeout: each shows its specific error.
  - Mutation check, by hand: disable the `saveSummary` handler and confirm a failure, then restore it.
- **Verification:** All previous journeys still pass, and the shim contains no `msg.action ===` branch.

### U2. Gate TestFlight on tests

- **Goal:** A tag cannot upload an untested commit.
- **Requirements:** R16
- **Dependencies:** none
- **Files:** `.github/workflows/testflight.yml`, all workflow `uses:` lines
- **Approach:** Add a required job that runs the Node, extension E2E and `Nova (macOS)` suites on the tagged commit and checks that it is on `origin/main`; make the upload job need it. Pin actions to full commit SHAs. Do not run the workflow.
- **Test scenarios:** Test expectation: none beyond `actionlint` and reading the resolved job graph, because running it uploads a build.
- **Verification:** The upload job lists the test job under `needs`.

### PR2: Search goes where you expect

Waits on: PR1 to merge first.

### U3. Shared address classifier

- **Goal:** Smart, AI and Web modes route as AE1 and AE2 describe.
- **Requirements:** R1, R2, R3, R4
- **Dependencies:** U1
- **Files:** `Shared (Extension)/Resources/nova-shared.js`, `Shared (App)/SearchService.swift`, new `Tests/fixtures/address-cases.json`, `Tests/nova-shared.test.mjs`, `NovaTests/SearchServiceTests.swift`
- **Approach:** Per KTD1. In Swift, pass the mode into the check so it runs only for Smart, except for explicit schemes. Add `\b` to the question and keyword patterns.
- **Test scenarios:**
  - Every row of the fixture table, in both languages.
  - `dominos`, `island hotels` and `howitzer` do not route to AI by prefix; `how do magnets work` does.
  - Commands such as `open github.com` still behave as before.
  - E2E: type `example.com` in the new tab and assert the navigation target; type `Node.js` in AI mode and assert a provider request.
- **Verification:** The JS and Swift suites read the same fixture file.

### U4. Default mode applies at once

- **Goal:** Changing Default Search Mode changes the running app.
- **Requirements:** R3
- **Dependencies:** none
- **Files:** `Shared (App)/NovaViewModel.swift`, `Shared (App)/ContentView.swift`, `NovaUITests/NovaUITests.swift`
- **Approach:** Update `searchMode` when the stored default changes, unless the person has picked a mode since launch.
- **Test scenarios:** Change the default in Settings, close it, and the mode control shows it without a relaunch; a manually chosen mode is not overridden.
- **Verification:** The existing relaunch journey still passes.

### PR3: You can see what is shared

Waits on: PR1 to merge first.

### U5. Clean URLs and a visible page-context control

- **Goal:** F1 works as written.
- **Requirements:** R5, R6
- **Dependencies:** U1
- **Files:** `Shared (Extension)/Resources/nova-shared.js`, `popup.html`, `popup.js`, `popup.css`, `Tests/popup.test.mjs`, `Tests/e2e/extension.e2e.mjs`
- **Approach:** Per KTD3. `PAGE_RELATED_QUERY_PATTERN` sets the control's initial state only. Summarizing always uses the page, so its button text says so.
- **Test scenarios:**
  - AE3 against the captured provider request body.
  - Control off: the request holds the question and no page text or title.
  - An unrelated question starts with the control off; the person can turn it on.
  - A page that blocks content scripts shows a clear message instead of silently dropping context.
- **Verification:** No code outside the KTD3 function reads `tabs[0].url` into a prompt.

### U6. Local site icons and a true privacy policy

- **Goal:** Browsing the new tab makes no third-party icon requests, and the policy matches.
- **Requirements:** R7, R8
- **Dependencies:** U5
- **Files:** `Shared (Extension)/Resources/newtab.js`, `newtab.css`, `newtab.html`, `PRIVACY_POLICY.md`, `Shared (App)/AppConfig.swift`, `Shared (App)/MinimalSettingsView.swift`
- **Approach:** Reuse `.site-preview-fallback` for favorites and source cards. Point both in-app links at `https://biermancollective.com/privacy-policy`, the canonical address the policy names; the code uses `/privacy`.
- **Test scenarios:** E2E fails on any request to a host other than the test server and the mocked provider; favorites with and without an emoji, and a source card, each show an icon.
- **Verification:** `google.com/s2` appears nowhere in `Resources/`.

### U7. Bounded page extraction

- **Goal:** Long pages do not stall the tab.
- **Requirements:** R6
- **Dependencies:** U1
- **Files:** `Shared (Extension)/Resources/content.js`, `Tests/content.test.mjs`
- **Approach:** Stop walking once 8,000 cleaned characters are collected, cache computed-style results for the walk, and drop nested articles in one pass.
- **Test scenarios:** Output is identical to today's on the existing fixtures; a generated 50,000-node page extracts within a generous bound and visits far fewer nodes than it holds; hidden and nested content is still excluded.
- **Verification:** Record before and after timings for the large page in the PR.

### PR4: Collections, undo and accessibility

Waits on: PR3 to merge first, because both edit `newtab.js`, `popup.js` and their styles.

### U8. Collections people can use

- **Goal:** F2 works as written.
- **Requirements:** R9, R10, R12, R13
- **Dependencies:** U1
- **Files:** `Shared (Extension)/Resources/newtab.js`, `newtab.css`, `Tests/newtab.test.mjs`, `Tests/e2e/extension.e2e.mjs`
- **Approach:** Per KTD4 and KTD6. Cards and "New Collection" become buttons. Saved queries become buttons that rerun the query in the current mode.
- **Test scenarios:** AE4; create, activate, search twice, reopen and see both queries with an updated count; rerun one; stop and confirm the next search is not saved; do the whole flow with Tab, Enter and Escape only.
- **Verification:** `openCollection` and `closeCollectionModal` no longer change the active collection.

### U9. Undo and confirm

- **Goal:** One wrong click never loses saved work.
- **Requirements:** R11
- **Dependencies:** U8
- **Files:** `newtab.js`, `popup.js`, `popup.html`, `background.js`, their tests
- **Approach:** Per KTD5. One small announced toast component for both pages.
- **Test scenarios:** Delete then Undo restores the same record and position for a favorite, a summary and a collection; letting the toast expire keeps the deletion after reload; clearing history cancelled keeps every entry; two quick deletes undo only the latest and leave the first deleted.
- **Verification:** No direct destructive click handler remains.

### U10. Accessible, legible popup and new tab

- **Goal:** R12-R14 hold on every screen.
- **Requirements:** R12, R13, R14
- **Dependencies:** U8, U9
- **Files:** `popup.html`, `popup.css`, `popup.js`, `newtab.css`, `newtab.js`, `Tests/e2e/package.json`
- **Approach:** Shared color variables with a dark set. Name icon-only buttons, including `#toggleApiKey`. Add `axe-core` to the E2E package.
- **Test scenarios:** No serious or critical axe issue in light and dark for popup, settings dialog, new tab, collection dialog and error state; focus returns to the opener; loading and error text sits in a live region.
- **Verification:** Screenshots of each screen in both appearances are attached to the PR.

### U11. Honest macOS status

- **Goal:** The app says what Safari says.
- **Requirements:** R15
- **Dependencies:** none
- **Files:** `Shared (App)/MinimalHostView.swift`, `Shared (App)/MinimalSettingsView.swift`, `Shared (App)/ViewController.swift`, `NovaTests/`
- **Approach:** Move the `SFSafariExtensionManager.getStateOfSafariExtension` query into a small observable type with an injectable source, refreshed when the app becomes active. Read the version from the bundle: it is hard-coded as 1.0.0 while the project is 1.0.2. Remove the "Check for updates" and "Launch at login" toggles, because nothing reads the first and the second is permanently disabled.
- **Test scenarios:** Enabled, disabled and error answers each produce the right label and icon; becoming active again refreshes it; the version equals the bundle's.
- **Verification:** The strings "Safari Extension Ready" and "Enabled" are never shown unconditionally.

---

## Verification Contract

| Check | Command | Where |
| --- | --- | --- |
| Portable JS | `node --test --test-concurrency=2 Tests/*.test.mjs` | Linux or macOS |
| Extension E2E | `npm ci --prefix Tests/e2e && node --test Tests/e2e/extension.e2e.mjs` | Linux or macOS |
| Native host and extension | `xcodebuild test -project Nova.xcodeproj -scheme 'Nova (macOS)' -destination platform=macOS CODE_SIGNING_ALLOWED=NO` | macOS or CI |
| iPhone journeys | `scripts/e2e` | macOS or CI |
| Whitespace | `git diff --check origin/main...HEAD` | anywhere |

The repository is public, so its GitHub-hosted macOS jobs are the native proof when no Mac is used.
A skipped job is not evidence. Record the tested SHA in each PR.

### Polish checklist

- Popup at 350 x 500 and new tab at 390, 1024 and 1440 wide, light and dark, with no clipping or horizontal scroll.
- Empty, loading, error, no-key and offline states each have deliberate copy.
- Long titles, long URLs, emoji and right-to-left text do not break cards.
- Reduced-motion setting is respected.
- No browser `alert` or `prompt` is left in a normal flow.

## Definition of Done

- R1-R16 are met, and each acceptance example has a named automated test.
- Every PR has a completed `ce-code-review` with no unresolved P0-P2 finding, and all required checks pass on the merged commit.
- `docs/ROADMAP.md` lists what shipped and drops closed issues #58-#61 from its launch gates.
- Abandoned attempts, debug output and unused styles are gone from the diff.
- Remaining owner steps, issue #63 and publishing the hosted privacy page, are listed in the final report.
