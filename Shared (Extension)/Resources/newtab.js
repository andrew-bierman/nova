// Nova - AI-Powered New Tab
class NovaApp {
    constructor() {
        this.searchHistory = [];
        this.isLoading = false;
        this.searchMode = 'smart'; // 'smart', 'ai', 'web'
        this.collections = [];
        this.init();
    }

    async init() {
        await this.loadData();
        this.render();
        this.attachEventListeners();
        this.checkAPIKey();
    }

    async loadData() {
        try {
            const data = await browser.storage.local.get(['searchHistory', 'collections', 'searchMode']);
            this.searchHistory = data.searchHistory || [];
            this.collections = data.collections || this.getDefaultCollections();
            this.searchMode = data.searchMode || 'smart';
        } catch (error) {
            console.log('Using default data');
            this.collections = this.getDefaultCollections();
        }
    }

    getDefaultCollections() {
        return [
            { id: 1, name: 'Research', icon: '🔬', count: 0, queries: [] },
            { id: 2, name: 'Work', icon: '💼', count: 0, queries: [] },
            { id: 3, name: 'Learning', icon: '📚', count: 0, queries: [] },
            { id: 4, name: 'Personal', icon: '🏠', count: 0, queries: [] }
        ];
    }

    render() {
        const app = document.getElementById('nova-app');
        app.innerHTML = `
            <header class="header">
                <div class="logo">
                    <svg class="logo-icon" viewBox="0 0 24 24" fill="none">
                        <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="currentColor"/>
                        <path d="M18 16L18.75 18.25L21 19L18.75 19.75L18 22L17.25 19.75L15 19L17.25 18.25L18 16Z" fill="currentColor" opacity="0.7"/>
                        <path d="M6 16L6.75 18.25L9 19L6.75 19.75L6 22L5.25 19.75L3 19L5.25 18.25L6 16Z" fill="currentColor" opacity="0.7"/>
                    </svg>
                    <span class="logo-text">Nova</span>
                </div>
                <p class="tagline">AI-powered search at your fingertips</p>
            </header>

            <section class="search-section">
                <div class="search-container">
                    <div class="search-wrapper">
                        <div class="search-input-group">
                            <svg class="search-icon" viewBox="0 0 20 20" fill="currentColor">
                                <path fill-rule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clip-rule="evenodd"/>
                            </svg>
                            <input 
                                type="text" 
                                class="search-input" 
                                id="searchInput" 
                                placeholder="Search with AI or the web..."
                                autocomplete="off"
                                autofocus
                            >
                            <button class="search-mode-toggle ${this.searchMode === 'ai' ? 'active' : ''}" id="searchModeToggle">
                                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                                    <path d="M8 2L9 5L12 6L9 7L8 10L7 7L4 6L7 5L8 2Z"/>
                                </svg>
                                <span>${this.getSearchModeLabel()}</span>
                            </button>
                        </div>
                    </div>
                </div>
                
                <div class="quick-actions" id="quickActions">
                    ${this.renderQuickActions()}
                </div>
            </section>

            ${this.renderCollections()}

            <div id="loadingContainer" class="loading-container" style="display: none;">
                <div class="loading-spinner"></div>
                <p class="loading-text">Searching...</p>
            </div>
            
            <div id="resultsSection" class="results-section"></div>
        `;
    }

    renderQuickActions() {
        const recentSearches = this.searchHistory.slice(0, 5);
        if (recentSearches.length === 0) {
            return `
                <button class="quick-action" data-query="What's the weather today?">Weather</button>
                <button class="quick-action" data-query="Latest tech news">Tech News</button>
                <button class="quick-action" data-query="Stock market today">Stocks</button>
                <button class="quick-action" data-query="Top stories">Headlines</button>
            `;
        }
        
        return recentSearches.map(search => 
            `<button class="quick-action" data-query="${this.escapeHtml(search)}">${this.escapeHtml(this.truncate(search, 20))}</button>`
        ).join('');
    }

