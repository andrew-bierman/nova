# Nova WidgetKit, App Intents, Spotlight & Share Extension Engineering Spec

This specification defines the cross-platform Apple ecosystem extensions for **NovaWave Search** (`andrewbierman.nova`, macOS 14+/26 & iOS/iPadOS 17+/26), grounded directly in Nova's existing services: `StorageService.swift`, `PageSummary.swift`, `NovaViewModel.swift`, `NovaModels.swift`, `SearchService.swift`, `APIService.swift`, `KeychainHelper.swift`, `SafariWebExtensionHandler.swift`, and `Shared (Extension)/Resources/background.js`.

---

## 1. Prerequisite: Unified Shared Storage & Credential Bridge

Before adding WidgetKit, App Intents, Spotlight, or Share Extension targets, Nova must unify two currently disconnected persistence layers:

1. **Current state in `origin/main`:**
   - Host app (`Shared (App)/NovaViewModel.swift:33,149-190`) persists `nova_favorites`, `nova_collections`, `nova_search_history`, and `nova_default_mode` in the host app's `UserDefaults.standard`.
   - Native extension (`Shared (Extension)/Services/StorageService.swift:16,71-86`) persists `savedSummaries` (`[PageSummary]`, max 50) and `searchHistory` in the extension's `UserDefaults.standard`.
   - Safari Web Extension JS (`Shared (Extension)/Resources/background.js:127-206`) persists `savedSummaries` (max 100) in `browser.storage.local` and never mirrors them to native `StorageService` via `SafariWebExtensionHandler.swift`.
   - `KeychainHelper.swift:20-22` already supports `KeychainAccessGroup` from `Info.plist`, but no Keychain Access Group or App Group is configured in `*.entitlements`.

2. **Target shared architecture (`NovaCore` local Swift package or shared framework):**
   - **App Group ID:** `group.andrewbierman.nova` added to `com.apple.security.application-groups` across `Nova (macOS)`, `Nova (iOS)`, `Nova Extension (macOS)`, `Nova Extension (iOS)`, `NovaWidgetsExtension`, and `NovaShareExtension`.
   - **Keychain Access Group:** `666HGMV2LU.andrewbierman.nova.shared` added to `keychain-access-groups` and set as `KeychainAccessGroup` in each target's `Info.plist` so `KeychainHelper.defaultAccessGroup` (`KeychainHelper.swift:20-22`) works with zero API breaks.
   - **Shared `StorageService` container:**
     - Migrate `StorageService.shared` (`StorageService.swift:15-18`) to `UserDefaults(suiteName: "group.andrewbierman.nova") ?? .standard` (one-time migration copying existing `savedSummaries` and `searchHistory` on first launch) or an atomic JSON file at `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.andrewbierman.nova")/summaries.json` (preferred once summary count grows, avoiding `UserDefaults` size limits while keeping `StorageService` public methods identical).
     - **JS ↔ Native sync bridge:** Extend `SafariWebExtensionHandler.handleMessage(_:)` (`Shared (Extension)/SafariWebExtensionHandler.swift:41-81`) with additive actions `syncSavedSummary`, `deleteSavedSummary`, and `listSavedSummaries`. When `background.js` runs `handleSaveSummary` / `handleDeleteSummary` / `handleRestoreSummary`, fire-and-forget `browser.runtime.sendNativeMessage("andrewbierman.nova", ...)` so Safari extension summaries immediately land in `StorageService`, trigger `WidgetCenter.shared.reloadTimelines(ofKind:)`, and update CoreSpotlight.
   - **Privacy Manifest update:** Add `1C8F.1` alongside `CA92.1` under `NSPrivacyAccessedAPICategoryUserDefaults` in all targets sharing the App Group (see [`docs/privacy-manifest-audit.md`](privacy-manifest-audit.md)).

---

## 2. WidgetKit Extensions (`NovaWidgetsExtension`)

- **Bundle IDs:** `andrewbierman.nova.Widgets` (macOS & iOS/iPadOS)
- **Shared dependencies:** `PageSummary`, `StorageService`, `SearchMode`, `AppIntents`

