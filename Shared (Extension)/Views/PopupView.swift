import SwiftUI
import SafariServices
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
import UniformTypeIdentifiers
#endif

// Platform-aware background color helpers
private var popupBackgroundColor: Color {
    #if canImport(UIKit)
    Color(uiColor: .systemBackground)
    #else
    Color(nsColor: .windowBackgroundColor)
    #endif
}

private var popupSecondaryBackgroundColor: Color {
    #if canImport(UIKit)
    Color(uiColor: .secondarySystemBackground)
    #else
    Color(nsColor: .controlBackgroundColor)
    #endif
}

private func popupMarkdownText(_ text: String) -> Text {
    if let attributed = try? AttributedString(
        markdown: text,
        options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    ) {
        return Text(attributed)
    }
    return Text(text)
}

struct PopupView: View {
    @StateObject private var apiService = APIService.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var displayedSummary: PageSummary?
    @State private var isLoading = false
    @State private var currentPageTitle = ""
    @State private var currentPageURL = ""
    @State private var showSettings = false
    @State private var errorMessage: String?
    @State private var copiedToClipboard = false
    @State private var copiedMarkdown = false
    @State private var exportedAllFeedback = false
    @State private var savedSummaries: [PageSummary] = []
    @State private var summarySearchQuery = ""
    @State private var summarizeTask: Task<Void, Never>?

    private var filteredSummaries: [PageSummary] {
        let newestFirst = Array(savedSummaries.reversed())
        return PageSummary.filter(newestFirst, query: summarySearchQuery)
    }

