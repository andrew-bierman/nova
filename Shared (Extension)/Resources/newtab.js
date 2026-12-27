import { AI_PROVIDERS, DEFAULT_AI_PROVIDER, NovaSearch, NovaStorage, isSafeHttpUrl } from './nova-shared.js';

// Nova - AI-Powered New Tab with Safari-style Interface

/**
 * @typedef {import('./nova-shared.js').SearchResult} SearchResult
 * @typedef {import('./nova-shared.js').AISearchResult} AISearchResult
 * @typedef {import('./nova-shared.js').Favorite} Favorite
 * @typedef {import('./nova-shared.js').Collection} Collection
 * @typedef {import('./nova-shared.js').VisitedSite} VisitedSite
 */

/** @class NovaApp - Main application class for the new tab page */
export class NovaApp {
    constructor() {
        /** @type {string[]} Recent search queries */
        this.searchHistory = [];
        /** @type {boolean} Loading state indicator */
        this.isLoading = false;
        /** @type {'smart'|'ai'|'web'} Current search mode */
        this.searchMode = 'smart';
        /** @type {Collection[]} User's collections */
        this.collections = [];
        /** @type {Favorite[]} User's favorite sites */
        this.favorites = [];
        /** @type {VisitedSite[]} Frequently visited sites */
        this.frequentlyVisited = [];
        /** @type {number|null} Currently active collection ID */
        this.currentCollection = null;
        
        // Initialize shared utilities
        /** @type {NovaSearch} Search utility instance */
        this.search = new NovaSearch();
        /** @type {NovaStorage} Storage utility instance */
        this.storage = new NovaStorage();
        
        this.init();
    }

    /**
     * Initializes the application
     * @returns {Promise<void>}
     */
    async init() {
        await this.loadData();
        this.render();
        this.attachEventListeners();
        this.checkAPIKey();
    }

    /**
     * Loads data from browser storage
     * @returns {Promise<void>}
     */
    async loadData() {
        try {
            const data = await browser.storage.local.get([
                'searchHistory',
                'searchMode'
            ]);

            this.searchHistory = data.searchHistory || [];
            this.searchMode = data.searchMode || 'smart';
            this.apiKey = await this.getAPIKey();
            
            // Load from shared storage
            this.collections = await this.storage.getCollections();
            this.favorites = await this.storage.getFavorites();
            this.frequentlyVisited = await this.storage.getFrequentlyVisited();
        } catch (error) {
            console.log('Using default data:', error);
            this.collections = this.storage.getDefaultCollections();
            this.favorites = this.storage.getDefaultFavorites();
        }
    }

    /**
     * Renders the main application UI
     * @returns {void}
     */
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
                                placeholder="${this.escapeHtml(this.getSearchPlaceholder())}"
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

            <div id="loadingContainer" class="loading-container" style="display: none;">
                <div class="loading-spinner"></div>
                <p class="loading-text">Searching...</p>
            </div>
            
            <div id="resultsSection" class="results-section"></div>

            ${this.renderFavorites()}
            ${this.renderFrequentlyVisited()}
            ${this.renderCollections()}
            