### 2.1 Saved Summaries Glance Widget (`NovaSavedSummariesWidget`)

Displays recent saved summaries from `StorageService.shared.getSummaries()` (most recent first, sorted by `createdAt` descending).

| Family | Layout & Content | Deep Link / Interaction |
| --- | --- | --- |
| `systemSmall` (iOS, iPadOS, macOS Desktop / Notification Center) | Latest 1 saved summary: domain badge, `title` (2 lines), 2-line excerpt of `summary`, relative timestamp (`createdAt`). Empty state: prompt to save a summary from Safari. | `widgetURL(URL(string: "nova://summary/\(item.id.uuidString)"))` |
| `systemMedium` | Header ("Saved Summaries" + count pill) + top 2 summaries (`title`, `host`, 1-line snippet) + quick "Ask Nova" interactive button (`AskNovaIntent` or `nova://search?mode=ai`). | Per-row `Link(destination: nova://summary/<uuid>)` |
| `systemLarge` | Header + top 5 summaries with title, host, date, and 2-line excerpt + footer quick search pill. | Per-row `Link(destination:)` + `Button(intent: OpenSavedSummaryIntent(summary:))` |

**Timeline & refresh policy:**
- **No background network polling** — widgets read strictly from the local App Group store (zero battery/network drain, preserves Data Not Collected privacy posture).
- `TimelineProvider.getTimeline`: returns a single entry with `.never` policy (or midnight rollover for relative dates).
- **Event-driven invalidation:** `StorageService.saveSummary(_:)` and `StorageService.deleteSummary(id:)` call:
  ```swift
  #if canImport(WidgetKit)
  WidgetCenter.shared.reloadTimelines(ofKind: "NovaSavedSummariesWidget")
  #endif
  ```
- **Liquid Glass & Accented Rendering (iOS 26 / macOS 26):**
  - Use `.containerBackground(.fill.tertiary, for: .widget)` so the system renders clear/tinted Liquid Glass on Lock Screen, StandBy, and macOS Desktop.
  - Mark summary titles with `.widgetAccentable()` only on primary icons/badges; keep summary excerpt body text neutral `.primary`/`.secondary` for legibility under tinted/clear home screens.
  - Respect `@Environment(\.widgetRenderingMode)` (`.fullColor`, `.accented`, `.vibrant`) and `@Environment(\.showsWidgetContainerBackground)`.

### 2.2 Quick AI Search Lock Screen & Control Center Widgets

1. **Lock Screen Widget (`NovaQuickSearchWidget`):**
   - Supported families: `.accessoryCircular`, `.accessoryRectangular`, `.accessoryInline`.
   - `.accessoryCircular`: `sparkle` SF Symbol inside `AccessoryWidgetBackground()`, tapping opens `nova://search?mode=ai&focus=1`.
   - `.accessoryRectangular`: `"Ask Nova"` title + `"Smart · AI · Web"` subtitle (or last search query truncated to 1 line from `StorageService.getSearchHistory().first`).
   - `.accessoryInline`: `Label("Ask Nova", systemImage: "sparkle")`.
2. **Control Center Widget (`NovaAskControl`, iOS 18+ / macOS 26+):**
   ```swift
   @available(iOS 18.0, macOS 26.0, *)
   struct NovaAskControl: ControlWidget {
       static let kind = "andrewbierman.nova.control.ask"
       var body: some ControlWidgetConfiguration {
           StaticControlConfiguration(kind: Self.kind) {
               ControlWidgetButton(action: LaunchNovaSearchIntent(mode: .ai)) {
                   Label("Ask Nova", systemImage: "sparkle.magnifyingglass")
               }
           }
           .displayName("Ask Nova")
           .description("Jump straight into an AI search in Nova.")
       }
   }
   ```
   - `LaunchNovaSearchIntent` sets `static var openAppWhenRun: Bool = true` and routes `NovaViewModel` to `pickMode(.ai)` with `@FocusState` immediately focused on `#nova-search`.

---

## 3. App Intents & Apple Shortcuts (`AppIntents`)

