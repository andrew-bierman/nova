import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

private func newTabMarkdownText(_ text: String) -> Text {
    if let attributed = try? AttributedString(
        markdown: text,
        options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    ) {
        return Text(attributed)
    }
    return Text(text)
}

struct NewTabView: View {
    @StateObject private var apiService = APIService.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var searchQuery = ""
    @State private var searchResults: [SearchResult] = []
    @State private var recentSearches: [String] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var searchTask: Task<Void, Never>?
    @State private var searchGeneration = 0

    private var filteredRecentSearches: [String] {
        ExtensionSearchFilter.filterRecentSearches(recentSearches, matching: searchQuery)
    }

    var body: some View {
        ZStack {
            LinearGradient(
                gradient: Gradient(colors: [
                    Color(red: 0.05, green: 0.05, blue: 0.15),
                    Color(red: 0.1, green: 0.1, blue: 0.2)
                ]),
                startPoint: .top,
                endPoint: .bottom
            )
            .ignoresSafeArea()

            ScrollView {
                VStack(spacing: 32) {
                    Spacer()

                    VStack(spacing: 12) {
                        HStack(spacing: 8) {
                            Image(systemName: "sparkle")
                                .font(.system(size: 32, weight: .light))
                                .foregroundColor(.white.opacity(0.9))
                                .accessibilityHidden(true)
                            Text("Nova")
                                .font(.system(size: 48, weight: .light, design: .rounded))
                                .foregroundColor(.white)
                        }

                        Text("Your AI-powered browsing companion")
                            .font(.system(size: 14))
                            .foregroundColor(.white.opacity(0.72))

                        providerBadge
                    }

                    VStack(spacing: 20) {
                        SearchBar(text: $searchQuery, onSearch: performSearch)
                            .frame(maxWidth: 600)

                        if !filteredRecentSearches.isEmpty && searchResults.isEmpty {
                            RecentSearchesView(
                                searches: filteredRecentSearches,
                                isFiltered: !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            ) { query in
                                searchQuery = query
                                performSearch()
                            }
                            .frame(maxWidth: 600)
                        }
                    }

                    if isLoading {
                        VStack(spacing: 12) {
                            ProgressView()
                                .progressViewStyle(CircularProgressViewStyle(tint: .white))
                                .scaleEffect(1.2)
                            Text("Searching with \(apiService.provider.displayName)...")
                                .font(.system(size: 13))
                                .foregroundColor(.white.opacity(0.8))
                            Button("Cancel") {
                                cancelSearch()
                            }
                            .buttonStyle(.bordered)
                            .tint(.white)
                            .accessibilityLabel("Cancel search")
                        }
                        .padding()
                    }

                    if !searchResults.isEmpty {
                        SearchResultsView(results: searchResults)
                            .frame(maxWidth: 800)
                            .transition(reduceMotion ? .identity : .opacity.combined(with: .move(edge: .top)))
                    }

                    if let error = errorMessage {
                        HStack(spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundColor(.red)
                                .accessibilityHidden(true)
                            Text(error)
                                .foregroundColor(.red)
                        }
                        .padding()
                        .background(Color.red.opacity(0.14))
                        .cornerRadius(8)
                        .accessibilityElement(children: .combine)
                    }

                    Spacer()
                }
                .frame(maxWidth: .infinity)
                .padding()
            }
        }
        .onAppear {
            recentSearches = StorageService.shared.getSearchHistory()
        }
        .onDisappear {
            searchTask?.cancel()
        }
    }

    private var providerBadge: some View {
        let modelLabel = apiService.effectiveModelDisplay
        let badgeText = modelLabel.isEmpty
            ? apiService.provider.displayName
            : "\(apiService.provider.displayName) · \(modelLabel)"

        return HStack(spacing: 6) {
            Circle()
                .fill(apiService.apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Color.orange : Color.green)
                .frame(width: 7, height: 7)
                .accessibilityHidden(true)
            Text(badgeText)
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(.white.opacity(0.88))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
        .background(Color.white.opacity(0.12))
        .cornerRadius(16)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Active AI provider: \(badgeText)")
    }

    func performSearch() {
        let trimmed = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        searchTask?.cancel()
        searchGeneration += 1
        let generation = searchGeneration

        isLoading = true
        errorMessage = nil

        searchTask = Task {
            do {
                let result = try await apiService.search(trimmed)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    guard searchGeneration == generation else { return }
                    searchResults = [result]
                    StorageService.shared.saveSearch(trimmed)
                    recentSearches = StorageService.shared.getSearchHistory()
                    isLoading = false
                }
            } catch {
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    guard searchGeneration == generation else { return }
                    errorMessage = error.localizedDescription
                    isLoading = false
                }
            }
        }
    }

    func cancelSearch() {
        searchTask?.cancel()
        searchTask = nil
        searchGeneration += 1
        isLoading = false
    }
}

