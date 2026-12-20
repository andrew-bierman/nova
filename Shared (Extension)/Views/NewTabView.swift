import SwiftUI

struct NewTabView: View {
    @StateObject private var apiService = APIService.shared
    @State private var searchQuery = ""
    @State private var searchResults: [SearchResult] = []
    @State private var recentSearches: [String] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    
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
                    
                    VStack(spacing: 16) {
                        HStack(spacing: 8) {
                            Image(systemName: "sparkle")
                                .font(.system(size: 32, weight: .light))
                                .foregroundColor(.white.opacity(0.9))
                            Text("Nova")
                                .font(.system(size: 48, weight: .light, design: .rounded))
                                .foregroundColor(.white)
                        }
                        
                        Text("Your AI-powered browsing companion")
                            .font(.system(size: 14))
                            .foregroundColor(.white.opacity(0.6))
                    }
                    
                    VStack(spacing: 20) {
                        SearchBar(text: $searchQuery, onSearch: performSearch)
                            .frame(maxWidth: 600)
                        
                        if !recentSearches.isEmpty && searchResults.isEmpty {
                            RecentSearchesView(searches: recentSearches) { query in
                                searchQuery = query
                                performSearch()
                            }
                        }
                    }
                    
                    if isLoading {
                        ProgressView()
                            .progressViewStyle(CircularProgressViewStyle(tint: .white))
                            .scaleEffect(1.2)
                            .padding()
                    }
                    
                    if !searchResults.isEmpty {
                        SearchResultsView(results: searchResults)
                            .frame(maxWidth: 800)
                            .transition(.opacity.combined(with: .move(edge: .top)))
                    }
                    
                    if let error = errorMessage {
                        Text(error)
                            .foregroundColor(.red)
                            .padding()
                            .background(Color.red.opacity(0.1))
                            .cornerRadius(8)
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
    }
    
    func performSearch() {
        guard !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        
        isLoading = true
        errorMessage = nil
        
        Task {
            do {
                let result = try await apiService.search(searchQuery)
                await MainActor.run {
                    searchResults = [result]
                    StorageService.shared.saveSearch(searchQuery)
                    recentSearches = StorageService.shared.getSearchHistory()
                    isLoading = false
                }
            } catch {
                await MainActor.run {
                    errorMessage = error.localizedDescription
                    isLoading = false
                }
            }
        }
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
            
            TextField("Ask Nova anything...", text: $text)
                .textFieldStyle(PlainTextFieldStyle())
                .font(.system(size: 16))
                .focused($isFocused)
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
    let onSelect: (String) -> Void
    
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Recent Searches")
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(.white.opacity(0.6))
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
                                .foregroundColor(.white.opacity(0.9))
                                .cornerRadius(20)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 20)
                                        .stroke(Color.white.opacity(0.2), lineWidth: 1)
                                )
                        }
                        .buttonStyle(PlainButtonStyle())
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
    
    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                ForEach(results) { result in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(result.answer)
                            .font(.system(size: 15))
                            .foregroundColor(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                        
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
                                            Text(source.title)
                                                .font(.system(size: 12))
                                                .lineLimit(1)
                                        }
                                        .foregroundColor(.blue)
                                    }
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
}

extension View {
    func hoverEffect() -> some View {
        #if os(iOS)
        // iOS doesn't support NSCursor, so we use a scale effect instead for feedback
        self.scaleEffect(1.02)
        #else
        // macOS implementation
        self.onHover { isHovered in
            if isHovered {
                NSCursor.pointingHand.push()
            } else {
                NSCursor.pop()
            }
        }
        #endif
    }
}