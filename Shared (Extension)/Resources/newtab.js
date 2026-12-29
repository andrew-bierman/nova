import { AI_PROVIDERS, DEFAULT_AI_PROVIDER, NovaSearch, NovaStorage, isSafeHttpUrl } from './nova-shared.js';

const NOT_SAVED_NOTICE = 'That collection was deleted, so this search was not saved to it.';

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
        /** @type {number|null} Collection that searches are saved to, until the page closes */
        this.activeCollectionId = null;
        /** Whether favorites show their delete buttons */
        this.editingFavorites = false;
        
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
        this.refreshSites();
        this.checkAPIKey();
        this.showPendingNotice();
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
                    <svg aria-hidden="true" class="logo-icon" viewBox="0 0 24 24" fill="none">
                        <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="currentColor"/>
                        <path d="M18 16L18.75 18.25L21 19L18.75 19.75L18 22L17.25 19.75L15 19L17.25 18.25L18 16Z" fill="currentColor" opacity="0.7"/>
                        <path d="M6 16L6.75 18.25L9 19L6.75 19.75L6 22L5.25 19.75L3 19L5.25 18.25L6 16Z" fill="currentColor" opacity="0.7"/>
                    </svg>
                    <h1 class="logo-text">Nova</h1>
                </div>
                <p class="tagline">AI-powered search at your fingertips</p>
            </header>

            <section class="search-section">
                <div class="search-container">
                    <div class="search-wrapper">
                        <div class="search-input-group">
                            <svg aria-hidden="true" class="search-icon" viewBox="0 0 20 20" fill="currentColor">
                                <path fill-rule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clip-rule="evenodd"/>
                            </svg>
                            <input 
                                type="text" 
                                class="search-input" 
                                id="searchInput" 
                                aria-label="Search or ask a question"
                                placeholder="${this.escapeHtml(this.getSearchPlaceholder())}"
                                autocomplete="off"
                                autofocus
                            >
                            <button class="search-mode-toggle ${this.searchMode === 'ai' ? 'active' : ''}" id="searchModeToggle" type="button" aria-label="Search mode: ${this.getSearchModeLabel()}">
                                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                                    <path d="M8 2L9 5L12 6L9 7L8 10L7 7L4 6L7 5L8 2Z"/>
                                </svg>
                                <span>${this.getSearchModeLabel()}</span>
                            </button>
                        </div>
                    </div>
                </div>
                
                <div id="activeCollection" role="status"></div>

                <div class="quick-actions" id="quickActions">
                    ${this.renderQuickActions()}
                </div>
            </section>

            <div role="status">
                <div id="loadingContainer" class="loading-container" style="display: none;">
                    <div class="loading-spinner"></div>
                    <p class="loading-text">Searching...</p>
                </div>
            </div>
            
            <div id="resultsSection" class="results-section"></div>

            <div id="siteSections"></div>
        `;
    }

    /**
     * Redraws favorites, frequent sites and collections, leaving the search and its answer alone
     * @returns {void}
     */
    refreshSites() {
        keepFocus(() => {
            document.getElementById('siteSections').innerHTML =
                this.renderFavorites() + this.renderFrequentlyVisited() + this.renderCollections();
        });
        this.attachSiteListeners();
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
                    ${this.favorites.length > 0 ? `<button type="button" class="section-action" id="editFavorites">${this.editingFavorites ? 'Done' : 'Edit'}</button>` : ''}
                </div>
                <div class="favorites-grid ${this.editingFavorites ? 'edit-mode' : ''}">
                    ${this.favorites.slice(0, 12).map(fav => {
                        const safeHref = this.safeUrl(fav.url);
                        const domain = this.extractDomain(safeHref);
                        const title = fav.title || domain;
                        return `
                        <div class="favorite-cell">
                        <a href="${this.escapeHtml(safeHref)}" class="favorite-item" id="favorite-${this.escapeHtml(fav.id)}" data-id="${this.escapeHtml(fav.id)}">
                            <div class="favorite-icon">
                                ${fav.icon ? 
                                    `<span class="emoji-icon">${this.escapeHtml(fav.icon)}</span>` : 
                                    `<span class="site-initial" aria-hidden="true">${this.escapeHtml(this.siteInitial(title))}</span>`
                                }
                            </div>
                            <div class="favorite-title" dir="auto">${this.escapeHtml(title)}</div>
                        </a>
                        ${this.editingFavorites ? `<button type="button" class="delete-favorite" data-id="${this.escapeHtml(fav.id)}" aria-label="Delete ${this.escapeHtml(title)}">×</button>` : ''}
                        </div>
                    `;
                    }).join('')}
                    <button type="button" class="favorite-item add-favorite" id="addFavorite">
                        <div class="favorite-icon">
                            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" opacity="0.3">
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
                        return `
                        <a href="${this.escapeHtml(safeHref)}" class="site-preview" data-url="${this.escapeHtml(safeHref)}">
                            <div class="site-preview-image">
                                <span class="site-initial" aria-hidden="true">${this.escapeHtml(this.siteInitial(title))}</span>
                            </div>
                            <div class="site-preview-title" dir="auto">${this.escapeHtml(title)}</div>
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
                    <button type="button" class="section-action" id="manageCollections">Manage</button>
                </div>
                <div class="collections-grid">
                    ${this.collections.map(collection => {
                        const active = collection.id === this.activeCollectionId;
                        return `
                        <button type="button" class="collection-card ${active ? 'active' : ''}" id="collection-${this.escapeHtml(collection.id)}" data-collection-id="${this.escapeHtml(collection.id)}">
                            <span class="collection-icon" aria-hidden="true">${this.escapeHtml(collection.icon)}</span>
                            <span class="collection-info">
                                <span class="collection-name" dir="auto">${this.escapeHtml(collection.name)}</span>
                                <span class="collection-count">${this.countLabel(collection)}</span>
                                ${active ? '<span class="collection-active">Saving searches here</span>' : ''}
                            </span>
                        </button>
                    `;
                    }).join('')}
                    <button type="button" class="collection-card add-collection" id="addCollection">
                        <span class="collection-icon" aria-hidden="true">+</span>
                        <span class="collection-info">
                            <span class="collection-name">New Collection</span>
                        </span>
                    </button>
                </div>
            </section>
        `;
    }

    /**
     * @param {Collection} collection
     * @returns {string} How many searches a collection holds
     */
    countLabel(collection) {
        const count = Number(collection.count) || 0;
        return count === 1 ? '1 item' : `${count} items`;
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
            `<button type="button" class="quick-action" dir="auto" data-query="${this.escapeHtml(item)}">${this.escapeHtml(this.truncate(item, 25))}</button>`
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

        document.getElementById('closeCollectionBtn')?.addEventListener('click', () => {
            document.getElementById('collectionModal').close();
        });
        this.attachAPIKeyListeners();
    }

    /**
     * Attaches event listeners to favorites, frequent sites and collections
     * @returns {void}
     */
    attachSiteListeners() {
        document.querySelectorAll('.collection-card[data-collection-id]').forEach(card => {
            card.addEventListener('click', () => this.openCollection(Number(card.dataset.collectionId)));
        });
        document.getElementById('addCollection')?.addEventListener('click', () => this.createNewCollection());
        document.getElementById('manageCollections')?.addEventListener('click', () => this.manageCollections());

        document.getElementById('editFavorites')?.addEventListener('click', () => this.toggleEditFavorites());
        document.getElementById('addFavorite')?.addEventListener('click', () => this.addNewFavorite());
        document.querySelectorAll('.delete-favorite').forEach(button => {
            button.addEventListener('click', () => this.deleteFavorite(Number(button.dataset.id)));
        });

        // Track site visits
        document.querySelectorAll('#siteSections a[href]').forEach(link => {
            link.addEventListener('click', (e) => {
                const url = e.currentTarget.href;
                const title = e.currentTarget.querySelector('.favorite-title')?.textContent || 
                            e.currentTarget.querySelector('.site-preview-title')?.textContent ||
                            this.extractDomain(url);
                // The link is followed either way, so a failure here must not surface as a rejection
                this.storage.trackVisit(url, title).catch(error => console.error('Could not track the visit:', error));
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
        toggle.setAttribute('aria-label', `Search mode: ${this.getSearchModeLabel()}`);
        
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
    async performSearch(rawQuery) {
        const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
        if (!query || this.isLoading) return;
        
        this.isLoading = true;
        this.showLoading();
        // The person may pick another collection before a slow answer arrives
        const collectionId = this.activeCollectionId;
        
        try {
            const result = await this.search.performSearch(query, this.searchMode);
            
            if (result.type === 'ai') {
                if (await this.performAISearch(query)) {
                    await this.recordSearch(query, collectionId);
                }
            } else {
                if (!isSafeHttpUrl(result.url)) {
                    throw new Error('Blocked unsafe navigation URL');
                }
                // Leaving the page stops its work, so save first
                await this.recordSearch(query, collectionId, { leaving: true });
                window.location.href = result.url;
            }
        } catch (error) {
            this.showError(error.message);
        } finally {
            this.isLoading = false;
            this.hideLoading();
        }
    }

    /**
     * Saves a search to history and to a collection. A failure here never blocks a search.
     * @param {string} query - The search query
     * @param {number|null} collectionId - The collection that was active when the search started
     * @param {Object} [options]
     * @param {boolean} [options.leaving] - The page is about to be left, so a message waits
     *     for the next new tab
     * @returns {Promise<void>}
     */
    async recordSearch(query, collectionId, { leaving = false } = {}) {
        try {
            await this.saveToHistory(query);
            if (collectionId === null) return;

            this.collections = await this.storage.addToCollection(collectionId, query);
            if (!this.collections.some(collection => collection.id === collectionId)) {
                if (this.activeCollectionId === collectionId) this.activeCollectionId = null;
                this.refreshCollections();
                if (leaving) await browser.storage.session.set({ collectionNotSaved: true });
                else showToast(NOT_SAVED_NOTICE);
            } else {
                this.refreshSites();
            }
        } catch (error) {
            console.error('Could not save the search:', error);
        }
    }

    /**
     * Shows, once, a message left by a search that navigated away
     * @returns {Promise<void>}
     */
    async showPendingNotice() {
        try {
            const { collectionNotSaved } = await browser.storage.session.get(['collectionNotSaved']);
            if (!collectionNotSaved) return;

            await browser.storage.session.remove(['collectionNotSaved']);
            showToast(NOT_SAVED_NOTICE);
        } catch (error) {
            console.error('Could not show the notice:', error);
        }
    }

    /**
     * Performs an AI search using the configured AI provider
     * @param {string} query - The search query
     * @returns {Promise<boolean>} False when there is no API key, so nothing was searched
     */
    async performAISearch(query) {
        const config = await this.getProviderConfig();
        if (!config.apiKey) {
            this.showAPIKeyPrompt();
            return false;
        }
        
        try {
            const payload = config.provider === DEFAULT_AI_PROVIDER && !config.baseURL && !config.model
                ? config.apiKey
                : config;
            const result = await this.search.performAISearch(query, payload);
            this.displayResults(query, result.answer, result.sources);
            this.generateCopilotSuggestions(query, result.answer);
            return true;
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

        const title = document.createElement('h2');
        title.dir = 'auto';
        title.textContent = query;
        header.appendChild(title);

        const addButton = document.createElement('button');
        addButton.className = 'add-to-collection';
        addButton.type = 'button';
        addButton.setAttribute('aria-label', 'Add to a collection');
        addButton.innerHTML = `
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M2 2v12h12V4H9V2H2zm7 0v2h5l-5-2z"/>
            </svg>
        `;
        addButton.addEventListener('click', () => {
            this.showCollectionPicker(query);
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
     * The letter that stands in for a site's icon. Fetching real icons would tell another
     * service which sites the person uses.
     * @param {string} name - Site title or domain
     * @returns {string} One uppercase character
     */
    siteInitial(name) {
        return ([...name.trim()][0] || '?').toUpperCase();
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

        const icon = document.createElement('span');
        icon.className = 'source-icon site-initial';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = this.siteInitial(this.extractDomain(safeHref));
        link.appendChild(icon);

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
                        <svg aria-hidden="true" class="copilot-icon" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M10 2L11 5L14 6L11 7L10 10L9 7L6 6L9 5L10 2Z"/>
                        </svg>
                        <span class="copilot-label">Follow-up</span>
                    </div>
                    <div class="copilot-suggestions">
                        ${suggestions.slice(0, 4).map(s => `
                            <button type="button" class="copilot-suggestion" data-suggestion="${this.escapeHtml(s)}">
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
     * Fills the collection dialog and opens it
     * @param {string} title
     * @param {Array<HTMLElement>} content
     * @param {'collection'|'manage'|'picker'} view - What the dialog shows
     * @returns {void}
     */
    showCollectionDialog(title, content, view) {
        const dialog = document.getElementById('collectionModal');
        dialog.dataset.view = view;
        document.getElementById('collectionTitle').textContent = title;
        const container = document.getElementById('collectionContent');
        keepFocus(() => {
            container.innerHTML = '';
            content.forEach(element => container.appendChild(element));
        });
        openDialog(dialog);
    }

    /**
     * Creates an element with text. Text never becomes markup.
     * @param {string} tag
     * @param {string} className
     * @param {string} [text]
     * @returns {HTMLElement}
     */
    createElement(tag, className, text = '') {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        return element;
    }

    /**
     * @param {string} className
     * @param {string} text
     * @param {() => void} onClick
     * @returns {HTMLButtonElement}
     */
    createButton(className, text, onClick) {
        const button = this.createElement('button', className, text);
        button.type = 'button';
        button.addEventListener('click', onClick);
        return button;
    }

    /**
     * Shows a collection's saved searches
     * @param {number} collectionId - Collection ID to open
     * @returns {void}
     */
    openCollection(collectionId) {
        const collection = this.collections.find(c => c.id === collectionId);
        if (!collection) return;

        const active = collectionId === this.activeCollectionId;
        let saved;
        if (collection.queries?.length > 0) {
            saved = this.createElement('ul', 'collection-queries');
            collection.queries.forEach(query => {
                const button = this.createButton('query-item', '', () => this.rerunSearch(query.text));
                const text = this.createElement('span', 'query-text', query.text);
                text.dir = 'auto';
                button.appendChild(text);
                button.appendChild(this.createElement('span', 'query-date', new Date(query.timestamp).toLocaleDateString()));
                const item = this.createElement('li', '');
                item.appendChild(button);
                saved.appendChild(item);
            });
        } else {
            saved = this.createElement('p', 'empty-collection', active
                ? 'No saved searches yet. Your next search is saved here.'
                : 'No saved searches yet. Search into this collection to save what you look for.');
        }

        const toggle = active
            ? this.createButton('secondary-button', 'Stop searching into this collection', () => this.setActiveCollection(null))
            : this.createButton('primary-button', 'Search into this collection', () => this.setActiveCollection(collectionId));
        this.showCollectionDialog(`${collection.icon} ${collection.name}`, [saved, toggle], 'collection');
    }

    /**
     * Starts or stops saving searches to a collection, and returns to the search box
     * @param {number|null} collectionId - Collection to save to, or null to stop
     * @returns {void}
     */
    setActiveCollection(collectionId) {
        this.activeCollectionId = collectionId;
        document.getElementById('collectionModal').close();
        this.showActiveCollection();
        this.refreshSites();
        document.getElementById('searchInput').focus();
    }

    /**
     * Shows by the search box which collection searches are saved to
     * @returns {void}
     */
    showActiveCollection() {
        const container = document.getElementById('activeCollection');
        container.innerHTML = '';
        const collection = this.collections.find(c => c.id === this.activeCollectionId);
        if (!collection) return;

        const chip = this.createElement('div', 'active-collection');
        const label = this.createElement('span', '', `Saving searches to ${collection.icon} ${collection.name}`);
        label.dir = 'auto';
        chip.appendChild(label);
        const stop = this.createButton('chip-close', '×', () => this.setActiveCollection(null));
        stop.setAttribute('aria-label', `Stop saving searches to ${collection.name}`);
        chip.appendChild(stop);
        container.appendChild(chip);
    }

    /**
     * Runs a saved search again in the current mode
     * @param {string} query
     * @returns {Promise<void>}
     */
    rerunSearch(query) {
        document.getElementById('collectionModal').close();
        const input = document.getElementById('searchInput');
        input.value = query;
        input.focus();
        return this.performSearch(query);
    }

    /**
     * Creates a new collection
     * @returns {Promise<boolean>} Whether one was created
     */
    async createNewCollection() {
        const values = await askForm({
            title: 'New collection',
            submitLabel: 'Create',
            fields: [
                { name: 'name', label: 'Name' },
                { name: 'icon', label: 'Emoji icon', value: '📁' }
            ],
            validate: ({ name }) => (name ? null : 'Enter a name for the collection.')
        });
        if (!values) return false;

        this.collections = await this.storage.createCollection(values.name, values.icon);
        this.refreshCollections();
        return true;
    }

    /**
     * Redraws collections everywhere they show
     * @returns {void}
     */
    refreshCollections() {
        this.refreshSites();
        this.showActiveCollection();
        const dialog = document.getElementById('collectionModal');
        if (dialog.open && dialog.dataset.view === 'manage') this.manageCollections();
    }

    /**
     * Adds a new favorite site
     * @returns {Promise<void>}
     */
    async addNewFavorite() {
        const values = await askForm({
            title: 'Add a favorite',
            submitLabel: 'Add',
            fields: [
                { name: 'url', label: 'Website address', placeholder: 'https://example.com' },
                { name: 'title', label: 'Name', placeholder: "The site's address, if left empty" }
            ],
            validate: ({ url }) => (isSafeHttpUrl(url) ? null : 'Enter an address that starts with http:// or https://.')
        });
        if (!values) return;

        const { url, title } = values;
        await this.storage.addFavorite({ url, title: title || this.extractDomain(url) });
        this.favorites = await this.storage.getFavorites();
        this.refreshSites();
    }

    /**
     * Shows or hides the delete buttons on favorites
     * @returns {void}
     */
    toggleEditFavorites() {
        this.editingFavorites = !this.editingFavorites;
        this.refreshSites();
    }

    /**
     * Deletes a favorite and offers to undo it
     * @param {number} id - Favorite ID to delete
     * @returns {Promise<void>}
     */
    async deleteFavorite(id) {
        const index = this.favorites.findIndex(favorite => favorite.id === id);
        if (index < 0) return;

        const favorite = this.favorites[index];
        this.favorites = await this.storage.removeFavorite(id);
        if (this.favorites.length === 0) this.editingFavorites = false;
        this.refreshSites();
        showToast(`Deleted ${favorite.title || this.extractDomain(favorite.url)}`, {
            undo: async () => {
                this.favorites = await this.storage.restoreFavorite(favorite, index);
                this.refreshSites();
                return document.getElementById(`favorite-${id}`);
            }
        });
    }

    /**
     * Shows every collection with a way to delete it
     * @returns {void}
     */
    manageCollections() {
        const content = [];
        if (this.collections.length === 0) {
            content.push(this.createElement('p', 'empty-collection', 'No collections yet.'));
        } else {
            const list = this.createElement('ul', 'collection-queries');
            this.collections.forEach(collection => {
                const item = this.createElement('li', 'managed-collection');
                const icon = this.createElement('span', 'collection-icon', collection.icon || '📁');
                icon.setAttribute('aria-hidden', 'true');
                item.appendChild(icon);

                const info = this.createElement('span', 'collection-info');
                const name = this.createElement('span', 'collection-name', collection.name || '');
                name.dir = 'auto';
                info.appendChild(name);
                info.appendChild(this.createElement('span', 'collection-count', this.countLabel(collection)));
                item.appendChild(info);

                const remove = this.createButton('danger-button', 'Delete', () => this.deleteCollection(collection.id));
                remove.id = `delete-collection-${collection.id}`;
                remove.setAttribute('aria-label', `Delete ${collection.name}`);
                item.appendChild(remove);
                list.appendChild(item);
            });
            content.push(list);
        }
        const create = this.createButton('secondary-button', 'New Collection', () => this.createNewCollection());
        create.id = 'newCollection';
        content.push(create);
        this.showCollectionDialog('Manage Collections', content, 'manage');
    }

    /**
     * Deletes a collection and offers to undo it
     * @param {number} id - Collection ID to delete
     * @returns {Promise<void>}
     */
    async deleteCollection(id) {
        // Another tab may have saved searches since this page opened, and Undo must bring them back
        this.collections = await this.storage.getCollections();
        const index = this.collections.findIndex(collection => collection.id === id);
        if (index < 0) {
            this.refreshCollections();
            return;
        }

        const collection = this.collections[index];
        const wasActive = this.activeCollectionId === id;
        this.collections = await this.storage.deleteCollection(id);
        if (wasActive) this.activeCollectionId = null;
        this.refreshCollections();
        showToast(`Deleted ${collection.name}`, {
            undo: async () => {
                this.collections = await this.storage.restoreCollection(collection, index);
                if (wasActive && this.activeCollectionId === null) this.activeCollectionId = id;
                this.refreshCollections();
                return document.getElementById(`delete-collection-${id}`)
                    ?? document.getElementById(`collection-${id}`);
            }
        });
    }

    /**
     * Asks which collection to save a search to
     * @param {string} query - The query to save
     * @returns {void}
     */
    showCollectionPicker(query) {
        if (this.collections.length === 0) {
            this.showCollectionDialog('Add to a collection', [
                this.createElement('p', 'empty-collection', 'No collections yet. Create one to save this search.'),
                this.createButton('primary-button', 'New Collection', async () => {
                    if (await this.createNewCollection()) this.showCollectionPicker(query);
                })
            ], 'picker');
            return;
        }

        const list = this.createElement('ul', 'collection-queries');
        this.collections.forEach(collection => {
            const item = this.createElement('li', '');
            const button = this.createButton('query-item', `${collection.icon} ${collection.name}`, async () => {
                this.collections = await this.storage.addToCollection(collection.id, query);
                document.getElementById('collectionModal').close();
                // Another tab may have deleted it, and then nothing was written
                const added = this.collections.some(({ id }) => id === collection.id);
                if (!added && this.activeCollectionId === collection.id) this.activeCollectionId = null;
                this.refreshCollections();
                showToast(added ? `Added to ${collection.name}` : NOT_SAVED_NOTICE);
            });
            button.dir = 'auto';
            item.appendChild(button);
            list.appendChild(item);
        });
        this.showCollectionDialog('Add to a collection', [list], 'picker');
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
     * Asks for an API key when none is stored, once per Safari session
     * @returns {Promise<void>}
     */
    async checkAPIKey() {
        const { perplexityAPIKey, apiKeyPromptDismissed } =
            await browser.storage.session.get(['perplexityAPIKey', 'apiKeyPromptDismissed']);
        if (!perplexityAPIKey && !apiKeyPromptDismissed) {
            this.showAPIKeyPrompt();
        }
    }

    /**
     * Shows the API key setup dialog
     * @returns {void}
     */
    showAPIKeyPrompt() {
        openDialog(document.getElementById('apiKeyDialog'));
    }

    /**
     * Attaches event listeners to the API key setup dialog
     * @returns {void}
     */
    attachAPIKeyListeners() {
        const dialog = document.getElementById('apiKeyDialog');
        const providerSelect = document.getElementById('providerSelect');
        const baseUrlLabel = document.getElementById('providerBaseUrlLabel');
        const baseUrlInput = document.getElementById('providerBaseUrlInput');
        const modelInput = document.getElementById('providerModelInput');
        const apiKeyFieldLabel = document.getElementById('apiKeyFieldLabel');
        const apiKeyInput = document.getElementById('apiKeyInput');
        const signupLink = document.getElementById('providerSignupLink');
        const problem = document.getElementById('apiKeyProblem');

        if (providerSelect) {
            providerSelect.addEventListener('change', () => {
                const meta = AI_PROVIDERS[providerSelect.value] || AI_PROVIDERS.perplexity;
                if (baseUrlLabel) {
                    baseUrlLabel.style.display = meta.id === 'custom' ? 'flex' : 'none';
                }
                if (modelInput) {
                    modelInput.placeholder = meta.defaultModel
                        ? `Model (optional, default: ${meta.defaultModel})`
                        : 'Model name (required)';
                }
                if (apiKeyFieldLabel) {
                    apiKeyFieldLabel.textContent = `${meta.name} API key`;
                }
                if (apiKeyInput) {
                    apiKeyInput.placeholder = `Enter your ${meta.name} API key`;
                }
                if (signupLink) {
                    if (meta.signupURL) {
                        signupLink.href = meta.signupURL;
                        signupLink.textContent = `Get your ${meta.name} API key`;
                        signupLink.style.display = 'inline-block';
                    } else {
                        signupLink.style.display = 'none';
                    }
                }
                if (problem) {
                    problem.textContent = '';
                }
            });
        }

        document.getElementById('apiKeyForm').addEventListener('submit', async event => {
            event.preventDefault();
            const apiKey = apiKeyInput.value.trim();
            if (!apiKey) {
                if (problem) problem.textContent = 'Enter an API key, or choose Not Now.';
                apiKeyInput.focus();
                return;
            }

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
        document.getElementById('skipApiKeyBtn').addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => {
            browser.storage.session.set({ apiKeyPromptDismissed: true });
        });
    }

    /**
     * Saves a query to search history
     * @param {string} query - The query to save
     * @returns {Promise<void>}
     */
    async saveToHistory(query) {
        // Read it again: the popup may have cleared it since this page opened
        const { searchHistory = [] } = await browser.storage.local.get(['searchHistory']);
        const others = searchHistory.filter(saved => saved !== query);
        await browser.storage.local.set({ searchHistory: [query, ...others].slice(0, 10) });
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

        const card = this.createElement('div', 'result-card result-error');
        card.setAttribute('role', 'alert');
        card.appendChild(this.createElement('p', '', message));
        card.appendChild(this.createButton('quick-action', 'Try Again', () => location.reload()));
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