All intents execute **in-process** in the host app (`NovaCore`) with zero third-party cloud relay, using the user's existing `AIProviderConfig.loadActive()` + `KeychainHelper` credentials.

### 3.1 App Enums & Entities

- **`SearchModeAppEnum`:** Maps `SearchMode` (`Shared (App)/NovaModels.swift:10-33`) — `.smart`, `.ai`, `.web` with `TypeDisplayRepresentation("Search Mode")`.
- **`PageSummaryEntity` (`AppEntity`, `IndexedEntity` on iOS 18+/macOS 15+):**
  - `id: UUID` (stable `PageSummary.id`, matching `PageSummary.swift:4`)
  - `@Property(title: "Title") var title: String`
  - `@Property(title: "URL") var url: String`
  - `@Property(title: "Summary") var summary: String`
  - `@Property(title: "Created") var createdAt: Date`
  - **`PageSummaryEntityQuery` (`EntityStringQuery`):** Queries `StorageService.shared.getSummaries()` by `identifiers: [UUID]`, substring match across `title`/`url`/`summary`, and `suggestedEntities()` returning the 10 most recent summaries.

### 3.2 Intents Specification

| Intent | Title & Summary | Parameters | Execution Path | Return Value |
| --- | --- | --- | --- | --- |
| `SummarizeURLIntent` | **"Summarize URL with Nova"** | `url: URL`, `saveToLibrary: Bool = true`, `overrideText: String? = nil` | Validates `http`/`https` via `SearchService.isSafeHTTPURLString`, strips userinfo/query/fragment before sending URL metadata (matching `nova-shared.js:272-276`), fetches HTML and extracts visible text (capped at 3,000 chars) if `overrideText == nil`, calls `APIService.shared.summarize(text, title: title, url: cleanURL)`, optionally persists via `StorageService.shared.saveSummary(_:)`, reloads widgets & Spotlight. | `IntentResult & ReturnsValue<PageSummaryEntity> & ProvidesDialog & ShowsSnippetView` (renders compact summary card with title, host, and bulleted summary) |
| `AskNovaIntent` | **"Ask Nova"** | `query: String`, `mode: SearchModeAppEnum = .smart` | Calls `SearchService.shared.search(query: query, mode: mode.modelValue)`. Handles `.noAPIKey` by returning a clear actionable `IntentDialog("Configure an AI provider key in Nova Settings, or switch Mode to Web.")`. | `IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView` (answer + source links) |
| `OpenSavedSummaryIntent` | **"Open Saved Summary"** | `summary: PageSummaryEntity` | Sets `openAppWhenRun = true`; navigates host app to the selected summary or opens its source URL. | `IntentResult` |
| `LaunchNovaSearchIntent` | **"New Nova Search"** | `mode: SearchModeAppEnum = .ai` | Sets `openAppWhenRun = true`; focuses search bar in selected mode. | `IntentResult` |

### 3.3 `NovaShortcutsProvider` (`AppShortcutsProvider`)

```swift
struct NovaShortcutsProvider: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: SummarizeURLIntent(),
            phrases: [
                "Summarize a webpage with \(.applicationName)",
                "Summarize URL in \(.applicationName)"
            ],
            shortTitle: "Summarize URL",
            systemImageName: "doc.text.magnifyingglass"
        )
        AppShortcut(
            intent: AskNovaIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Search with \(.applicationName)"
            ],
            shortTitle: "Ask Nova",
            systemImageName: "sparkle.magnifyingglass"
        )
    }
}
```

### 3.4 URL Scheme & Deep-Link Router (`nova://`)

Register custom URL scheme `nova` in `macOS (App)/Info.plist` and `iOS (App)/Info.plist`, handled via `.onOpenURL` in `NovaApp.swift`:
- `nova://search?q=<percent-encoded>&mode=<smart|ai|web>&focus=1` — populates `viewModel.searchQuery`, calls `viewModel.pickMode(...)`, optionally runs `performSearch()` only if `run=1` is NOT auto-triggered from untrusted external links (security guardrail: external URLs populate & focus the field rather than spending API tokens silently without user confirmation!).
- `nova://summary/<UUID>` — opens the saved summary detail sheet for `StorageService.shared.getSummaries().first { $0.id == uuid }`.

