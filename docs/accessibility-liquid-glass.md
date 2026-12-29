# Nova Accessibility & Liquid Glass Architecture Guide

This guide establishes concrete accessibility (WCAG 2.2 AA / VoiceOver / Keyboard / Forced Colors) and macOS 26 / iOS 26 / iPadOS 26 Liquid Glass design standards for **NovaWave Search**, grounded directly in the shipped Safari Web Extension (`Shared (Extension)/Resources/`) and SwiftUI companion apps (`Shared (App)/`, `Shared (Extension)/Views/`, `macOS (App)/`, `iOS (App)/`).

---

## Part 1: Safari Web Extension Accessibility (`Shared (Extension)/Resources/`)

### 1.1 Audit of Current Strengths & Concrete Gaps

Nova already establishes a strong baseline in `theme.css` (4.5:1+ token pairs, `:focus-visible`, `@media (prefers-reduced-motion: reduce)` at `theme.css:228-234`), `dialogs.js` (native `<dialog>` modal focus trapping, `keepFocus()`, Undo toasts inside open dialogs), and `popup.html` (`role="status"` on `#loadingState:49`, `role="alert"` on `#errorContainer:74`). The following concrete gaps need remediation:

| Surface | File & Line(s) | Current Behavior | Impact | Required Fix |
| --- | --- | --- | --- | --- |
| Popup summary output | `popup.html:56-72`, `popup.js:244-275` | `#summaryContainer` appears without `aria-live`, `aria-busy`, or focus handoff when a summary finishes or is reopened | VoiceOver users hear nothing when analysis finishes or when clicking a saved summary | Add `aria-live="polite"` + `aria-atomic="false"` container status announcement, `aria-busy` on `#summarizeBtn` / `#summaryContainer`, and move focus to `#summaryHeading` (`tabindex="-1"`) on reopen/completion |
| Popup sharing disclosure | `popup.js:126-127`, `popup.html:39` | Hardcodes `"Perplexity"` in `#sharingNote` even when OpenAI/Anthropic/Gemini/OpenRouter/Custom is active; not announced when toggled | Misleads screen-reader and sighted users about where page text is sent | Resolve active provider name from `POPUP_PROVIDERS[providerSelect.value].name`; add `aria-live="polite"` on `#sharingNote` when checkbox state changes |
| Popup copy confirmation | `popup.js:559-586` | Replaces `#copyBtn.innerHTML` with `"Copied!"` for 2s without a live region | Screen readers stay silent after clicking Copy | Keep button label stable or announce `"Summary copied to clipboard"` via a dedicated `.sr-only` `role="status"` region |
| Popup settings focus rings | `popup.css:359-362` | `.provider-select:focus, .provider-field input:focus { outline: none; border-color: var(--accent-color); }` | Removes focus outline in Windows/macOS High Contrast & Forced Colors modes, overriding `theme.css:78-81` | Delete `outline: none;` and rely on `:focus-visible { outline: 2px solid var(--accent-color); outline-offset: 2px; }` |
| New Tab AI results | `newtab.js:135,519-578` | `#resultsSection` injects `.result-card` with `innerHTML = ''` + `appendChild` and no live announcement or focus move | VoiceOver users do not know when an AI answer arrived below the search input | Add an SR-only polite status (`"Answer ready for <query> with N sources"`) and optionally move focus to `.result-header h2` (`tabindex="-1"`) on keyboard submit |
| New Tab mode toggle | `newtab.js:116,376-389` | Single button cycles `smart → ai → web` via `aria-label` mutation | VoiceOver does not always announce `aria-label` changes on the focused button | Prefer `role="radiogroup"` with 3 explicit `role="radio"` / `aria-checked` buttons (`Smart`, `AI`, `Web`), or pair the cycle button with a polite `role="status"` announcement (`"Search mode changed to AI"`) |
| New Tab key event | `newtab.js:295` | Uses deprecated `keypress` event on `#searchInput` | Inconsistent with IME composition (`isComposing`) and non-Latin keyboards | Switch to `keydown`, guard `if (e.isComposing) return`, and support `Escape` to clear or return focus |
| Companion WebView float | `Shared (App)/Resources/Base.lproj/Main.html:20-26` | `.nova-icon { animation: float 3s ease-in-out infinite; }` has no `prefers-reduced-motion` guard | Continuous motion violates WCAG 2.3.3 / macOS Reduce Motion | Wrap `.nova-icon` animation in `@media (prefers-reduced-motion: no-preference)` |
| High Contrast / Forced Colors | `theme.css`, `popup.css`, `newtab.css` | No `@media (prefers-contrast: more)` or `@media (forced-colors: active)` rules | Borders, active chips (`.active-collection`), and selected states lose contrast under Increase Contrast / Forced Colors | Add high-contrast token overrides and `Canvas` / `CanvasText` / `Highlight` / `ButtonText` forced-colors fallbacks (see §1.4) |