    renderCollections() {
        if (this.collections.length === 0) return '';
        
        return `
            <section class="collections-section">
                <div class="section-header">
                    <h2 class="section-title">Collections</h2>
                    <a href="#" class="section-action" id="manageCollections">Manage</a>
                </div>
                <div class="collections-grid">
                    ${this.collections.map(collection => `
                        <div class="collection-card" data-collection-id="${collection.id}">
                            <div class="collection-header">
                                <div class="collection-icon">${collection.icon}</div>
                                <div class="collection-info">
                                    <div class="collection-name">${this.escapeHtml(collection.name)}</div>
                                    <div class="collection-count">${collection.count} searches</div>
                                </div>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </section>
        `;
    }

    attachEventListeners() {
        const searchInput = document.getElementById('searchInput');
        const searchModeToggle = document.getElementById('searchModeToggle');
        
        searchInput?.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !this.isLoading) {
                this.performSearch(e.target.value);
            }
        });

        searchInput?.addEventListener('input', (e) => {
            this.handleSearchInput(e.target.value);
        });

        searchModeToggle?.addEventListener('click', () => {
            this.toggleSearchMode();
        });

        document.querySelectorAll('.quick-action').forEach(button => {
            button.addEventListener('click', (e) => {
                const query = e.currentTarget.dataset.query;
                document.getElementById('searchInput').value = query;
                this.performSearch(query);
            });
        });

        document.querySelectorAll('.collection-card').forEach(card => {
            card.addEventListener('click', (e) => {
                const collectionId = e.currentTarget.dataset.collectionId;
                this.openCollection(collectionId);
            });
        });
    }

    toggleSearchMode() {
        const modes = ['smart', 'ai', 'web'];
        const currentIndex = modes.indexOf(this.searchMode);
        this.searchMode = modes[(currentIndex + 1) % modes.length];
        
        browser.storage.local.set({ searchMode: this.searchMode });
        
        const toggle = document.getElementById('searchModeToggle');
        toggle.classList.toggle('active', this.searchMode === 'ai');
        toggle.querySelector('span').textContent = this.getSearchModeLabel();
        
        const input = document.getElementById('searchInput');
        input.placeholder = this.getSearchPlaceholder();
    }

    getSearchModeLabel() {
        switch(this.searchMode) {
            case 'ai': return 'AI';
            case 'web': return 'Web';
            default: return 'Smart';
        }
    }

    getSearchPlaceholder() {
        switch(this.searchMode) {
            case 'ai': return 'Ask AI anything...';
            case 'web': return 'Search the web...';
            default: return 'Search with AI or the web...';
        }
    }

    handleSearchInput(query) {
        // Could implement live suggestions here
        if (query.length > 2) {
            // Show suggestions
        }
    }

    async performSearch(query) {
        if (!query.trim() || this.isLoading) return;
        
        this.isLoading = true;
        this.showLoading();
        
        try {
            // Determine search type
            const searchType = this.determineSearchType(query);
            
            if (searchType === 'web') {
                // Route to regular web search
                this.performWebSearch(query);
            } else {
                // Use AI search
                await this.performAISearch(query);
            }
            
            // Save to history
            this.saveToHistory(query);
        } catch (error) {
            this.showError(error.message);
        } finally {
            this.isLoading = false;
            this.hideLoading();
        }
    }

    determineSearchType(query) {
        // Smart routing logic
        if (this.searchMode === 'web') return 'web';
        if (this.searchMode === 'ai') return 'ai';
        
        // Smart mode: detect intent
        const webIndicators = [
            /^(http|https|www\.)/i,
            /\.(com|org|net|edu|gov|io)/i,
            /^go to /i,
            /^navigate to /i,
            /^open /i
        ];
        
        const isWebQuery = webIndicators.some(pattern => pattern.test(query));
        
        // Check if it's a direct URL or navigation request
        if (isWebQuery) {
            return 'web';
        }
        
        // Default to AI for questions and general queries
        return 'ai';
    }

    performWebSearch(query) {
        // Check if it's a URL
        if (/^(https?:\/\/|www\.)/.test(query)) {
            let url = query;
            if (!url.startsWith('http')) {
                url = 'https://' + url;
            }
            window.location.href = url;
        } else {
            // Use default search engine
            const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
            window.location.href = searchUrl;
        }
    }

    async performAISearch(query) {
        const apiKey = await this.getAPIKey();
        if (!apiKey) {
            this.showAPIKeyPrompt();
            return;
        }
        
        try {
            const response = await fetch('https://api.perplexity.ai/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: 'sonar',
                    messages: [
                        { role: 'user', content: query }
                    ],
                    temperature: 0.2,
                    top_p: 0.9,
                    max_tokens: 1024
                })
            });
            
            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`API request failed: ${response.status}`);
            }
            
            const data = await response.json();
            
            if (!data.choices || !data.choices[0] || !data.choices[0].message) {
                throw new Error('Invalid API response format');
            }
            
            const answer = data.choices[0].message.content;
            const sources = data.citations || data.search_results || [];
            
            this.displayResults(query, answer, sources);
            
            // Generate follow-up suggestions
            this.generateCopilotSuggestions(query, answer);
            
        } catch (error) {
            console.error('AI Search error:', error);
            throw error;
        }
    }

    displayResults(query, answer, sources) {
        const resultsSection = document.getElementById('resultsSection');
        
        resultsSection.innerHTML = `
            <div class="result-card">
                <div class="result-content">${this.formatAnswer(answer)}</div>
                
                ${sources.length > 0 ? `
                    <div class="sources-section">
                        <div class="sources-header">
                            <span class="sources-label">Sources</span>
                        </div>
                        <div class="source-cards">
                            ${sources.map(source => this.renderSourceCard(source)).join('')}
                        </div>
                    </div>
                ` : ''}
                
                <div id="copilotSection"></div>
            </div>
        `;
    }

    renderSourceCard(source) {
        if (typeof source === 'string') {
            const domain = this.extractDomain(source);
            return `
                <a href="${source}" target="_blank" class="source-card">
                    <img src="https://www.google.com/s2/favicons?domain=${domain}&sz=32" class="source-icon" alt="">
                    <div class="source-title">${domain}</div>
                    <div class="source-domain">${this.truncate(source, 30)}</div>
                </a>
            `;
        }
        
        return `
            <a href="${source.url || '#'}" target="_blank" class="source-card">
                <img src="https://www.google.com/s2/favicons?domain=${this.extractDomain(source.url)}&sz=32" class="source-icon" alt="">
                <div class="source-title">${this.escapeHtml(source.title || 'Source')}</div>
                <div class="source-domain">${this.extractDomain(source.url)}</div>
            </a>
        `;
    }

    generateCopilotSuggestions(query, answer) {
        // Generate smart follow-up questions
        const suggestions = [
            "Tell me more",
            "Explain in simple terms",
            "What are the alternatives?",
            "Show examples"
        ];
        
        const copilotSection = document.getElementById('copilotSection');
        if (copilotSection) {
            copilotSection.innerHTML = `
                <div class="copilot-section">
                    <div class="copilot-header">
                        <svg class="copilot-icon" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M10 2L11 5L14 6L11 7L10 10L9 7L6 6L9 5L10 2Z"/>
                        </svg>
                        <span class="copilot-label">Follow-up</span>
                    </div>
                    <div class="copilot-suggestions">
                        ${suggestions.map(s => `
                            <button class="copilot-suggestion" data-suggestion="${this.escapeHtml(s)}">
                                ${this.escapeHtml(s)}
                            </button>
                        `).join('')}
                    </div>
                </div>
            `;
            
            // Attach listeners to suggestions
            document.querySelectorAll('.copilot-suggestion').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const suggestion = e.currentTarget.dataset.suggestion;
                    const newQuery = `${query} - ${suggestion}`;
                    document.getElementById('searchInput').value = newQuery;
                    this.performSearch(newQuery);
                });
            });
        }
    }

    async getAPIKey() {
        const result = await browser.storage.local.get(['perplexityAPIKey']);
        return result.perplexityAPIKey;
    }

    async checkAPIKey() {
        const apiKey = await this.getAPIKey();
        if (!apiKey) {
            this.showAPIKeyPrompt();
        }
    }

    showAPIKeyPrompt() {
        const promptHTML = `
            <div class="api-key-prompt">
                <div class="prompt-content">
                    <svg viewBox="0 0 24 24" fill="none" class="logo-icon" style="width: 48px; height: 48px; margin-bottom: 20px;">
                        <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="currentColor"/>
                    </svg>
                    <h2>Welcome to Nova</h2>
                    <p>Enter your Perplexity API key to enable AI search</p>
                    <div class="api-key-form">
                        <input type="password" id="apiKeyInput" placeholder="Enter your Perplexity API key" />
                        <button id="saveApiKeyBtn" class="save-key-btn">Save & Start</button>
                    </div>
                    <a href="https://www.perplexity.ai/settings/api" target="_blank" class="get-key-link">
                        Get your API key →
                    </a>
                </div>
            </div>
        `;
        
        const promptDiv = document.createElement('div');
        promptDiv.innerHTML = promptHTML;
        document.body.appendChild(promptDiv.firstElementChild);
        
        document.getElementById('saveApiKeyBtn').addEventListener('click', async () => {
            const apiKey = document.getElementById('apiKeyInput').value;
            if (apiKey) {
                await browser.storage.local.set({ perplexityAPIKey: apiKey });
                location.reload();
            }
        });
        
        document.getElementById('apiKeyInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                document.getElementById('saveApiKeyBtn').click();
            }
        });
    }

    saveToHistory(query) {
        const index = this.searchHistory.indexOf(query);
        if (index > -1) {
            this.searchHistory.splice(index, 1);
        }
        this.searchHistory.unshift(query);
        this.searchHistory = this.searchHistory.slice(0, 10);
        
        browser.storage.local.set({ searchHistory: this.searchHistory });
    }

    showLoading() {
        document.getElementById('loadingContainer').style.display = 'block';
        document.getElementById('resultsSection').innerHTML = '';
    }

    hideLoading() {
        document.getElementById('loadingContainer').style.display = 'none';
    }

    showError(message) {
        const resultsSection = document.getElementById('resultsSection');
        resultsSection.innerHTML = `
            <div class="result-card">
                <div style="color: var(--text-secondary); text-align: center; padding: 20px;">
                    <p style="margin-bottom: 10px;">⚠️ ${this.escapeHtml(message)}</p>
                    <button class="quick-action" onclick="location.reload()">Try Again</button>
                </div>
            </div>
        `;
    }

    formatAnswer(text) {
        // Convert markdown-style formatting to HTML
        return text
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.*?)\*/g, '<em>$1</em>')
            .replace(/\n\n/g, '</p><p>')
            .replace(/^/, '<p>')
            .replace(/$/, '</p>');
    }

    extractDomain(url) {
        try {
            const u = new URL(url);
            return u.hostname.replace('www.', '');
        } catch {
            return url;
        }
    }

    truncate(str, length) {
        if (str.length <= length) return str;
        return str.substring(0, length) + '...';
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    openCollection(collectionId) {
        // Implementation for opening a collection
        console.log('Opening collection:', collectionId);
    }
}

// Initialize the app
document.addEventListener('DOMContentLoaded', () => {
    new NovaApp();
});