---

## 4. CoreSpotlight Indexing (`CSSearchableIndex`)

Index every `PageSummary` stored in `StorageService.swift` into local on-device Spotlight so users can find saved research directly from macOS Spotlight (`⌘Space`) and iOS Spotlight pull-down.

### 4.1 Item Schema

- **Domain identifier:** `"andrewbierman.nova.summaries"`
- **Unique identifier:** `"nova.summary.\(summary.id.uuidString)"`
- **Attribute set (`CSSearchableItemAttributeSet(contentType: .text)`):**
  - `title`: `summary.title.isEmpty ? (URL(string: summary.url)?.host ?? "Saved Summary") : summary.title`
  - `contentDescription`: `summary.summary` (truncated to 1,500 chars for fast Spotlight indexing)
  - `url` / `contentURL`: `URL(string: summary.url)` (only if `http`/`https`)
  - `contentCreationDate`: `summary.createdAt`
  - `keywords`: `[URL(string: summary.url)?.host, "Nova", "Summary"].compactMap { $0 }`
  - `relatedUniqueIdentifier`: `summary.id.uuidString` (links with `PageSummaryEntity` when `IndexedEntity` is enabled on iOS 18+/macOS 15+ so Spotlight does not show duplicate rows)

### 4.2 Index Lifecycle Hooks (`SummarySpotlightIndexer`)

| Event | Trigger Location | Action |
| --- | --- | --- |
| Save / update summary | `StorageService.saveSummary(_:)` (`StorageService.swift:50-61`) | `CSSearchableIndex.default().indexSearchableItems([item])` |
| Delete single summary | `StorageService.deleteSummary(id:)` (`StorageService.swift:63-67`) | `CSSearchableIndex.default().deleteSearchableItems(withIdentifiers: ["nova.summary.\(id.uuidString)"])` |
| Eviction past `maxSummaries` | `StorageService.saveSummary(_:)` (`:57-59`) | Compute evicted IDs before slicing `suffix(maxSummaries)` and remove them from Spotlight |
| Full reconciliation / delegate | App launch & `CSSearchableIndexDelegate.searchableIndex(_:reindexAllSearchableItemsWithAcknowledgementHandler:)` | Re-index all items from `StorageService.shared.getSummaries()` |
| Spotlight tap | `.onContinueUserActivity(CSSearchableItemActionType)` in `NovaApp.swift` | Extract `CSSearchableItemActivityIdentifier`, parse UUID after `"nova.summary."`, present summary detail view |

**Privacy guarantee:** CoreSpotlight indexing is strictly local on-device (`CSSearchableIndex.default()`) and never syncs to developer servers. Respect user deletion immediately: clearing or deleting a summary removes its Spotlight entry in the same write path.

---

## 5. iOS & macOS Share Extension (`NovaShareExtension`)

Allows summarizing any webpage or selected text directly from Safari, Mail, News, Reeder, or any app's Share Sheet — critical on iOS/iPadOS where users frequently read articles inside in-app `SFSafariViewController` or feed readers that cannot run Safari Web Extensions.

### 5.1 Bundle & Activation Rules

- **Bundle ID:** `andrewbierman.nova.ShareExtension`
- **Entitlements:** App Sandbox, Outgoing Network Client (`com.apple.security.network.client`), App Group (`group.andrewbierman.nova`), Keychain Access Group (`666HGMV2LU.andrewbierman.nova.shared`).
- **`Info.plist` → `NSExtensionAttributes`:**
  ```xml
  <key>NSExtensionActivationRule</key>
  <dict>
      <key>NSExtensionActivationSupportsWebPageWithMaxCount</key>
      <integer>1</integer>
      <key>NSExtensionActivationSupportsWebURLWithMaxCount</key>
      <integer>1</integer>
      <key>NSExtensionActivationSupportsText</key>
      <true/>
  </dict>
  <key>NSExtensionJavaScriptPreprocessingFile</key>
  <string>SharePreprocessor</string>
  ```