---

### 1.2 Live & Streaming Summary Accessibility Pattern

Nova currently awaits complete JSON responses (`background.js:378`, `nova-shared.js:645`), and future streaming (SSE / chunked token rendering) introduces severe VoiceOver verbosity hazards if implemented naively.

**Rules for both non-streaming and future streaming responses:**

1. **Never put `aria-live="polite"` directly on the streaming Markdown container (`#summaryText` / `.result-content`).** Updating `innerHTML` per token causes Safari + VoiceOver to interrupt itself and re-read from the start on every chunk.
2. **Separate visual rendering from screen-reader announcements:**
   - Mark the visual output container with `aria-busy="true"` while tokens stream (`aria-busy="false"` on completion/error).
   - Maintain a dedicated `<div id="liveAnnouncer" class="sr-only" aria-live="polite" aria-atomic="true"></div>`.
   - Announce **lifecycle milestones only**:
     - Request start: `"Summarizing <title>…"` (already handled by `#loadingState` `role="status"`).
     - Streaming throttle (only if streaming > 4 seconds): announce once `"Still generating response…"` — never per token.
     - Completion: `"Summary ready for <title>."` (popup) or `"Answer ready with <N> sources."` (new tab).
     - Error: announce via `role="alert"` (`#errorContainer` / `.result-error`).
3. **Focus management after completion:**
   - When the user activates `#summarizeBtn` or opens a saved summary (`reopenSavedSummary` in `popup.js:467`), set `tabindex="-1"` on `#summaryContainer h3` (or `.result-header h2` in `newtab.js`) and call `.focus({ preventScroll: false })` **only when** focus is still on the trigger button or `document.body` (never steal focus if the user already tabbed into `#aiQuery` or settings).
4. **Markdown semantic preservation (`markdown-renderer.js`):**
   - `markdown-renderer.js:42-53` currently outputs `<h1>`, `<h2>`, `<h3>` inside `#summaryText`, which collides with the page's own `<h1>Nova</h1>` (`popup.html:17`) and `<h3>Summary</h3>` (`popup.html:58`). Map rendered Markdown headings down to `<h4>`/`<h5>`/`<h6>` (or styled `<p role="heading" aria-level="4">`) so heading hierarchy stays strictly valid (`h1 → h2 → h3 → h4`).
   - Emit `<ol>` instead of `<ul>` for numbered lists (`markdown-renderer.js:50` currently wraps `\d+\.` items into `<ul>`).

---

### 1.3 Keyboard-Only Navigation & Focus Restoration Contract

1. **Popup (`popup.html` / `popup.js`):**
   - Logical tab order: `Settings (#settingsBtn)` → `Query (#aiQuery)` → `Include this page (#includePage)` → `Summarize/Ask (#summarizeBtn)` → `Save Summary (#saveSummaryBtn)` → `Copy (#copyBtn)` → `Summary links` → `Saved Summaries items (open / delete)`.
   - Support `⌘Enter` / `Ctrl+Enter` inside `#aiQuery` (`<textarea>`) to submit without needing to Tab to `#summarizeBtn` (preserve plain `Enter` for newlines or allow `Enter` submit with `Shift+Enter` newline — document the shortcut via `aria-keyshortcuts="Meta+Enter Control+Enter"`).
   - **Delete focus recovery (`popup.js:504-547`):** When `deleteSavedSummary` removes the active `<li>`, if the Undo toast (`dialogs.js:110-169`) is shown, focus moves to the Undo button (`dialogs.js:158`). If Undo expires without interaction, restore focus to the next remaining `.saved-summary-open` button (or `#savedSummariesSection h3` when the list becomes empty) instead of dropping focus to `document.body`.
2. **New Tab (`newtab.html` / `newtab.js`):**
   - Provide a skip link (`<a class="skip-link" href="#siteSections">Skip to favorites and collections</a>`) visible on `:focus-visible`.
   - When `editFavorites` (`newtab.js:167`) toggles edit mode, keep focus on `#editFavorites` via `keepFocus()` (`dialogs.js:13-19`), and announce `"Editing favorites. Activate any delete button to remove a favorite."` via `role="status"`.
   - Ensure modal dialogs (`#settingsModal`, `#collectionModal`, `#apiKeyDialog`, and dynamic `askForm` dialogs) always restore focus to a live opener element (`dialogs.js:26-37`).