            <div id="collectionModal" class="modal" style="display: none;">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2 id="collectionTitle">Collection</h2>
                        <button class="modal-close" id="closeCollectionBtn">×</button>
                    </div>
                    <div id="collectionContent" class="modal-body"></div>
                </div>
            </div>
        `;
        
        // Store reference for modal access
        window.app = this;
    }

    /**
     * Renders the favorites section
     * @returns {string} HTML string for favorites
     */
    renderFavorites() {
        return `
            <section class="favorites-section">
                <div class="section-header">
                    <h2 class="section-title">Favorites</h2>
                    ${this.favorites.length > 0 ? '<button class="section-action" id="editFavorites">Edit</button>' : ''}
                </div>
                <div class="favorites-grid">
                    ${this.favorites.slice(0, 12).map(fav => {
                        const safeHref = this.safeUrl(fav.url);
                        const domain = this.extractDomain(safeHref);
                        const title = fav.title || domain;
                        return `
                        <a href="${this.escapeHtml(safeHref)}" class="favorite-item" data-id="${this.escapeHtml(fav.id)}">
                            <div class="favorite-icon">
                                ${fav.icon ? 
                                    `<span class="emoji-icon">${this.escapeHtml(fav.icon)}</span>` : 
                                    `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64" alt="${this.escapeHtml(title)}">`
                                }
                            </div>
                            <div class="favorite-title">${this.escapeHtml(title)}</div>
                        </a>
                    `;
                    }).join('')}
                    <button class="favorite-item add-favorite" id="addFavorite">
                        <div class="favorite-icon">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" opacity="0.3">
                                <path d="M12 4v16m8-8H4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                            </svg>
                        </div>
                        <div class="favorite-title">Add</div>
                    </button>
                </div>
            </section>
        `;
    }

    /**
     * Renders the frequently visited section
     * @returns {string} HTML string for frequently visited sites
     */
    renderFrequentlyVisited() {
        if (this.frequentlyVisited.length === 0) return '';
        
        const topSites = this.frequentlyVisited.slice(0, 6);
        
        return `
            <section class="frequently-visited-section">
                <div class="section-header">
                    <h2 class="section-title">Frequently Visited</h2>
                </div>
                <div class="site-preview-grid">
                    ${topSites.map(site => {
                        const safeHref = this.safeUrl(site.url);
                        const domain = this.extractDomain(safeHref);
                        const title = site.title || domain;
                        const fallbackInitial = (title.trim().charAt(0) || '?').toUpperCase();
                        return `
                        <a href="${this.escapeHtml(safeHref)}" class="site-preview" data-url="${this.escapeHtml(safeHref)}">
                            <div class="site-preview-image">
                                <img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128" 
                                     alt="${this.escapeHtml(title)}">
                                <div class="site-preview-fallback">${this.escapeHtml(fallbackInitial)}</div>
                            </div>
                            <div class="site-preview-title">${this.escapeHtml(title)}</div>
                            <div class="site-preview-url">${this.escapeHtml(domain)}</div>
                        </a>
                    `;
                    }).join('')}
                </div>
            </section>
        `;
    }

    /**
     * Renders the collections section
     * @returns {string} HTML string for collections
     */
    renderCollections() {
        return `
            <section class="collections-section">
                <div class="section-header">
                    <h2 class="section-title">Collections</h2>
                    <button class="section-action" id="manageCollections">Manage</button>
                </div>
                <div class="collections-grid">
                    ${this.collections.map(collection => `
                        <div class="collection-card" data-collection-id="${this.escapeHtml(collection.id)}">
                            <div class="collection-header">
                                <div class="collection-icon">${this.escapeHtml(collection.icon)}</div>
                                <div class="collection-info">
                                    <div class="collection-name">${this.escapeHtml(collection.name)}</div>
                                    <div class="collection-count">${Number(collection.count) || 0} items</div>
                                </div>
                            </div>
                        </div>
                    `).join('')}
                    <div class="collection-card add-collection" id="addCollection">
                        <div class="collection-header">
                            <div class="collection-icon">+</div>
                            <div class="collection-info">
                                <div class="collection-name">New Collection</div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        `;
    }

    /**
     * Renders quick action buttons
     * @returns {string} HTML string for quick actions
     */
    renderQuickActions() {
        const suggestions = [
            "What's the weather today?",
            "Latest tech news",
            "Stock market update",
            "Top headlines"
        ];
        
        const recentOrSuggestions = this.searchHistory.length > 0 
            ? this.searchHistory.slice(0, 4)
            : suggestions;
        
        return recentOrSuggestions.map(item => 
            `<button class="quick-action" data-query="${this.escapeHtml(item)}">${this.escapeHtml(this.truncate(item, 25))}</button>`
        ).join('');
    }

    /**
     * Attaches event listeners to DOM elements
     * @returns {void}
     */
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

        // Quick actions
        document.querySelectorAll('.quick-action').forEach(button => {
            button.addEventListener('click', (e) => {
                const query = e.currentTarget.dataset.query;
                document.getElementById('searchInput').value = query;
                this.performSearch(query);
            });
        });

        // Collections
        document.querySelectorAll('.collection-card:not(.add-collection)').forEach(card => {
            card.addEventListener('click', (e) => {
                const collectionId = parseInt(e.currentTarget.dataset.collectionId);
                this.openCollection(collectionId);
            });
        });

        document.getElementById('addCollection')?.addEventListener('click', () => {
            this.createNewCollection();
        });

        // Favorites
        document.getElementById('editFavorites')?.addEventListener('click', () => {
            this.toggleEditFavorites();
        });

        document.getElementById('addFavorite')?.addEventListener('click', () => {
            this.addNewFavorite();
        });

        // Collection management
        document.getElementById('manageCollections')?.addEventListener('click', () => {
            this.manageCollections();
        });

        // Modal close handlers
        document.getElementById('closeCollectionBtn')?.addEventListener('click', () => {
            this.closeCollectionModal();
        });

        // Close modal on backdrop click
        document.getElementById('collectionModal')?.addEventListener('click', (e) => {
            if (e.target.id === 'collectionModal') {
                this.closeCollectionModal();
            }
        });

        // Hide broken site preview favicons and reveal fallback initial without inline onerror
        document.querySelectorAll('.site-preview-image img').forEach(img => {
            const revealFallback = () => {
                img.style.display = 'none';
                const fallback = img.parentElement?.querySelector('.site-preview-fallback');
                if (fallback) {
                    fallback.style.display = 'block';
                }
            };
            img.addEventListener('error', revealFallback);
            if (img.complete && img.naturalWidth === 0) {
                revealFallback();
            }
        });

        // Track site visits
        document.querySelectorAll('a[href]').forEach(link => {
            link.addEventListener('click', (e) => {
                const url = e.currentTarget.href;
                const title = e.currentTarget.querySelector('.favorite-title')?.textContent || 
                            e.currentTarget.querySelector('.site-preview-title')?.textContent ||
                            this.extractDomain(url);
                this.storage.trackVisit(url, title);
            });
        });
    }

