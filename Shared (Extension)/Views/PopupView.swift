import SwiftUI
import SafariServices
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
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

struct PopupView: View {
    @StateObject private var apiService = APIService.shared
    @State private var displayedSummary: PageSummary?
    @State private var isLoading = false
    @State private var currentPageTitle = ""
    @State private var currentPageURL = ""
    @State private var showSettings = false
    @State private var errorMessage: String?
    @State private var copiedToClipboard = false
    @State private var savedSummaries: [PageSummary] = []
    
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
    }
    
    var headerView: some View {
        HStack {
            HStack(spacing: 6) {
                Image(systemName: "sparkle")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(.accentColor)
                Text("Nova")
                    .font(.system(size: 18, weight: .medium))
            }
            
            Spacer()
            
            Button(action: { showSettings = true }) {
                Image(systemName: "gearshape")
                    .font(.system(size: 14))
                    .foregroundColor(.secondary)
            }
            .buttonStyle(PlainButtonStyle())
            .help("Settings")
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
    }
    
    var summarizeButton: some View {
        Button(action: summarizePage) {
            HStack {
                Image(systemName: "doc.text.magnifyingglass")
                    .font(.system(size: 14))
                Text("Summarize Page")
                    .font(.system(size: 14, weight: .medium))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(isLoading || currentPageURL.isEmpty)
    }
    
    var loadingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .progressViewStyle(CircularProgressViewStyle())
                .scaleEffect(0.8)
            Text("Analyzing page content...")
                .font(.system(size: 12))
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding()
    }
    
    private func summaryView(_ item: PageSummary) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Summary")
                    .font(.system(size: 13, weight: .semibold))
                
                Spacer()
                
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
            }
            
            // A reopened summary may belong to a page other than the active tab.
            if item.url != currentPageURL {
                Text(displayTitle(item))
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .lineLimit(1)
            }

            Text(item.summary)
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
            Text(error)
                .font(.system(size: 12))
                .foregroundColor(.red)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.red.opacity(0.1))
        .cornerRadius(6)
    }

    var savedSummariesSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Saved Summaries")
                    .font(.system(size: 13, weight: .semibold))
                Spacer()
                Text("\(savedSummaries.count)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.secondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(popupSecondaryBackgroundColor)
                    .cornerRadius(4)
            }

            if savedSummaries.isEmpty {
                Text("No saved summaries yet.")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .padding(.vertical, 4)
            } else {
                VStack(spacing: 6) {
                    ForEach(savedSummaries.reversed()) { item in
                        HStack(spacing: 8) {
                            Button(action: { reopenSummary(item) }) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(displayTitle(item))
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundColor(.primary)
                                        .lineLimit(1)
                                    if let host = formatHost(item.url), !host.isEmpty {
                                        Text(host)
                                            .font(.system(size: 10))
                                            .foregroundColor(.secondary)
                                            .lineLimit(1)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(PlainButtonStyle())

                            Button(action: { deleteSavedSummary(id: item.id) }) {
                                Image(systemName: "trash")
                                    .font(.system(size: 11))
                                    .foregroundColor(.secondary)
                            }
                            .buttonStyle(PlainButtonStyle())
                            .help("Delete summary")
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
        // For iOS extensions, we need to use a different approach
        // In a real implementation, this would communicate with the Safari extension context
        DispatchQueue.main.async {
            self.currentPageTitle = "iOS Extension Active"
            self.currentPageURL = "Running on iOS"
        }
        #else
        // macOS implementation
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
        Task {
            do {
                let pageSummary = try await apiService.summarize(
                    content,
                    title: title,
                    url: url
                )
                await MainActor.run {
                    self.currentPageTitle = title
                    self.currentPageURL = url
                    self.displayedSummary = pageSummary
                    self.isLoading = false
                    StorageService.shared.saveSummary(pageSummary)
                    self.loadSavedSummaries()
                }
            } catch {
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

    private func displayTitle(_ item: PageSummary) -> String {
        if !item.title.isEmpty { return item.title }
        return item.url.isEmpty ? "Untitled" : item.url
    }

    private func formatHost(_ urlString: String) -> String? {
        guard !urlString.isEmpty else { return nil }
        return URL(string: urlString)?.host ?? urlString
    }
    
    private func copySummary(_ summary: String) {
        #if os(iOS)
        UIPasteboard.general.string = summary
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(summary, forType: .string)
        #endif
        
        withAnimation {
            copiedToClipboard = true
        }
        
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            withAnimation {
                copiedToClipboard = false
            }
        }
    }
}