# Nova Privacy Manifest (`PrivacyInfo.xcprivacy`) & Required-Reason API Audit

- **Audited targets:** `Nova (macOS)` (`andrewbierman.nova`), `Nova Extension (macOS)` (`andrewbierman.nova.Extension`), `Nova (iOS)` (`andrewbierman.nova`), `Nova Extension (iOS)` (`andrewbierman.nova.Extension`)
- **Audited baseline:** `origin/main` (`Shared (App)/`, `Shared (Extension)/`, `macOS (App)/`, `macOS (Extension)/`, `iOS (App)/`, `iOS (Extension)/`, `PRIVACY_POLICY.md`)
- **Ready-to-wire manifest template:** [`docs/PrivacyInfo.xcprivacy.template`](PrivacyInfo.xcprivacy.template)

---

## 1. Executive Summary

- **Current status:** No `PrivacyInfo.xcprivacy` file is currently checked into `Nova.xcodeproj`. Shipping to App Store Connect / TestFlight without a manifest triggers `ITMS-91053: Missing API declaration` because both host and extension targets read and write `UserDefaults` / `@AppStorage`.
- **Required-Reason API category required today:** **1 category** — `NSPrivacyAccessedAPICategoryUserDefaults` with reason **`CA92.1`** (accessing user defaults written only by the same app or extension).
- **Categories NOT used (verified zero call sites):** `NSPrivacyAccessedAPICategoryFileTimestamp`, `NSPrivacyAccessedAPICategorySystemBootTime`, `NSPrivacyAccessedAPICategoryDiskSpace`, `NSPrivacyAccessedAPICategoryActiveKeyboards`.
- **App Privacy Nutrition Label:** `NSPrivacyTracking = false`, `NSPrivacyTrackingDomains = []`, `NSPrivacyCollectedDataTypes = []` (**Data Not Collected**), matching [`PRIVACY_POLICY.md`](../PRIVACY_POLICY.md) and `https://biermancollective.com/privacy-policy`.
- **App Group gap (`1C8F.1`):** Neither `macOS (App)/NovaExtension.entitlements` nor `macOS (Extension)/NovaExtension.entitlements` currently declares `com.apple.security.application-groups`, and both `NovaViewModel` and `StorageService` use `UserDefaults.standard`. Do **not** declare `1C8F.1` until an App Group (`group.andrewbierman.nova`) is added for WidgetKit / Share Extension / host↔extension state sharing (see [`docs/widget-spotlight-spec.md`](widget-spotlight-spec.md)).

---

## 2. Required-Reason API Inventory (`file:line` Citations)

### 2.1 `NSPrivacyAccessedAPICategoryUserDefaults` — **REQUIRED (`CA92.1`)**

Every Swift `UserDefaults` and `@AppStorage` access in the repository reads or writes preferences belonging solely to the same bundle container:

| File & Line(s) | Symbol / API | Keys Accessed | Target(s) | Reason Code |
| --- | --- | --- | --- | --- |
| `Shared (App)/ContentView.swift:489` | `@AppStorage("nova_default_mode")` | `nova_default_mode` | Host apps | `CA92.1` |
| `Shared (App)/ContentView.swift:568,595-596` | `UserDefaults.standard.set` / `.string(forKey:)` | `nova_ai_provider`, `nova_ai_base_url_<provider>`, `nova_ai_model_<provider>` | Host apps | `CA92.1` |
| `Shared (App)/MinimalHostView.swift:16` | `@AppStorage("nova_developer_mode")` | `nova_developer_mode` | Host apps | `CA92.1` |
| `macOS (App)/NovaApp.swift:13` | `@AppStorage("nova_developer_mode")` | `nova_developer_mode` | `Nova (macOS)` | `CA92.1` |
| `Shared (App)/NovaViewModel.swift:27,33,39` | `defaults: UserDefaults = .standard`, `.string(forKey:)` | `nova_default_mode` | Host apps | `CA92.1` |
| `Shared (App)/NovaViewModel.swift:149,156,161,168,173,183,190` | `defaults.data` / `.set` / `.removeObject` | `nova_favorites`, `nova_collections`, `nova_search_history` | Host apps | `CA92.1` |
| `Shared (App)/SearchService.swift:104,108,111-112,117,120,122,126,143` | `UserDefaults.standard` (`AIProviderConfig.loadActive` / `saveActive`, `SearchService.init`) | `nova_ai_provider`, `nova_ai_base_url_<provider>`, `nova_ai_model_<provider>` | Host apps | `CA92.1` |
| `iOS (App)/NovaApp.swift:19` | `UserDefaults.standard.removePersistentDomain(forName:)` | Bundle domain (`#if DEBUG && targetEnvironment(simulator)` only) | `Nova (iOS)` Debug | `CA92.1` (excluded in Release) |
| `Shared (Extension)/Services/APIService.swift:121,124-125,137-144,418-420,433-436` | `UserDefaults.standard` + `migrateLegacyKey` / `storeKey` | `nova_ai_provider`, `nova_ai_base_url_<provider>`, `nova_ai_model_<provider>`, legacy `perplexityAPIKey` removal | Extension targets | `CA92.1` |
| `Shared (Extension)/Services/StorageService.swift:13,16,20,39,43,47,71,78,86` | `defaults: UserDefaults = .standard` | `searchHistory`, `savedSummaries` | Extension targets | `CA92.1` |
| `Shared (Extension)/Views/SettingsView.swift:16,46-47` | `@AppStorage("appTheme")`, `UserDefaults.standard.string(forKey:)` | `appTheme`, `nova_ai_base_url_<provider>`, `nova_ai_model_<provider>` | Extension targets | `CA92.1` |