    /**
     * Toggles between search modes (smart/ai/web)
     * @returns {void}
     */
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

    /**
     * Gets the display label for current search mode
     * @returns {string} The search mode label
     */
    getSearchModeLabel() {
        switch(this.searchMode) {
            case 'ai': return 'AI';
            case 'web': return 'Web';
            default: return 'Smart';
        }
    }

    /**
     * Gets the placeholder text for search input
     * @returns {string} The placeholder text
     */
    getSearchPlaceholder() {
        switch(this.searchMode) {
            case 'ai': return 'Ask AI anything...';
            case 'web': return 'Search the web...';
            default: return 'Search or enter website name';
        }
    }

    /**
     * Handles search input changes (for live suggestions)
     * @param {string} query - The current search query
     * @returns {void}
     */
    handleSearchInput(query) {
        // Could implement live suggestions here
    }

    /**
     * Performs a search based on the query
     * @param {string} query - The search query
     * @returns {Promise<void>}
     */
    async performSearch(query) {
        if (!query.trim() || this.isLoading) return;
        
        this.isLoading = true;
        this.showLoading();
        
        try {
            const result = await this.search.performSearch(query, this.searchMode);
            
            if (result.type === 'navigate' || result.type === 'search') {
                if (!isSafeHttpUrl(result.url)) {
                    throw new Error('Blocked unsafe navigation URL');
                }
                window.location.href = result.url;
            } else if (result.type === 'ai') {
                await this.performAISearch(query);
            }
            
            // Save to history
            this.saveToHistory(query);
            
            // Optionally add to current collection
            if (this.currentCollection) {
                await this.storage.addToCollection(this.currentCollection, query);
            }
            
        } catch (error) {
            this.showError(error.message);
        } finally {
            this.isLoading = false;
            this.hideLoading();
        }
    }

    /**
     * Performs an AI search using the configured AI provider
     * @param {string} query - The search query
     * @returns {Promise<void>}
     */
    async performAISearch(query) {
        const config = await this.getProviderConfig();
        if (!config.apiKey) {
            this.showAPIKeyPrompt();
            return;
        }
        
        try {
            const payload = config.provider === DEFAULT_AI_PROVIDER && !config.baseURL && !config.model
                ? config.apiKey
                : config;
            const result = await this.search.performAISearch(query, payload);
            this.displayResults(query, result.answer, result.sources);
            this.generateCopilotSuggestions(query, result.answer);
        } catch (error) {
            console.error('AI Search error:', error);
            throw error;
        }
    }

