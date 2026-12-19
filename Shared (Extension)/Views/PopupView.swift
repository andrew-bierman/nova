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
    @State private var summary = ""
    @State private var isLoading = false
    @State private var currentPageTitle = ""
    @State private var currentPageURL = ""
    @State private var showSettings = false
    @State private var errorMessage: String?
    @State private var copiedToClipboard = false
    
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
                    } else if !summary.isEmpty {
                        summaryView
                    }
                    
                    if let error = errorMessage {
                        errorView(error)
                    }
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
    
    var summaryView: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Summary")
                    .font(.system(size: 13, weight: .semibold))
                
                Spacer()
                
                Button(action: copySummary) {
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
            
            Text(summary)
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
        summary = ""
        
        #if os(iOS)
        // For iOS extensions, provide a placeholder implementation
        DispatchQueue.main.async {
            self.summary = "Summary generation on iOS. In a full implementation, this would communicate with the extension context."
            self.isLoading = false
        }
        #else
        // macOS implementation
        SFSafariApplication.getActiveWindow { window in
            window?.getActiveTab { tab in
                tab?.getActivePage { page in
                    page?.dispatchMessageToScript(withName: "getPageContent", userInfo: nil)
                    
                    // For now, since we can't get the response directly, just show a message
                    DispatchQueue.main.async {
                        self.summary = "Summary generation started. The content will be processed."
                        self.isLoading = false
                    }
                    
                    /*
                    // Original code that needs updating for new Safari extension API
                    guard let content = response as? [String: Any],
                              let pageContent = content["content"] as? String else {
                            DispatchQueue.main.async {
                                self.errorMessage = "Could not extract page content"
                                self.isLoading = false
                            }
                            return
                        }
                        
                        Task {
                            do {
                                let pageSummary = try await apiService.summarize(
                                    pageContent,
                                    title: currentPageTitle,
                                    url: currentPageURL
                                )
                                
                                await MainActor.run {
                                    self.summary = pageSummary.summary
                                    self.isLoading = false
                                    StorageService.shared.saveSummary(pageSummary)
                                }
                            } catch {
                                await MainActor.run {
                                    self.errorMessage = error.localizedDescription
                                    self.isLoading = false
                                }
                            }
                        }
                    }
                    */
                }
            }
        }
        #endif
    }
    
    func copySummary() {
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