    var body: some View {
        VStack(spacing: 0) {
            headerView

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if !currentPageTitle.isEmpty {
                        pageInfoView
                    }

                    summarizeButton

                    if isLoading {
                        loadingView
                    } else if let displayedSummary {
                        summaryView(displayedSummary)
                    }

                    if let error = errorMessage {
                        errorView(error)
                    }

                    savedSummariesSection
                }
                .padding()
            }
        }
        #if os(macOS)
        .frame(width: 350, height: 500)
        #endif
        .background(popupBackgroundColor)
        .sheet(isPresented: $showSettings) {
            SettingsView()
        }
        .onAppear {
            getCurrentPageInfo()
            loadSavedSummaries()
        }
        .onDisappear {
            summarizeTask?.cancel()
        }
    }

    var headerView: some View {
        HStack {
            HStack(spacing: 6) {
                Image(systemName: "sparkle")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(.accentColor)
                    .accessibilityHidden(true)
                Text("Nova")
                    .font(.system(size: 18, weight: .medium))
            }

            Spacer()

            Text(apiService.provider.displayName)
                .font(.system(size: 10, weight: .medium))
                .foregroundColor(.secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(popupBackgroundColor)
                .cornerRadius(10)
                .accessibilityLabel("Active AI provider: \(apiService.provider.displayName)")

            Button(action: { showSettings = true }) {
                Image(systemName: "gearshape")
                    .font(.system(size: 14))
                    .foregroundColor(.secondary)
            }
            .buttonStyle(PlainButtonStyle())
            .help("Settings")
            .accessibilityLabel("Settings")
            .accessibilityHint("Configure AI provider, API key, and data preferences")
        }
        .padding()
        .background(popupSecondaryBackgroundColor)
    }

    var pageInfoView: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Image(systemName: "doc.text")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .accessibilityHidden(true)
                Text(currentPageTitle)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(2)
            }
            if !currentPageURL.isEmpty {
                Text(currentPageURL)
                    .font(.system(size: 11))
                    .foregroundColor(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(popupSecondaryBackgroundColor)
        .cornerRadius(8)
        .accessibilityElement(children: .combine)
    }

    var summarizeButton: some View {
        Button(action: summarizePage) {
            HStack {
                Image(systemName: "doc.text.magnifyingglass")
                    .font(.system(size: 14))
                    .accessibilityHidden(true)
                Text("Summarize Page")
                    .font(.system(size: 14, weight: .medium))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(isLoading || currentPageURL.isEmpty)
        .accessibilityHint("Generates a concise AI summary of the active Safari tab")
    }

    var loadingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .progressViewStyle(CircularProgressViewStyle())
                .scaleEffect(0.8)
            Text("Analyzing page content...")
                .font(.system(size: 12))
                .foregroundColor(.secondary)
            Button("Cancel") {
                summarizeTask?.cancel()
                summarizeTask = nil
                isLoading = false
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .accessibilityLabel("Cancel summarization")
        }
        .frame(maxWidth: .infinity)
        .padding()
    }

    private func summaryView(_ item: PageSummary) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("Summary")
                    .font(.system(size: 13, weight: .semibold))

                if !item.readingTimeLabel.isEmpty {
                    Text(item.readingTimeLabel)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundColor(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(popupSecondaryBackgroundColor)
                        .cornerRadius(6)
                        .accessibilityLabel("\(item.wordCount) words, \(item.readingTimeLabel)")
                }

                Spacer()

                Button(action: { copyMarkdown(item) }) {
                    HStack(spacing: 3) {
                        Image(systemName: copiedMarkdown ? "checkmark" : "arrow.down.doc")
                            .font(.system(size: 11))
                        Text(copiedMarkdown ? "MD!" : "MD")
                            .font(.system(size: 11))
                    }
                    .foregroundColor(copiedMarkdown ? .green : .secondary)
                }
                .buttonStyle(PlainButtonStyle())
                .help("Copy summary as Markdown")
                .accessibilityLabel("Copy summary as Markdown")

                Button(action: { copySummary(item.summary) }) {
                    HStack(spacing: 4) {
                        Image(systemName: copiedToClipboard ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 11))
                        Text(copiedToClipboard ? "Copied!" : "Copy")
                            .font(.system(size: 11))
                    }
                    .foregroundColor(copiedToClipboard ? .green : .accentColor)
                }
                .buttonStyle(PlainButtonStyle())
                .help("Copy summary text")
                .accessibilityLabel(copiedToClipboard ? "Copied summary" : "Copy summary")
            }

            // A reopened summary may belong to a page other than the active tab.
            if item.url != currentPageURL {
                Text(item.displayTitle)
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .lineLimit(1)
            }

            popupMarkdownText(item.summary)
                .font(.system(size: 13))
                .lineSpacing(4)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(popupSecondaryBackgroundColor)
                .cornerRadius(8)
                .textSelection(.enabled)
        }
    }

    func errorView(_ error: String) -> some View {
        HStack {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 12))
                .foregroundColor(.red)
                .accessibilityHidden(true)
            Text(error)
                .font(.system(size: 12))
                .foregroundColor(.red)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.red.opacity(0.1))
        .cornerRadius(6)
        .accessibilityElement(children: .combine)
    }

    var savedSummariesSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Saved Summaries")
                    .font(.system(size: 13, weight: .semibold))
                Spacer()
                if !savedSummaries.isEmpty {
                    Button(action: exportFilteredSummaries) {
                        HStack(spacing: 3) {
                            Image(systemName: exportedAllFeedback ? "checkmark" : "square.and.arrow.up")
                                .font(.system(size: 11))
                            Text(exportedAllFeedback ? "Exported" : "Export")
                                .font(.system(size: 11))
                        }
                        .foregroundColor(exportedAllFeedback ? .green : .accentColor)
                    }
                    .buttonStyle(PlainButtonStyle())
                    .help("Export summaries as Markdown")
                    .accessibilityLabel("Export saved summaries as Markdown")
                }
                Text(summarySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                     ? "\(savedSummaries.count)"
                     : "\(filteredSummaries.count)/\(savedSummaries.count)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.secondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(popupSecondaryBackgroundColor)
                    .cornerRadius(4)
                    .accessibilityLabel("\(filteredSummaries.count) of \(savedSummaries.count) saved summaries")
            }

            if !savedSummaries.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 11))
                        .foregroundColor(.secondary)
                        .accessibilityHidden(true)
                    TextField("Filter saved summaries...", text: $summarySearchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .accessibilityLabel("Filter saved summaries")
                    if !summarySearchQuery.isEmpty {
                        Button(action: { summarySearchQuery = "" }) {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 12))
                                .foregroundColor(.secondary)
                        }
                        .buttonStyle(PlainButtonStyle())
                        .accessibilityLabel("Clear summary filter")
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .background(popupSecondaryBackgroundColor)
                .cornerRadius(6)
            }

            if savedSummaries.isEmpty {
                Text("No saved summaries yet.")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .padding(.vertical, 4)
            } else if filteredSummaries.isEmpty {
                Text("No summaries match \"\(summarySearchQuery)\".")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .padding(.vertical, 4)
            } else {
                VStack(spacing: 6) {
                    ForEach(filteredSummaries) { item in
                        HStack(spacing: 8) {
                            Button(action: { reopenSummary(item) }) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.displayTitle)
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundColor(.primary)
                                        .lineLimit(1)
                                    HStack(spacing: 6) {
                                        if let host = item.displayHost {
                                            Text(host)
                                                .font(.system(size: 10))
                                                .foregroundColor(.secondary)
                                                .lineLimit(1)
                                        }
                                        if !item.readingTimeLabel.isEmpty {
                                            Text("· \(item.readingTimeLabel)")
                                                .font(.system(size: 10))
                                                .foregroundColor(.secondary)
                                                .lineLimit(1)
                                        }
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(PlainButtonStyle())
                            .accessibilityLabel("Open summary for \(item.displayTitle)")
                            .accessibilityHint(item.readingTimeLabel)

                            Button(action: { deleteSavedSummary(id: item.id) }) {
                                Image(systemName: "trash")
                                    .font(.system(size: 11))
                                    .foregroundColor(.secondary)
                            }
                            .buttonStyle(PlainButtonStyle())
                            .help("Delete summary")
                            .accessibilityLabel("Delete \(item.displayTitle)")
                        }
                        .padding(8)
                        .background(popupSecondaryBackgroundColor)
                        .cornerRadius(6)
                    }
                }
            }
        }
    }

    func getCurrentPageInfo() {
        #if os(iOS)
        DispatchQueue.main.async {
            self.currentPageTitle = "iOS Extension Active"
            self.currentPageURL = "Running on iOS"
        }
        #else
        SFSafariApplication.getActiveWindow { window in
            window?.getActiveTab { tab in
                tab?.getActivePage { page in
                    page?.getPropertiesWithCompletionHandler { properties in
                        DispatchQueue.main.async {
                            self.currentPageTitle = properties?.title ?? ""
                            self.currentPageURL = properties?.url?.absoluteString ?? ""
                        }
                    }
                }
            }
        }
        #endif
    }

    func summarizePage() {
        guard !currentPageURL.isEmpty else { return }

        summarizeTask?.cancel()
        isLoading = true
        errorMessage = nil
        displayedSummary = nil

        #if os(iOS)
        runSummarize(
            title: currentPageTitle,
            url: currentPageURL,
            content: "Page title: \(currentPageTitle)\nURL: \(currentPageURL)"
        )
        #else
        SFSafariApplication.getActiveWindow { window in
            guard let window else {
                DispatchQueue.main.async {
                    self.errorMessage = "Could not access active Safari window"
                    self.isLoading = false
                }
                return
            }

            window.getActiveTab { tab in
                guard let tab else {
                    DispatchQueue.main.async {
                        self.errorMessage = "Could not access active Safari tab"
                        self.isLoading = false
                    }
                    return
                }

                tab.getActivePage { page in
                    guard let page else {
                        DispatchQueue.main.async {
                            self.errorMessage = "Could not access active Safari page"
                            self.isLoading = false
                        }
                        return
                    }

                    page.dispatchMessageToScript(withName: "getPageContent", userInfo: nil)
                    page.getPropertiesWithCompletionHandler { properties in
                        DispatchQueue.main.async {
                            let resolvedTitle = properties?.title ?? self.currentPageTitle
                            let resolvedURL = properties?.url?.absoluteString ?? self.currentPageURL
                            let context = "Page title: \(resolvedTitle)\nURL: \(resolvedURL)"
                            self.runSummarize(title: resolvedTitle, url: resolvedURL, content: context)
                        }
                    }
                }
            }
        }
        #endif
    }

    private func runSummarize(title: String, url: String, content: String) {
        summarizeTask?.cancel()
        summarizeTask = Task {
            do {
                let pageSummary = try await apiService.summarize(
                    content,
                    title: title,
                    url: url
                )
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    self.currentPageTitle = title
                    self.currentPageURL = url
                    self.displayedSummary = pageSummary
                    self.isLoading = false
                    StorageService.shared.saveSummary(pageSummary)
                    self.loadSavedSummaries()
                }
            } catch {
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    self.errorMessage = error.localizedDescription
                    self.isLoading = false
                }
            }
        }
    }

    private func loadSavedSummaries() {
        savedSummaries = StorageService.shared.getSummaries()
    }

    private func reopenSummary(_ item: PageSummary) {
        errorMessage = nil
        displayedSummary = item
    }

    private func deleteSavedSummary(id: UUID) {
        StorageService.shared.deleteSummary(id: id)
        if displayedSummary?.id == id {
            displayedSummary = nil
        }
        loadSavedSummaries()
    }

    private func writeToPasteboard(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }

    private func toggleTransientFlag(_ update: @escaping (Bool) -> Void) {
        if reduceMotion {
            update(true)
        } else {
            withAnimation { update(true) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            if reduceMotion {
                update(false)
            } else {
                withAnimation { update(false) }
            }
        }
    }

    private func copySummary(_ summary: String) {
        writeToPasteboard(summary)
        toggleTransientFlag { copiedToClipboard = $0 }
    }

    private func copyMarkdown(_ item: PageSummary) {
        writeToPasteboard(item.markdownDocument)
        toggleTransientFlag { copiedMarkdown = $0 }
    }

    private func exportFilteredSummaries() {
        let exportText = PageSummary.exportMarkdown(filteredSummaries)
        guard !exportText.isEmpty else { return }

        #if os(iOS)
        writeToPasteboard(exportText)
        toggleTransientFlag { exportedAllFeedback = $0 }
        #elseif os(macOS)
        let savePanel = NSSavePanel()
        savePanel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        savePanel.nameFieldStringValue = "nova-summaries.md"
        savePanel.begin { response in
            if response == .OK, let url = savePanel.url {
                try? exportText.write(to: url, atomically: true, encoding: .utf8)
                DispatchQueue.main.async {
                    toggleTransientFlag { exportedAllFeedback = $0 }
                }
            }
        }
        #endif
    }
}