    /**
     * Displays search results in the UI
     * @param {string} query - The original query
     * @param {string} answer - The AI-generated answer
     * @param {Array<string|{url: string, title: string}>} sources - Source citations
     * @returns {void}
     */
    displayResults(query, answer, sources) {
        const resultsSection = document.getElementById('resultsSection');
        const resultCard = document.createElement('div');
        resultCard.className = 'result-card';

        const header = document.createElement('div');
        header.className = 'result-header';

        const title = document.createElement('h3');
        title.textContent = query;
        header.appendChild(title);

        const addButton = document.createElement('button');
        addButton.className = 'add-to-collection';
        addButton.dataset.query = query;
        addButton.dataset.answer = answer;
        addButton.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M2 2v12h12V4H9V2H2zm7 0v2h5l-5-2z"/>
            </svg>
        `;
        addButton.addEventListener('click', () => {
            this.showCollectionPicker(query, answer);
        });
        header.appendChild(addButton);
        resultCard.appendChild(header);

        const content = document.createElement('div');
        content.className = 'result-content';
        this.formatAnswerToElement(content, answer);
        resultCard.appendChild(content);

        if (sources.length > 0) {
            const sourcesSection = document.createElement('div');
            sourcesSection.className = 'sources-section';

            const sourcesHeader = document.createElement('div');
            sourcesHeader.className = 'sources-header';

            const sourcesLabel = document.createElement('span');
            sourcesLabel.className = 'sources-label';
            sourcesLabel.textContent = 'Sources';
            sourcesHeader.appendChild(sourcesLabel);
            sourcesSection.appendChild(sourcesHeader);

            const sourceCards = document.createElement('div');
            sourceCards.className = 'source-cards';
            sources.forEach(source => {
                sourceCards.appendChild(this.createSourceCardElement(source));
            });
            sourcesSection.appendChild(sourceCards);
            resultCard.appendChild(sourcesSection);
        }

        const copilotSection = document.createElement('div');
        copilotSection.id = 'copilotSection';
        resultCard.appendChild(copilotSection);

        resultsSection.innerHTML = '';
        resultsSection.appendChild(resultCard);
    }

    /**
     * Creates a source card element for citations using safe DOM methods
     * @param {string|{url: string, title?: string}} source - Source information
     * @returns {HTMLElement} Source card element
     */
    createSourceCardElement(source) {
        const link = document.createElement('a');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'source-card';

        let rawUrl, title;
        if (typeof source === 'string') {
            rawUrl = source;
            title = this.extractDomain(source);
        } else {
            rawUrl = source?.url || '#';
            title = source?.title || 'Source';
        }

        const safeHref = this.safeUrl(rawUrl);
        link.href = safeHref;

        const img = document.createElement('img');
        img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(this.extractDomain(safeHref))}&sz=32`;
        img.className = 'source-icon';
        img.alt = '';
        link.appendChild(img);

        const titleDiv = document.createElement('div');
        titleDiv.className = 'source-title';
        titleDiv.textContent = title;
        link.appendChild(titleDiv);

        const domainDiv = document.createElement('div');
        domainDiv.className = 'source-domain';
        domainDiv.textContent = this.truncate(safeHref, 30);
        link.appendChild(domainDiv);

        return link;
    }