### 5.2 Content Extraction & Privacy Preprocessing (`SharePreprocessor.js`)

When invoked from Safari / `SFSafariViewController`, `SharePreprocessor.js` runs Apple's `ExtensionPreprocessingJS` hook using the **same extraction rules** as `Shared (Extension)/Resources/content.js`:
- Prefers `<article>`, `<main>`, `[role="main"]`, `.content`; skips `script`, `style`, `nav`, `header`, `footer`, `aside`, `[aria-hidden="true"]`, `.cookie-banner`.
- Caps extracted text at `3,000` characters (matching `buildPrompt` in `nova-shared.js:295`).
- Strips credentials, `?query`, and `#fragment` from `window.location.href` before passing `{ title, url, text }` into `completionFunction`.
- When invoked from non-browser apps with a bare `public.url` (no DOM access) or `public.plain-text`, the Swift view controller accepts the URL or text directly, displays the exact sharing disclosure banner (`"Sends this page's title, address and text to <Provider>."`), and waits for explicit tap on **Summarize** before making any network request.

### 5.3 Share Sheet UI, Persistence & Memory Budget

- **UI (`ShareSummaryView`):** Compact SwiftUI sheet (inheriting native Liquid Glass sheet chrome on iOS 26 / iPadOS 26) showing:
  1. Page title & host card + sharing disclosure line (dynamically naming active `AIProvider.displayName`).
  2. Optional follow-up question input (`TextField`) + primary **Summarize** / **Ask** button (`.buttonStyle(.glassProminent)` on iOS 26+).
  3. Streaming/completed Markdown summary + **Save**, **Copy**, and **Done** actions.
- **Persistence & fan-out:** Tapping **Save** calls `StorageService.shared.saveSummary(pageSummary)` (writing to `group.andrewbierman.nova`), triggers `WidgetCenter.shared.reloadTimelines(ofKind: "NovaSavedSummariesWidget")`, and indexes the item in `CSSearchableIndex`.
- **iOS Memory Budget (< 120 MB hard cap):**
  - Link only `NovaCore` models/services (`PageSummary`, `StorageService`, `APIService`, `KeychainHelper`) — never load `WKWebView` or full host app UI inside the Share Extension.
  - Use an ephemeral `URLSession` (`timeoutInterval = 30s`, matching `APIService.requestTimeoutInterval`) and cancel any in-flight `Task` immediately on `extensionContext?.cancelRequest(...)`.

---

## 6. Implementation Phasing & Test Plan

| Phase | Deliverable | Unit / Integration Verification |
| --- | --- | --- |
| **Phase 1** | Shared App Group (`group.andrewbierman.nova`) + Keychain Access Group + `SafariWebExtensionHandler` summary sync + `PrivacyInfo.xcprivacy` (`CA92.1` + `1C8F.1`) | Unit tests for migration from `.standard` → suite `UserDefaults`, `KeychainHelper` accessGroup round-trip, `SafariWebExtensionHandlerTests` for `syncSavedSummary` |
| **Phase 2** | CoreSpotlight `SummarySpotlightIndexer` + `nova://` URL router | Unit tests verifying `CSSearchableItemAttributeSet` mapping, eviction cleanup, and safe URL parsing (rejecting auto-execution of untrusted `nova://search` links) |
| **Phase 3** | App Intents (`SummarizeURLIntent`, `AskNovaIntent`, `PageSummaryEntity`) | Unit tests with injected `APIService` / `SearchService` closures verifying missing-key dialog, URL query-strip hygiene, and `StorageService` write-through |
| **Phase 4** | `NovaWidgetsExtension` (Saved Summaries + Quick Search Lock Screen + Control Center) | Timeline provider unit tests (empty, 1 item, >50 items) + Xcode Canvas snapshots in `.fullColor` / `.accented` / `.vibrant` & `Reduce Transparency` |
| **Phase 5** | `NovaShareExtension` + `SharePreprocessor.js` | Portable JS tests reusing `content.js` exclusion fixtures + memory profiling on iOS Simulator |