3. **Content Script (`content.js`):**
   - `content.js:1-2` already excludes `[aria-hidden="true"]`, `[hidden]`, `nav`, `header`, `footer`, `aside`, `.cookie-banner`, `.popup` — keeping extracted text aligned with the visible main content landmark (`article`, `main`, `[role="main"]` at `content.js:50-69`). Preserve this invariant; never inject DOM nodes or modify `tabindex` on host webpages.

---

### 1.4 High Contrast, Increased Contrast & Forced Colors CSS Spec

Add the following media queries to `Shared (Extension)/Resources/theme.css`:

```css
/* macOS "Increase Contrast" / Safari prefers-contrast */
@media (prefers-contrast: more) {
    :root {
        --text-secondary: #3a3a3c;
        --border-color: #636366;
        --border-light: #636366;
        --border-field: #1d1d1f;
        --accent-color: #004499;
        --text-link: #004499;
    }
}

@media (prefers-color-scheme: dark) and (prefers-contrast: more) {
    :root {
        --text-secondary: #e5e5ea;
        --border-color: #aeaeb2;
        --border-light: #8e8e93;
        --border-field: #ffffff;
        --accent-color: #8cc5ff;
        --text-link: #8cc5ff;
    }
}

/* Windows High Contrast / Forced Colors */
@media (forced-colors: active) {
    .primary-button,
    .secondary-button,
    .search-wrapper,
    .collection-card,
    .result-card,
    .saved-summary-item,
    .toast {
        border: 1px solid ButtonBorder;
    }
    .primary-button,
    .search-mode-toggle.active {
        forced-color-adjust: none;
        background: Highlight;
        color: HighlightText;
        border-color: Highlight;
    }
    :focus-visible {
        outline: 2px solid Highlight;
        outline-offset: 2px;
    }
}
```

---

## Part 2: Companion SwiftUI App — macOS 26 / iOS 26 / iPadOS 26 Liquid Glass & Accessibility

Nova's deployment targets are currently `MACOSX_DEPLOYMENT_TARGET = 13.0` and `IPHONEOS_DEPLOYMENT_TARGET = 16.0` (`Nova.xcodeproj/project.pbxproj:659,806`). Every Liquid Glass adoption **must** be gated with `if #available(macOS 26, iOS 26, *)` and paired with graceful material and solid-surface accessibility fallbacks.

### 2.1 Liquid Glass Adoption Map (Grounded in Shipped SwiftUI Views)