    /**
     * Generates follow-up suggestions for a query
     * @param {string} query - The original query
     * @param {string} answer - The AI-generated answer
     * @returns {void}
     */
    generateCopilotSuggestions(query, answer) {
        const suggestions = [
            "Tell me more",
            "Explain in simple terms",
            "What are the alternatives?",
            "Show examples",
            "Compare with competitors",
            "What are the pros and cons?"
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
                        ${suggestions.slice(0, 4).map(s => `
                            <button class="copilot-suggestion" data-suggestion="${this.escapeHtml(s)}">
                                ${this.escapeHtml(s)}
                            </button>
                        `).join('')}
                    </div>
                </div>
            `;
            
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

    /**
     * Opens a collection modal
     * @param {number} collectionId - Collection ID to open
     * @returns {Promise<void>}
     */
    async openCollection(collectionId) {
        const collection = this.collections.find(c => c.id === collectionId);
        if (!collection) return;
        
        this.currentCollection = collectionId;
        
        const modal = document.getElementById('collectionModal');
        const title = document.getElementById('collectionTitle');
        const content = document.getElementById('collectionContent');
        
        title.textContent = `${collection.icon} ${collection.name}`;
        
        if (collection.queries && collection.queries.length > 0) {
            content.innerHTML = `
                <div class="collection-queries">
                    ${collection.queries.map(q => `
                        <div class="query-item">
                            <span class="query-text">${this.escapeHtml(q.text)}</span>
                            <span class="query-date">${new Date(q.timestamp).toLocaleDateString()}</span>
                        </div>
                    `).join('')}
                </div>
            `;
        } else {
            content.innerHTML = `
                <div class="empty-collection">
                    <p>No items in this collection yet.</p>
                    <p>Search queries will be saved here when this collection is active.</p>
                </div>
            `;
        }
        
        modal.style.display = 'flex';
    }

    /**
     * Closes the collection modal
     * @returns {void}
     */
    closeCollectionModal() {
        document.getElementById('collectionModal').style.display = 'none';
        this.currentCollection = null;
    }

    /**
     * Creates a new collection
     * @returns {Promise<void>}
     */
    async createNewCollection() {
        const name = prompt('Collection name:');
        if (!name) return;
        
        const icon = prompt('Choose an emoji icon:', '📁') || '📁';
        
        await this.storage.createCollection(name, icon);
        this.collections = await this.storage.getCollections();
        this.render();
        this.attachEventListeners();
    }

    /**
     * Adds a new favorite site
     * @returns {Promise<void>}
     */
    async addNewFavorite() {
        const rawUrl = prompt('Website URL:');
        if (!rawUrl) return;

        const url = rawUrl.trim();
        if (!isSafeHttpUrl(url)) {
            alert('Please enter a valid http:// or https:// URL.');
            return;
        }

        const title = prompt('Title:', this.extractDomain(url));
        if (!title) return;

        await this.storage.addFavorite({ url, title });
        this.favorites = await this.storage.getFavorites();
        this.render();
        this.attachEventListeners();
    }

    /**
     * Toggles edit mode for favorites
     * @returns {void}
     */
    toggleEditFavorites() {
        const favSection = document.querySelector('.favorites-grid');
        if (!favSection) return;
        
        favSection.classList.toggle('edit-mode');
        
        const editBtn = document.getElementById('editFavorites');
        editBtn.textContent = favSection.classList.contains('edit-mode') ? 'Done' : 'Edit';
        
        // Add delete buttons if in edit mode
        if (favSection.classList.contains('edit-mode')) {
            document.querySelectorAll('.favorite-item[data-id]').forEach(item => {
                if (!item.querySelector('.delete-favorite')) {
                    const deleteBtn = document.createElement('button');
                    deleteBtn.className = 'delete-favorite';
                    deleteBtn.innerHTML = '×';
                    deleteBtn.onclick = async (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const id = parseInt(item.dataset.id);
                        await this.storage.removeFavorite(id);
                        this.favorites = await this.storage.getFavorites();
                        this.render();
                        this.attachEventListeners();
                    };
                    item.appendChild(deleteBtn);
                }
            });
        } else {
            document.querySelectorAll('.delete-favorite').forEach(btn => btn.remove());
        }
    }

    /**
     * Manages collections (shows delete interface)
     * @returns {void}
     */
    manageCollections() {
        const modal = document.getElementById('collectionModal');
        const title = document.getElementById('collectionTitle');
        const content = document.getElementById('collectionContent');

        title.textContent = 'Manage Collections';
        content.innerHTML = '';

        if (this.collections.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-collection';

            const p = document.createElement('p');
            p.textContent = 'No collections yet.';
            empty.appendChild(p);

            const createBtn = document.createElement('button');
            createBtn.className = 'quick-action';
            createBtn.textContent = 'Create First Collection';
            createBtn.addEventListener('click', () => this.createNewCollection());
            empty.appendChild(createBtn);

            content.appendChild(empty);
        } else {
            const list = document.createElement('div');
            list.className = 'collection-queries';

            this.collections.forEach(c => {
                const item = document.createElement('div');
                item.className = 'query-item';

                const header = document.createElement('div');
                header.className = 'collection-header';

                const iconEl = document.createElement('div');
                iconEl.className = 'collection-icon';
                iconEl.textContent = c.icon || '📁';
                header.appendChild(iconEl);

                const info = document.createElement('div');
                info.className = 'collection-info';

                const nameEl = document.createElement('div');
                nameEl.className = 'collection-name';
                nameEl.textContent = c.name || '';
                info.appendChild(nameEl);

                const countEl = document.createElement('div');
                countEl.className = 'collection-count';
                countEl.textContent = `${Number(c.count) || 0} items`;
                info.appendChild(countEl);

                header.appendChild(info);
                item.appendChild(header);

                const deleteBtn = document.createElement('button');
                deleteBtn.className = 'quick-action';
                deleteBtn.style.background = '#ff3b30';
                deleteBtn.style.color = 'white';
                deleteBtn.textContent = 'Delete';
                deleteBtn.addEventListener('click', () => this.deleteCollection(c.id));
                item.appendChild(deleteBtn);

                list.appendChild(item);
            });

            content.appendChild(list);

            const footer = document.createElement('div');
            footer.style.marginTop = '20px';

            const addBtn = document.createElement('button');
            addBtn.className = 'quick-action';
            addBtn.textContent = '+ Add New Collection';
            addBtn.addEventListener('click', () => this.createNewCollection());
            footer.appendChild(addBtn);

            content.appendChild(footer);
        }

        modal.style.display = 'flex';
    }

    /**
     * Deletes a collection
     * @param {number} id - Collection ID to delete
     * @returns {Promise<void>}
     */
    async deleteCollection(id) {
        if (confirm('Are you sure you want to delete this collection?')) {
            await this.storage.deleteCollection(id);
            this.collections = await this.storage.getCollections();
            this.render();
            this.attachEventListeners();
            this.manageCollections(); // Keep modal open with updated list
        }
    }

    /**
     * Shows a picker to add query to a collection
     * @param {string} query - The query to save
     * @param {string} answer - The answer to save
     * @returns {Promise<void>}
     */
    async showCollectionPicker(query, answer) {
        if (this.collections.length === 0) {
            alert('No collections yet. Create a collection first.');
            return;
        }

        const collectionId = prompt(
            'Add to collection:\n' + 
            this.collections.map((c, i) => `${i+1}. ${c.icon} ${c.name}`).join('\n') +
            '\n\nEnter number:'
        );
        
        const index = parseInt(collectionId, 10) - 1;
        if (index >= 0 && index < this.collections.length) {
            const targetId = this.collections[index].id;
            const targetName = this.collections[index].name;
            await this.storage.addToCollection(targetId, query);
            this.collections = await this.storage.getCollections();
            const updated = this.collections.find(c => c.id === targetId);
            if (updated) {
                document.querySelectorAll('.collection-card[data-collection-id]').forEach(card => {
                    if (card.dataset?.collectionId === String(updated.id)) {
                        const countEl = card.querySelector('.collection-count');
                        if (countEl) {
                            countEl.textContent = `${Number(updated.count) || 0} items`;
                        }
                    }
                });
            }
            alert(`Added to ${targetName}`);
        }
    }

    /**
     * Gets the stored provider configuration from session storage
     * @returns {Promise<{provider: string, apiKey: string|undefined, baseURL: string, model: string}>}
     */
    async getProviderConfig() {
        const result = await browser.storage.session.get(['aiProvider', 'providerConfigs', 'perplexityAPIKey']);
        const provider = typeof result?.aiProvider === 'string' && result.aiProvider.trim()
            ? result.aiProvider.trim().toLowerCase()
            : DEFAULT_AI_PROVIDER;
        const configs = result?.providerConfigs && typeof result.providerConfigs === 'object'
            ? result.providerConfigs
            : {};
        const entry = configs[provider] && typeof configs[provider] === 'object' ? configs[provider] : {};
        const apiKey = entry.apiKey || (provider === DEFAULT_AI_PROVIDER ? result?.perplexityAPIKey : undefined);
        return {
            provider,
            apiKey,
            baseURL: typeof entry.baseURL === 'string' ? entry.baseURL : '',
            model: typeof entry.model === 'string' ? entry.model : ''
        };
    }

    /**
     * Gets the stored API key
     * @returns {Promise<string|undefined>} The API key if exists
     */
    async getAPIKey() {
        const config = await this.getProviderConfig();
        return config.apiKey;
    }

    /**
     * Checks if API key exists and prompts if missing
     * @returns {Promise<void>}
     */
    async checkAPIKey() {
        const apiKey = await this.getAPIKey();
        if (!apiKey) {
            this.showAPIKeyPrompt();
        }
    }

    /**
     * Shows the API key setup prompt
     * @returns {void}
     */
    showAPIKeyPrompt() {
        const promptHTML = `
            <div class="api-key-prompt">
                <div class="prompt-content">
                    <svg viewBox="0 0 24 24" fill="none" class="logo-icon" style="width: 48px; height: 48px; margin-bottom: 20px;">
                        <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="currentColor"/>
                    </svg>
                    <h2>Welcome to Nova</h2>
                    <p>Choose your AI provider and enter an API key to enable AI search</p>
                    <div class="api-key-form">
                        <select id="providerSelect">
                            <option value="perplexity">Perplexity</option>
                            <option value="openai">OpenAI</option>
                            <option value="anthropic">Anthropic</option>
                            <option value="google">Google Gemini</option>
                            <option value="openrouter">OpenRouter</option>
                            <option value="custom">Custom (OpenAI-compatible)</option>
                        </select>
                        <input type="url" id="providerBaseUrlInput" placeholder="Base URL (e.g., http://localhost:11434/v1)" style="display: none;" />
                        <input type="text" id="providerModelInput" placeholder="Model (optional, default: sonar)" />
                        <input type="password" id="apiKeyInput" placeholder="Enter your Perplexity API key" />
                        <button id="saveApiKeyBtn" class="save-key-btn">Save & Start</button>
                    </div>
                    <a id="providerSignupLink" href="https://www.perplexity.ai/settings/api" target="_blank" rel="noopener noreferrer" class="get-key-link">
                        Get your API key →
                    </a>
                </div>
            </div>
        `;
        
        const promptDiv = document.createElement('div');
        promptDiv.innerHTML = promptHTML;
        document.body.appendChild(promptDiv.firstElementChild);

        const providerSelect = document.getElementById('providerSelect');
        const baseUrlInput = document.getElementById('providerBaseUrlInput');
        const modelInput = document.getElementById('providerModelInput');
        const apiKeyInput = document.getElementById('apiKeyInput');
        const signupLink = document.getElementById('providerSignupLink');

        if (providerSelect) {
            providerSelect.addEventListener('change', () => {
                const meta = AI_PROVIDERS[providerSelect.value] || AI_PROVIDERS.perplexity;
                if (baseUrlInput) {
                    baseUrlInput.style.display = meta.id === 'custom' ? 'block' : 'none';
                }
                if (modelInput) {
                    modelInput.placeholder = meta.defaultModel
                        ? `Model (optional, default: ${meta.defaultModel})`
                        : 'Model name (required)';
                }
                if (apiKeyInput) {
                    apiKeyInput.placeholder = `Enter your ${meta.name} API key`;
                }
                if (signupLink) {
                    if (meta.signupURL) {
                        signupLink.href = meta.signupURL;
                        signupLink.textContent = `Get your ${meta.name} API key →`;
                        signupLink.style.display = 'inline-block';
                    } else {
                        signupLink.style.display = 'none';
                    }
                }
            });
        }
        
        document.getElementById('saveApiKeyBtn').addEventListener('click', async () => {
            const apiKey = apiKeyInput.value.trim();
            if (!apiKey) return;

            const provider = providerSelect?.value || DEFAULT_AI_PROVIDER;
            const baseURL = baseUrlInput?.value.trim().replace(/\/+$/, '') || '';
            const model = modelInput?.value.trim() || '';

            if (provider === DEFAULT_AI_PROVIDER && !baseURL && !model) {
                await browser.storage.session.set({ perplexityAPIKey: apiKey });
            } else {
                const existing = await browser.storage.session.get(['providerConfigs']);
                const nextConfigs = {
                    ...(existing?.providerConfigs && typeof existing.providerConfigs === 'object' ? existing.providerConfigs : {}),
                    [provider]: { apiKey, baseURL, model }
                };
                const payload = { aiProvider: provider, providerConfigs: nextConfigs };
                if (provider === DEFAULT_AI_PROVIDER) {
                    payload.perplexityAPIKey = apiKey;
                }
                await browser.storage.session.set(payload);
            }
            location.reload();
        });
        
        apiKeyInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                document.getElementById('saveApiKeyBtn').click();
            }
        });
    }

    /**
     * Saves a query to search history
     * @param {string} query - The query to save
     * @returns {void}
     */
    saveToHistory(query) {
        const index = this.searchHistory.indexOf(query);
        if (index > -1) {
            this.searchHistory.splice(index, 1);
        }
        this.searchHistory.unshift(query);
        this.searchHistory = this.searchHistory.slice(0, 10);
        
        browser.storage.local.set({ searchHistory: this.searchHistory });
    }

    /**
     * Shows the loading indicator
     * @returns {void}
     */
    showLoading() {
        document.getElementById('loadingContainer').style.display = 'block';
        document.getElementById('resultsSection').style.display = 'none';
    }

    /**
     * Hides the loading indicator
     * @returns {void}
     */
    hideLoading() {
        document.getElementById('loadingContainer').style.display = 'none';
        document.getElementById('resultsSection').style.display = 'block';
    }

    /**
     * Shows an error message
     * @param {string} message - The error message to display
     * @returns {void}
     */
    showError(message) {
        const resultsSection = document.getElementById('resultsSection');
        resultsSection.innerHTML = '';

        const card = document.createElement('div');
        card.className = 'result-card';

        const inner = document.createElement('div');
        inner.style.color = 'var(--text-secondary)';
        inner.style.textAlign = 'center';
        inner.style.padding = '20px';

        const p = document.createElement('p');
        p.style.marginBottom = '10px';
        p.textContent = `⚠️ ${message}`;
        inner.appendChild(p);

        const retryBtn = document.createElement('button');
        retryBtn.className = 'quick-action';
        retryBtn.textContent = 'Try Again';
        retryBtn.addEventListener('click', () => location.reload());
        inner.appendChild(retryBtn);

        card.appendChild(inner);
        resultsSection.appendChild(card);
    }

    /**
     * Formats answer text with markdown-like syntax using safe DOM methods
     * @param {HTMLElement} container - The container element to populate
     * @param {string} text - The text to format
     * @returns {void}
     */
    formatAnswerToElement(container, text) {
        const paragraphs = text.split(/\n\n+/);
        paragraphs.forEach(paragraphText => {
            if (!paragraphText.trim()) return;
            const p = document.createElement('p');
            const parts = paragraphText.split(/(\*\*.*?\*\*|\*.*?\*)/);
            parts.forEach(part => {
                if (part.startsWith('**') && part.endsWith('**')) {
                    const strong = document.createElement('strong');
                    strong.textContent = part.slice(2, -2);
                    p.appendChild(strong);
                } else if (part.startsWith('*') && part.endsWith('*') && !part.startsWith('**')) {
                    const em = document.createElement('em');
                    em.textContent = part.slice(1, -1);
                    p.appendChild(em);
                } else {
                    p.appendChild(document.createTextNode(part));
                }
            });
            container.appendChild(p);
        });
    }

    /**
     * Extracts domain from URL
     * @param {string} url - The URL to parse
     * @returns {string} The domain name
     */
    extractDomain(url) {
        try {
            const u = new URL(url);
            return u.hostname.replace('www.', '');
        } catch {
            return url;
        }
    }

    /**
     * Truncates a string to specified length
     * @param {string} str - The string to truncate
     * @param {number} length - Maximum length
     * @returns {string} Truncated string
     */
    truncate(str, length) {
        if (str.length <= length) return str;
        return str.substring(0, length) + '...';
    }

    /**
     * Returns the URL if it uses a safe http/https scheme, otherwise '#'
     * @param {string} url - The URL to validate
     * @returns {string} Safe URL or '#'
     */
    safeUrl(url) {
        return isSafeHttpUrl(url) ? url.trim() : '#';
    }

    /**
     * Escapes HTML special characters
     * @param {string} text - The text to escape
     * @returns {string} Escaped HTML
     */
    escapeHtml(text) {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new NovaApp();
});