### 2.2 Other Required-Reason Categories — **NOT USED**

| Apple Required-Reason Category | Audit Result | Verification Details |
| --- | --- | --- |
| `NSPrivacyAccessedAPICategoryFileTimestamp` | **Not used** | Zero calls to `FileManager.attributesOfItem`, `URL.resourceValues(forKeys:)` timestamp keys, `stat`/`lstat`/`fstat`, or `getattrlist` across `Shared (App)/`, `Shared (Extension)/`, `iOS (*)`, `macOS (*)`. The only file write is user-initiated `NSSavePanel` export (`exportText.write(to: url, atomically: true, encoding: .utf8)`) in `Shared (Extension)/Views/SettingsView.swift:273-280`. |
| `NSPrivacyAccessedAPICategorySystemBootTime` | **Not used** | Zero calls to `ProcessInfo.systemUptime`, `mach_absolute_time`, or `sysctl` `KERN_BOOTTIME`. `ProcessInfo.processInfo.environment` appears only in `#if DEBUG && targetEnvironment(simulator)` guards (`Shared (App)/SearchService.swift:572`, `iOS (App)/NovaApp.swift:17`), and `ProcessInfo.environment` is not a required-reason API. |
| `NSPrivacyAccessedAPICategoryDiskSpace` | **Not used** | Zero calls to `volumeAvailableCapacity*`, `attributesOfFileSystem`, `statfs`, or `statvfs`. |
| `NSPrivacyAccessedAPICategoryActiveKeyboards` | **Not used** | Zero references to `UITextInputMode.activeInputModes`. |

---

## 3. Security, Storage, and Permission Surface Audit

Although not listed under Apple's `NSPrivacyAccessedAPITypes` schema, the following APIs affect App Review, entitlements, and privacy declarations:

### 3.1 Keychain (`Security.framework`)

- **Duplicated helpers:** `Shared (App)/KeychainHelper.swift:12-157` and `Shared (Extension)/Services/KeychainHelper.swift:12-157` (identical implementation).
- **Operations:** `SecItemUpdate` (`:52`), `SecItemAdd` (`:54`), `SecItemCopyMatching` (`:95`), `SecItemDelete` (`:122`).
- **Attributes:** `kSecClassGenericPassword`, `kSecAttrService = "com.nova.extension"` (`:14`), `kSecAttrAccessible = kSecAttrAccessibleAfterFirstUnlock` (`:48`).
- **Access Group readiness:** `defaultAccessGroup` (`:20-22`) reads optional `KeychainAccessGroup` from `Info.plist`. Currently unset in all `Info.plist` files, so host app and extension maintain separate Keychain silos until a shared access group (e.g. `666HGMV2LU.andrewbierman.nova.shared`) is provisioned.
- **Legacy migration safety:** `Shared (Extension)/Services/APIService.swift:127-145` migrates any legacy `perplexityAPIKey` out of `UserDefaults.standard` into Keychain and deletes the `UserDefaults` key only after `KeychainHelper.save` returns `errSecSuccess`.

### 3.2 App Group & Sandboxing Status

- `macOS (App)/NovaExtension.entitlements:1-12` and `macOS (Extension)/NovaExtension.entitlements:1-12` enable:
  - `com.apple.security.app-sandbox = true`
  - `com.apple.security.files.user-selected.read-only = true`
  - `com.apple.security.network.client = true`
- **No App Group entitlement** (`com.apple.security.application-groups`) is configured yet.
- **Note on `NSSavePanel` export:** `Shared (Extension)/Views/SettingsView.swift:273-280` invokes `NSSavePanel` to write `nova-summaries.txt`, while `macOS (Extension)/NovaExtension.entitlements` currently grants `com.apple.security.files.user-selected.read-only` (not `read-write`). If native SwiftUI `SettingsView` export is shipped in a sandboxed macOS extension, upgrade the entitlement to `com.apple.security.files.user-selected.read-write` (or route export through the host app).

### 3.3 Safari Web Extension Storage (`browser.storage`)

Web Extension JavaScript storage is isolated by Safari's WebExtension sandbox and does not invoke Foundation `UserDefaults`, but is documented here for App Privacy parity:

| Storage Area | File & Line(s) | Keys | Persistence |
| --- | --- | --- | --- |
| `browser.storage.session` | `Shared (Extension)/Resources/background.js:210,282`; `newtab.js:1019,1051,1126,1128,1137,1143,479,495,498` | `aiProvider`, `providerConfigs`, `perplexityAPIKey`, `apiKeyPromptDismissed`, `collectionNotSaved` | Ephemeral RAM — cleared when Safari quits |
| `browser.storage.local` | `Shared (Extension)/Resources/background.js:127,150,167,197`; `newtab.js:63,380,1154,1156`; `nova-shared.js:709,719,790,800,897,929`; `popup.js:855` | `savedSummaries`, `searchHistory`, `searchMode`, `favorites`, `collections`, `frequentlyVisited` | Local device profile only |