| View & File | Current Chrome | macOS 26 / iOS 26 Liquid Glass Treatment | Pre-26 Fallback |
| --- | --- | --- | --- |
| `MinimalHostView` (`Shared (App)/MinimalHostView.swift:56-107`) | Status card uses opaque `controlBackgroundColor` / `secondarySystemBackground` (`:71-76`); action buttons use default + `.plain` (`:90-106`) | Wrap Status Card + Instruction Card in a `GlassEffectContainer(spacing: 16)`; apply `.glassEffect(.regular, in: .rect(cornerRadius: 16))` to Status Card **after** `.padding()` and `.frame()`; style primary CTA ("Open Safari Preferences") with `.buttonStyle(.glassProminent)` and secondary CTA ("View Instructions") with `.buttonStyle(.glass)`. Keep the gradient backdrop behind glass subtle so specular refraction stays legible. | `.background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))` + `.buttonStyle(.borderedProminent)` / `.bordered` |
| `SearchBar` (`Shared (App)/ContentView.swift:184-243`) | Opaque `secondarySystemBackground` + `.cornerRadius(8)` (`:207-208`) with segmented `Picker` | Place search input pill + segmented mode picker inside one `GlassEffectContainer(spacing: 8)` with `.glassEffect(.regular.interactive(), in: .capsule)` on the search pill and matched `@Namespace` + `.glassEffectID` morphing for the active `SearchMode` chip (`.regular.tint(.accentColor.opacity(0.35)).interactive()` — note `Glass` has `.regular`, `.clear`, `.identity`, **no** `.prominent`). | `.background(.ultraThinMaterial, in: Capsule())` + native `.pickerStyle(.segmented)` |
| `SearchResultView` (`Shared (App)/ContentView.swift:247-315`) | Opaque cards for Answer (`:261-262`), Sources (`:282-283`), Suggestions (`:304-305`) | **Do NOT apply `.glassEffect` to scrolling body text cards** — Liquid Glass belongs on navigation chrome, floating search bars, and toolbars, never behind long readable prose. Keep Answer and Source cards on crisp semantic surfaces (`.background(.background.secondary, in: .rect(cornerRadius: 14))`) so scroll-edge blur under the floating `SearchBar` reads cleanly without glass-on-glass artifacts. | Semantic `.secondarySystemBackground` / `.controlBackgroundColor` |
| `ContentView` (`Shared (App)/ContentView.swift:10-37`) | `NavigationSplitView` on macOS & regular iPad; `NavigationStack` on compact iPhone | Let system `NavigationSplitView` provide automatic macOS 26 / iPadOS 26 floating glass sidebar and scroll edge effects. Remove any custom bar-darkening backgrounds; keep toolbar icons monochrome and reserve `.tint(.accentColor)` for primary meaning. | Existing `NavigationSplitView` / `NavigationStack` |
| `SettingsView` & `NewCollectionView` (`ContentView.swift:426-579`) | Sheet modal + macOS Settings window | Leave system sheet background untinted (no custom `presentationBackground`) so partial-height sheets inherit native Liquid Glass on iOS 26 / iPadOS 26; use `.buttonStyle(.glassProminent)` on the primary "Create" action. | Standard `.formStyle(.grouped)` |
| `PopupView` & `NewTabView` (`Shared (Extension)/Views/`) | Fixed dark gradient + `Color.white.opacity(0.95)` boxes (`NewTabView.swift:12-21,151,231`) | Replace hardcoded white boxes with adaptive semantic surfaces; use `GlassEffectContainer` for the floating search capsule and horizontal `RecentSearchesView` chips (`.glassEffect(.regular.interactive(), in: .capsule)`). | `.background(.thinMaterial, in: Capsule())` |

### 2.2 Reduce Transparency, Reduce Motion & Increase Contrast Fallback Pattern

Every Liquid Glass helper in Nova must inspect the three SwiftUI accessibility environment values **before** applying glass or materials:

```swift
struct NovaGlassSurfaceModifier<S: Shape>: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var colorSchemeContrast

    let shape: S
    let interactive: Bool
    let tint: Color?

    func body(content: Content) -> some View {
        if reduceTransparency || colorSchemeContrast == .increased {
            content
                .background(solidFallbackColor, in: shape)
                .overlay(shape.strokeBorder(.primary.opacity(colorSchemeContrast == .increased ? 0.45 : 0.15), lineWidth: 1))
        } else if #available(macOS 26, iOS 26, *) {
            content.glassEffect(resolvedGlass, in: shape)
        } else {
            content
                .background(.regularMaterial, in: shape)
                .overlay(shape.strokeBorder(.separator, lineWidth: 0.5))
        }
    }

    @available(macOS 26, iOS 26, *)
    private var resolvedGlass: Glass {
        var glass: Glass = .regular
        if let tint { glass = glass.tint(tint) }
        if interactive { glass = glass.interactive() }
        return glass
    }

    private var solidFallbackColor: Color {
        #if os(macOS)
        Color(nsColor: .controlBackgroundColor)
        #else
        Color(uiColor: .secondarySystemBackground)
        #endif
    }
}
```

**Reduce Motion rules (`@Environment(\.accessibilityReduceMotion)`):**
- When `reduceMotion == true`, disable `glassEffectID` morph geometry transitions and substitute `.animation(.none, value: ...)` or a quick `.opacity` crossfade (`0.15s`) for state transitions (`SearchResultView` entry, `copiedToClipboard` badge in `PopupView.swift:408`, `keySaved` banner in `SettingsView.swift:241`).
- Never animate `MinimalHostView` or `Main.html` icons continuously when Reduce Motion is enabled.

### 2.3 SwiftUI Accessibility Remediation Checklist (File-Grounded)