struct SearchBar: View {
    @Binding var text: String
    let onSearch: () -> Void
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack {
            Image(systemName: "magnifyingglass")
                .foregroundColor(.gray)
                .padding(.leading, 12)
                .accessibilityHidden(true)

            TextField("Ask Nova anything...", text: $text)
                .textFieldStyle(PlainTextFieldStyle())
                .font(.system(size: 16))
                .focused($isFocused)
                .accessibilityLabel("Ask Nova")
                .onSubmit {
                    onSearch()
                }

            if !text.isEmpty {
                Button(action: {
                    text = ""
                }) {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundColor(.gray)
                }
                .buttonStyle(PlainButtonStyle())
                .padding(.trailing, 8)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.vertical, 12)
        .background(Color.white.opacity(0.95))
        .cornerRadius(12)
        .shadow(color: .black.opacity(0.1), radius: 10, x: 0, y: 4)
        .onAppear {
            isFocused = true
        }
    }
}

struct RecentSearchesView: View {
    let searches: [String]
    var isFiltered: Bool = false
    let onSelect: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(isFiltered ? "Matching Recent Searches" : "Recent Searches")
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(.white.opacity(0.7))
                .padding(.horizontal, 4)

            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(searches, id: \.self) { search in
                        Button(action: {
                            onSelect(search)
                        }) {
                            Text(search)
                                .font(.system(size: 14))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.1))
                                .foregroundColor(.white.opacity(0.92))
                                .cornerRadius(20)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 20)
                                        .stroke(Color.white.opacity(0.22), lineWidth: 1)
                                )
                        }
                        .buttonStyle(PlainButtonStyle())
                        .accessibilityLabel("Search again for \(search)")
                        .hoverEffect()
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
    }
}

struct SearchResultsView: View {
    let results: [SearchResult]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var copiedResultID: UUID?

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ForEach(results) { result in
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(alignment: .center, spacing: 8) {
                            Text(result.query)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(.primary)
                                .lineLimit(2)

                            Spacer()

                            if !result.readingTimeLabel.isEmpty {
                                Text(result.readingTimeLabel)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundColor(.secondary)
                            }

                            Button(action: { copyAnswer(result) }) {
                                HStack(spacing: 4) {
                                    Image(systemName: copiedResultID == result.id ? "checkmark" : "doc.on.doc")
                                        .font(.system(size: 11))
                                    Text(copiedResultID == result.id ? "Copied!" : "Copy")
                                        .font(.system(size: 11, weight: .medium))
                                }
                                .foregroundColor(copiedResultID == result.id ? .green : .accentColor)
                            }
                            .buttonStyle(PlainButtonStyle())
                            .accessibilityLabel(copiedResultID == result.id ? "Answer copied" : "Copy answer")
                        }

                        newTabMarkdownText(result.answer)
                            .font(.system(size: 15))
                            .foregroundColor(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                            .textSelection(.enabled)

                        if !result.sources.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Sources")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundColor(.secondary)

                                ForEach(result.sources) { source in
                                    Link(destination: source.url) {
                                        HStack {
                                            Image(systemName: "link.circle.fill")
                                                .font(.system(size: 12))
                                                .accessibilityHidden(true)
                                            Text(source.title)
                                                .font(.system(size: 12))
                                                .lineLimit(1)
                                        }
                                        .foregroundColor(.blue)
                                    }
                                    .accessibilityLabel("Open source \(source.title)")
                                }
                            }
                        }

                        Text(result.timestamp, style: .relative)
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }
                    .padding()
                    .background(Color.white.opacity(0.95))
                    .cornerRadius(12)
                    .shadow(color: .black.opacity(0.05), radius: 5, x: 0, y: 2)
                }
            }
        }
    }

    private func copyAnswer(_ result: SearchResult) {
        let text = result.markdownText
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif

        if reduceMotion {
            copiedResultID = result.id
        } else {
            withAnimation { copiedResultID = result.id }
        }

        let targetID = result.id
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            guard copiedResultID == targetID else { return }
            if reduceMotion {
                copiedResultID = nil
            } else {
                withAnimation { copiedResultID = nil }
            }
        }
    }
}

private struct SafePointerHoverModifier: ViewModifier {
    #if os(macOS)
    @State private var isPushed = false
    #endif

    func body(content: Content) -> some View {
        #if os(macOS)
        content
            .onHover { hovering in
                if hovering && !isPushed {
                    NSCursor.pointingHand.push()
                    isPushed = true
                } else if !hovering && isPushed {
                    NSCursor.pop()
                    isPushed = false
                }
            }
            .onDisappear {
                if isPushed {
                    NSCursor.pop()
                    isPushed = false
                }
            }
        #else
        content
        #endif
    }
}

extension View {
    func hoverEffect() -> some View {
        modifier(SafePointerHoverModifier())
    }
}