### 3.4 Pasteboard (`UIPasteboard` / `NSPasteboard`)

- **Write-only:** `Shared (Extension)/Views/PopupView.swift:402-405` and `Shared (Extension)/Views/SettingsView.swift:269` write user-requested summary text to the clipboard. Zero pasteboard reads exist in Swift or JS, so iOS 16+ paste-permission banners are never triggered.

### 3.5 Export Compliance & Network Destinations

- `ITSAppUsesNonExemptEncryption` is verified `NO`/`false` on all four bundles (`Nova.xcodeproj/project.pbxproj:866,904`, `macOS (Extension)/Info.plist:18`, `iOS (App)/Info.plist:13`, `iOS (Extension)/Info.plist:13`, enforced by `Tests/release-preflight.test.mjs:193-196`).
- Outbound HTTPS requests go solely to user-initiated destinations: the user's configured AI provider (`Shared (App)/SearchService.swift:32-41`, `Shared (Extension)/Services/APIService.swift:32-41`, `Shared (Extension)/Resources/manifest.json:41-50`), DuckDuckGo Instant Answer API (`SearchService.swift:452`), or Google web search navigation (`nova-shared.js:230`). Zero favicon fetches (`newtab.js:584` uses local site initials/emojis) and zero third-party SDKs.

---

## 4. Wiring `PrivacyInfo.xcprivacy` into `Nova.xcodeproj`

### Critical `PBXFileSystemSynchronizedRootGroup` Caveat

Inspection of `Nova.xcodeproj/project.pbxproj:141-200` and `100-139` shows that Nova uses Xcode 16 **filesystem-synchronized groups**:

- `Shared (App)` (`8FA98F412E4C219E0011A58A`) is synced into **all four targets** (`Nova (macOS)`, `Nova (iOS)`, `Nova Extension (macOS)`, `Nova Extension (iOS)`), with `PBXFileSystemSynchronizedBuildFileExceptionSet` entries excluding only `Resources/{Main.html,Icon.png,nova-icon.svg,Script.js,Style.css}` from the extension targets.
- `Shared (Extension)` (`8FA98F4A2E4C219F0011A58A`) is synced into the extension targets.

> **Do NOT place a copy of `PrivacyInfo.xcprivacy` in both `Shared (App)/` and `Shared (Extension)/` simultaneously.** Doing so causes Xcode's Copy Bundle Resources phase for `Nova Extension (macOS)` and `Nova Extension (iOS)` to fail with *"Multiple commands produce `.../PrivacyInfo.xcprivacy`"*.

### Recommended Wiring Options

1. **Single shared manifest (simplest while host and extension share identical API reasons):**
   ```bash
   cp docs/PrivacyInfo.xcprivacy.template "Shared (App)/PrivacyInfo.xcprivacy"
   ```
   Because `Shared (App)` is synchronized into all four targets (and `PrivacyInfo.xcprivacy` is not excluded by `8F99A70A2E4D9C0B00C5F83E` or `8F99A7262E4D9C8700C5F83E`), both `Nova.app` and `Nova Extension.appex` automatically bundle it with zero edits to `Nova.xcodeproj/project.pbxproj`.
2. **Per-target manifests (recommended once WidgetKit / Share Extension or divergent API reasons are added):**
   Copy `docs/PrivacyInfo.xcprivacy.template` into each platform target folder (`macOS (App)/PrivacyInfo.xcprivacy`, `macOS (Extension)/PrivacyInfo.xcprivacy`, `iOS (App)/PrivacyInfo.xcprivacy`, `iOS (Extension)/PrivacyInfo.xcprivacy`) instead of `Shared (App)/`.

### Verification After Wiring

```bash
plutil -lint "Shared (App)/PrivacyInfo.xcprivacy"
# After archiving Nova (macOS) in Xcode:
# 1. Confirm Nova.app/Contents/Resources/PrivacyInfo.xcprivacy exists
# 2. Confirm Nova.app/Contents/PlugIns/Nova Extension.appex/Contents/Resources/PrivacyInfo.xcprivacy exists
# 3. Run Product -> Archive -> Right-click archive -> Generate Privacy Report
```

---

## 5. Future Checklist (When Adding App Groups / Extensions)

When implementing [`docs/widget-spotlight-spec.md`](widget-spotlight-spec.md):
- Add `1C8F.1` alongside `CA92.1` under `NSPrivacyAccessedAPICategoryUserDefaults` in every target sharing `UserDefaults(suiteName: "group.andrewbierman.nova")`.
- Give each new extension target (`NovaWidgetsExtension`, `NovaShareExtension`) its own `PrivacyInfo.xcprivacy` declaring `CA92.1` and `1C8F.1`.
- Re-run this audit if any third-party Swift package is added to `Nova.xcodeproj`.