1. **`Shared (App)/MinimalHostView.swift`:**
   - `:23-45` — `Image(systemName: "star.fill")` uses `.onTapGesture` for the 7-tap developer mode toggle and has no accessibility label. Mark the icon `.accessibilityHidden(true)` for regular users (or expose Developer Mode via an explicit Settings/menu command in DEBUG builds) and never hide required interactions behind raw `.onTapGesture`.
   - `:111-113` — `Text("Version ...").foregroundColor(.secondary.opacity(0.6))` reduces contrast below WCAG AA 4.5:1; use `.foregroundStyle(.secondary)` without extra opacity dimming.
   - `:133` — `.frame(width: 600, height: 700)` fixes macOS window height; switch to `.frame(minWidth: 520, idealWidth: 600, minHeight: 560)` so large Dynamic Type / macOS text zoom never clips the footer links.
   - `:184-213` — `InstructionRow`: apply `.accessibilityElement(children: .combine)` and `.accessibilityLabel("Step \(number): \(text). \(detail)")`.
2. **`Shared (App)/ContentView.swift`:**
   - `:216` — `Image(systemName: "magnifyingglass")`: add `.accessibilityHidden(true)` (the `TextField` already announces `"Search or enter URL..."`).
   - `:514-518` — API key visibility eye button: add `.accessibilityLabel(showAPIKey ? "Hide API key" : "Show API key")` and `.accessibilityValue(showAPIKey ? "Visible" : "Hidden")`.
   - `:81-106` — `SidebarView` favorites rows: add a keyboard-accessible swipe/Delete action alongside `.contextMenu` so VoiceOver and Full Keyboard Access users can delete favorites without secondary click.
   - `:148-151` — `ProgressView("Searching...")`: post `AccessibilityNotification.Announcement("Searching...")` / `"Answer ready"` on iOS 17+ / macOS 14+ when `viewModel.currentResult` updates.
3. **`Shared (Extension)/Views/PopupView.swift` & `SettingsView.swift` & `NewTabView.swift`:**
   - Replace hardcoded `.font(.system(size: 11/12/13/14))` calls (`PopupView.swift:83-260`, `SettingsView.swift:56-225`, `NewTabView.swift:32-235`) with semantic Dynamic Type styles (`.caption2`, `.caption`, `.footnote`, `.subheadline`, `.body`, `.headline`) and `@ScaledMetric` for icon/spacing frames.
   - Add `.accessibilityLabel("Settings")` to `PopupView.swift:89-93`, `.accessibilityLabel("Delete \(displayTitle(item))")` to `PopupView.swift:247-252`, and `.accessibilityLabel(showAPIKey ? "Hide API key" : "Show API key")` to `SettingsView.swift:98-103`.
   - Remove the unconditional `.scaleEffect(1.02)` iOS branch in `NewTabView.swift:242-246` (`hoverEffect()`), which permanently enlarges chips on iOS even when untouched; use SwiftUI's native `.hoverEffect(.highlight)` on iOS/iPadOS pointer devices.

### 2.4 iPadOS 26 & macOS 26 Windowing & Pointer Ergonomics

- **iPadOS 26 resizable windows:** `ContentView.swift:23-35` switches between `NavigationSplitView` (`.regular`) and `NavigationStack` (`.compact`). Preserve `@SceneStorage` for active `SearchMode` and query draft so resizing across the compact/regular boundary in iPadOS 26 multi-window mode never drops the user's in-progress query.
- **macOS 26 keyboard shortcuts:** In `macOS (App)/NovaApp.swift:27-43`, expose `⌘L` (focus search bar via `@FocusedValue`), `⌘1/⌘2/⌘3` (switch Smart/AI/Web mode), and `⌘,` (Settings) consistently in both host and developer modes.

---

## 3. Verification Matrix

| Check | Automated / Manual Tool | Pass Criteria |
| --- | --- | --- |
| Extension WCAG contrast & focus | Playwright (`Tests/e2e/`) + Safari Web Inspector Accessibility Audit | Zero contrast violations (<4.5:1 text, <3:1 UI borders); visible focus ring on every interactive control in light, dark, and `forced-colors: active` |
| Extension VoiceOver & Keyboard | Safari + VoiceOver (`⌘F5`) + Tab-only run | Complete popup summarize → save → reopen → delete → undo and newtab search → mode switch → collection flow without a pointer |
| SwiftUI VoiceOver & Dynamic Type | Xcode Accessibility Inspector + Dynamic Type `AX3` preview | Zero missing labels on icon buttons; zero clipped text at `accessibilityExtraExtraExtraLarge`; `Reduce Transparency` switches all glass surfaces to high-contrast solid surfaces |
| Reduced Motion | macOS System Settings → Accessibility → Display → Reduce motion | Zero continuous animations (`Main.html` icon static, `newtab` favorite edit wiggle disabled, SwiftUI glass morph disabled) |
