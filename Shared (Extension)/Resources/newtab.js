import { AI_PROVIDERS, DEFAULT_AI_PROVIDER, NovaSearch, NovaStorage, isSafeHttpUrl } from './nova-shared.js';
import { AnswerInterruptedError, streamAISearch } from './provider-stream.js';
import { SuggestionList, buildSuggestionIndex, rankSuggestions } from './search-suggestions.js';

const nextFrame = draw => (globalThis.requestAnimationFrame ?? setTimeout)(draw);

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
        /** @type {AbortController|null} Stops the AI answer that is being written */
        this.answerInProgress = null;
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
        /** @type {string} Active AI provider id */
        this.activeProvider = DEFAULT_AI_PROVIDER;
        /** @type {Record<string, {apiKey?: string, baseURL?: string, model?: string}>} Cached provider configs */
        this.providerConfigs = {};
        /** Whether the provider quick-switcher menu is open */
        this.providerMenuOpen = false;
        /** @type {string} Active search history filter */
        this.historyFilter = '';
        /** @type {string} Active collections filter */
        this.collectionsFilter = '';
        /** @type {{query: string, answer: string, sources: Array<string|{url: string, title?: string}>}|null} */
        this.lastResult = null;
        /** @type {HTMLElement|null} */
        this.lastFocusBeforeShortcuts = null;
        /** @type {boolean} */
        this._globalListenersAttached = false;
        /** Stored searches and sites, prepared for ranking */
        this.suggestionIndex = [];
        /** @type {SuggestionList|null} The list under the search box */
        this.suggestionList = null;
        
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
            const providerState = await this.loadProviderState();
            this.activeProvider = providerState.provider;
            this.providerConfigs = providerState.configs;
            this.apiKey = providerState.apiKey;
            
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
            <nav class="newtab-toolbar" aria-label="Provider and keyboard shortcuts">
                ${this.renderProviderSwitcher()}
                <button
                    type="button"
                    class="toolbar-icon-button"
                    id="shortcutsHelpBtn"
                    aria-label="Keyboard shortcuts"
                    aria-haspopup="dialog"
                    aria-controls="shortcutsDialog"
                    title="Keyboard shortcuts (?)"
                >?</button>
            </nav>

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

            <section class="search-section" role="search" aria-label="Nova search">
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
                                role="combobox"
                                aria-autocomplete="list"
                                aria-expanded="false"
                                aria-controls="searchSuggestions"
                                aria-label="Search or ask a question"
                                placeholder="${this.escapeHtml(this.getSearchPlaceholder())}"
                                autocomplete="off"
                                autofocus
                            >
                            <button
                                class="search-mode-toggle ${this.searchMode === 'ai' ? 'active' : ''}"
                                id="searchModeToggle"
                                type="button"
                                aria-pressed="${this.searchMode === 'ai' ? 'true' : 'false'}"
                                aria-label="Search mode: ${this.getSearchModeLabel()}"
                                title="Switch search mode (Alt+1 Smart, Alt+2 AI, Alt+3 Web)"
                            >
                                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                                    <path d="M8 2L9 5L12 6L9 7L8 10L7 7L4 6L7 5L8 2Z"/>
                                </svg>
                                <span>${this.getSearchModeLabel()}</span>
                            </button>
                        </div>
                    </div>
                    <ul id="searchSuggestions" class="search-suggestions" role="listbox" aria-label="Suggestions" hidden></ul>
                </div>
                
                <div id="activeCollection" role="status"></div>

                <div id="historyFilterContainer">${this.renderHistoryFilter()}</div>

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
            
            <div class="stop-search">
                <button type="button" class="quick-action" id="stopSearchBtn" title="Stop (Esc)" hidden>Stop</button>
            </div>

            <section id="resultsSection" class="results-section" aria-label="Search results" aria-live="polite"></section>

            <div id="siteSections"></div>
        `;
    }

    /**
     * Returns the normalized active provider ID
     * @returns {string}
     */
    getActiveProviderId() {
        const candidate = typeof this.activeProvider === 'string'
            ? this.activeProvider.trim().toLowerCase()
            : '';
        return Object.prototype.hasOwnProperty.call(AI_PROVIDERS, candidate)
            ? candidate
            : DEFAULT_AI_PROVIDER;
    }

    /**
     * Checks whether a given provider currently has an API key configured in session state
     * @param {string} providerId
     * @returns {boolean}
     */
    isProviderConfigured(providerId) {
        const configs = this.providerConfigs && typeof this.providerConfigs === 'object'
            ? this.providerConfigs
            : {};
        const entry = configs[providerId];
        if (entry && typeof entry.apiKey === 'string' && entry.apiKey.trim()) {
            return true;
        }
        return providerId === this.getActiveProviderId()
            && typeof this.apiKey === 'string'
            && Boolean(this.apiKey.trim());
    }

    /**
     * Returns the display model label for a provider
     * @param {string} providerId
     * @returns {string}
     */
    getProviderModelLabel(providerId) {
        const meta = AI_PROVIDERS[providerId] || AI_PROVIDERS[DEFAULT_AI_PROVIDER];
        const configuredModel = this.providerConfigs?.[providerId]?.model;
        return (typeof configuredModel === 'string' && configuredModel.trim()) || meta.defaultModel || '';
    }

    /**
     * Renders the active AI provider badge and quick-switcher menu
     * @returns {string}
     */
    renderProviderSwitcher() {
        const activeId = this.getActiveProviderId();
        const activeMeta = AI_PROVIDERS[activeId] || AI_PROVIDERS[DEFAULT_AI_PROVIDER];
        const activeConfigured = this.isProviderConfigured(activeId);
        const menuOpen = Boolean(this.providerMenuOpen);

        const optionsHtml = Object.values(AI_PROVIDERS).map(meta => {
            const isCurrent = meta.id === activeId;
            const hasKey = this.isProviderConfigured(meta.id);
            const modelLabel = this.getProviderModelLabel(meta.id);
            return `
                <button
                    type="button"
                    role="menuitemradio"
                    class="provider-option"
                    data-provider="${this.escapeHtml(meta.id)}"
                    aria-checked="${isCurrent ? 'true' : 'false'}"
                >
                    <span class="provider-option-main">
                        <span class="provider-option-name">${this.escapeHtml(meta.name)}</span>
                        ${modelLabel ? `<span class="provider-option-model">${this.escapeHtml(modelLabel)}</span>` : ''}
                    </span>
                    <span class="provider-option-state ${hasKey ? 'configured' : ''}">${hasKey ? 'Ready' : 'Needs key'}</span>
                </button>
            `;
        }).join('');

        return `
            <div class="provider-switcher" id="providerSwitcher">
                <button
                    type="button"
                    class="provider-badge"
                    id="providerSwitcherBtn"
                    aria-haspopup="menu"
                    aria-expanded="${menuOpen ? 'true' : 'false'}"
                    aria-controls="providerSwitcherMenu"
                    aria-label="AI provider: ${this.escapeHtml(activeMeta.name)}${activeConfigured ? ' (ready)' : ' (needs API key)'}"
                >
                    <span class="provider-status-dot ${activeConfigured ? 'configured' : ''}" aria-hidden="true"></span>
                    <span class="provider-badge-name">${this.escapeHtml(activeMeta.name)}</span>
                    <svg aria-hidden="true" class="provider-badge-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                </button>
                <div
                    id="providerSwitcherMenu"
                    class="provider-menu"
                    role="menu"
                    aria-label="Switch AI provider"
                    ${menuOpen ? '' : 'hidden'}
                >
                    ${optionsHtml}
                    <div class="provider-menu-divider" role="separator"></div>
                    <button type="button" role="menuitem" class="provider-menu-configure" id="configureProviderBtn">Configure API keys…</button>
                </div>
            </div>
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
            <section class="favorites-section" aria-labelledby="favoritesHeading">
                <div class="section-header">
                    <h2 id="favoritesHeading" class="section-title">Favorites</h2>
                    ${this.favorites.length > 0 ? `<button type="button" class="section-action" id="editFavorites" aria-pressed="${this.editingFavorites ? 'true' : 'false'}">${this.editingFavorites ? 'Done' : 'Edit'}</button>` : ''}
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
            <section class="frequently-visited-section" aria-labelledby="frequentlyVisitedHeading">
                <div class="section-header">
                    <h2 id="frequentlyVisitedHeading" class="section-title">Frequently Visited</h2>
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
     * Filters collections by name or saved query text
     * @returns {Collection[]}
     */
    getFilteredCollections() {
        const term = typeof this.collectionsFilter === 'string'
            ? this.collectionsFilter.trim().toLowerCase()
            : '';
        if (!term) return this.collections;
        return this.collections.filter(collection => {
            const nameMatch = String(collection.name || '').toLowerCase().includes(term);
            const queryMatch = Array.isArray(collection.queries) && collection.queries.some(
                q => String(q?.text || '').toLowerCase().includes(term)
            );
            return nameMatch || queryMatch;
        });
    }

    /**
     * Renders the collection cards inside the collections grid
     * @returns {string}
     */
    renderCollectionsGridItems() {
        const filtered = this.getFilteredCollections();
        const hasFilter = Boolean((this.collectionsFilter || '').trim());
        const cardsHtml = filtered.map(collection => {
            const active = collection.id === this.activeCollectionId;
            return `
                <button
                    type="button"
                    class="collection-card ${active ? 'active' : ''}"
                    id="collection-${this.escapeHtml(collection.id)}"
                    data-collection-id="${this.escapeHtml(collection.id)}"
                    aria-haspopup="dialog"
                    ${active ? 'aria-current="true"' : ''}
                >
                    <span class="collection-icon" aria-hidden="true">${this.escapeHtml(collection.icon)}</span>
                    <span class="collection-info">
                        <span class="collection-name" dir="auto">${this.escapeHtml(collection.name)}</span>
                        <span class="collection-count">${this.countLabel(collection)}</span>
                        ${active ? '<span class="collection-active">Saving searches here</span>' : ''}
                    </span>
                </button>
            `;
        }).join('');

        const emptyHtml = hasFilter && filtered.length === 0
            ? '<p class="filter-empty-state" role="status">No matching collections.</p>'
            : '';

        return `
            ${cardsHtml}
            ${emptyHtml}
            <button type="button" class="collection-card add-collection" id="addCollection">
                <span class="collection-icon" aria-hidden="true">+</span>
                <span class="collection-info">
                    <span class="collection-name">New Collection</span>
                </span>
            </button>
        `;
    }

    /**
     * Renders the collections section
     * @returns {string} HTML string for collections
     */
    renderCollections() {
        const filterValue = this.escapeHtml(this.collectionsFilter || '');
        return `
            <section class="collections-section" aria-labelledby="collectionsHeading">
                <div class="section-header">
                    <h2 id="collectionsHeading" class="section-title">Collections</h2>
                    <div class="section-header-controls">
                        ${this.collections.length > 0 ? `<input type="search" id="collectionsFilterInput" class="section-filter-input" aria-label="Filter collections" placeholder="Filter collections..." value="${filterValue}">` : ''}
                        <button type="button" class="section-action" id="manageCollections">Manage</button>
                    </div>
                </div>
                <div class="collections-grid" id="collectionsGrid">
                    ${this.renderCollectionsGridItems()}
                </div>
            </section>
        `;
    }

    /**
     * Updates the collections filter and refreshes the collections grid without losing input focus
     * @param {string} value
     * @returns {void}
     */
    setCollectionsFilter(value) {
        this.collectionsFilter = typeof value === 'string' ? value : '';
        const input = document.getElementById('collectionsFilterInput');
        if (input && input.value !== this.collectionsFilter) {
            input.value = this.collectionsFilter;
        }
        const grid = document.getElementById('collectionsGrid');
        if (grid) {
            grid.innerHTML = this.renderCollectionsGridItems();
            this.attachCollectionCardListeners();
        }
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
     * Renders the search history filter input when history is present
     * @returns {string}
     */
    renderHistoryFilter() {
        if (this.searchHistory.length === 0) return '';
        const filterValue = this.escapeHtml(this.historyFilter || '');
        return `
            <div class="history-filter-row">
                <input
                    type="search"
                    id="historyFilterInput"
                    class="section-filter-input"
                    aria-label="Filter recent searches"
                    placeholder="Filter recent searches..."
                    value="${filterValue}"
                >
            </div>
        `;
    }

    /**
     * Returns filtered history entries or default suggestions
     * @returns {{items: string[], filteredEmpty: boolean}}
     */
    getVisibleQuickActions() {
        const suggestions = [
            "What's the weather today?",
            "Latest tech news",
            "Stock market update",
            "Top headlines"
        ];
        if (this.searchHistory.length === 0) {
            return { items: suggestions, filteredEmpty: false };
        }
        const term = typeof this.historyFilter === 'string'
            ? this.historyFilter.trim().toLowerCase()
            : '';
        if (!term) {
            return { items: this.searchHistory.slice(0, 4), filteredEmpty: false };
        }
        const matches = this.searchHistory.filter(item => String(item).toLowerCase().includes(term));
        return { items: matches, filteredEmpty: matches.length === 0 };
    }

    /**
     * Renders quick action buttons
     * @returns {string} HTML string for quick actions
     */
    renderQuickActions() {
        const { items, filteredEmpty } = this.getVisibleQuickActions();
        if (filteredEmpty) {
            return '<p class="filter-empty-state" role="status">No matching recent searches.</p>';
        }
        return items.map(item =>
            `<button type="button" class="quick-action" dir="auto" data-query="${this.escapeHtml(item)}">${this.escapeHtml(this.truncate(item, 25))}</button>`
        ).join('');
    }

    /**
     * Updates the recent search filter and redraws quick actions in place
     * @param {string} value
     * @returns {void}
     */
    setHistoryFilter(value) {
        this.historyFilter = typeof value === 'string' ? value : '';
        const input = document.getElementById('historyFilterInput');
        if (input && input.value !== this.historyFilter) {
            input.value = this.historyFilter;
        }
        const container = document.getElementById('quickActions');
        if (container) {
            container.innerHTML = this.renderQuickActions();
            this.attachQuickActionListeners();
        }
    }

    /**
     * Attaches click handlers to quick-action chips
     * @returns {void}
     */
    attachQuickActionListeners() {
        document.querySelectorAll('#quickActions .quick-action').forEach(button => {
            button.addEventListener('click', (e) => {
                const query = e.currentTarget.dataset.query;
                const searchInput = document.getElementById('searchInput');
                if (searchInput) searchInput.value = query;
                this.performSearch(query);
            });
        });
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

        const suggestions = document.getElementById('searchSuggestions');
        if (searchInput && suggestions) {
            this.suggestionList = new SuggestionList(searchInput, suggestions, chosen => this.openSuggestion(chosen));
            // The popup may have cleared the history or saved a summary since the last look
            searchInput.addEventListener('focus', () => this.loadSuggestions());
            this.loadSuggestions();
        }

        searchModeToggle?.addEventListener('click', () => {
            this.toggleSearchMode();
        });

        document.getElementById('stopSearchBtn')?.addEventListener('click', () => this.stopAnswer());

        document.getElementById('historyFilterInput')?.addEventListener('input', (e) => {
            this.setHistoryFilter(e.target.value);
        });

        this.attachQuickActionListeners();
        this.attachToolbarListeners();

        document.getElementById('closeCollectionBtn')?.addEventListener('click', () => {
            document.getElementById('collectionModal')?.close();
        });
        document.getElementById('closeShortcutsBtn')?.addEventListener('click', () => {
            this.closeShortcutsDialog();
        });
        document.getElementById('shortcutsDialog')?.addEventListener('close', () => {
            this.restoreFocusAfterShortcuts();
        });

        if (!this._globalListenersAttached) {
            this._globalListenersAttached = true;
            this._boundKeydown = (e) => this.handleGlobalKeydown(e);
            this._boundOutsideClick = (e) => this.handleOutsideClick(e);
            document.addEventListener('keydown', this._boundKeydown);
            document.addEventListener('click', this._boundOutsideClick);
        }

        this.attachAPIKeyListeners();
    }

    /**
     * Attaches event listeners for the provider quick-switcher and shortcuts button
     * @returns {void}
     */
    attachToolbarListeners() {
        const switcherBtn = document.getElementById('providerSwitcherBtn');
        const switcherMenu = document.getElementById('providerSwitcherMenu');

        switcherBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleProviderSwitcher();
        });

        switcherBtn?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                this.openProviderSwitcher({ focusIndex: e.key === 'ArrowUp' ? -1 : 0 });
            }
        });

        switcherMenu?.addEventListener('keydown', (e) => {
            this.handleProviderMenuKeydown(e);
        });

        document.querySelectorAll('.provider-option[data-provider]').forEach(option => {
            option.addEventListener('click', () => {
                this.selectProvider(option.dataset.provider);
            });
        });

        document.getElementById('configureProviderBtn')?.addEventListener('click', () => {
            this.closeProviderSwitcher({ restoreFocus: false });
            this.showAPIKeyPrompt();
        });

        document.getElementById('shortcutsHelpBtn')?.addEventListener('click', () => {
            this.openShortcutsDialog();
        });
    }

    /**
     * Attaches collection card click listeners inside #collectionsGrid
     * @returns {void}
     */
    attachCollectionCardListeners() {
        document.querySelectorAll('.collection-card[data-collection-id]').forEach(card => {
            card.addEventListener('click', () => this.openCollection(Number(card.dataset.collectionId)));
        });
        document.getElementById('addCollection')?.addEventListener('click', () => this.createNewCollection());
    }

    /**
     * Attaches event listeners to favorites, frequent sites and collections
     * @returns {void}
     */
    attachSiteListeners() {
        this.attachCollectionCardListeners();
        document.getElementById('manageCollections')?.addEventListener('click', () => this.manageCollections());
        document.getElementById('collectionsFilterInput')?.addEventListener('input', (e) => {
            this.setCollectionsFilter(e.target.value);
        });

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
     * Returns true when the event target is a text-entry control
     * @param {EventTarget|null} target
     * @returns {boolean}
     */
    isEditableTarget(target) {
        if (!target || typeof target !== 'object') return false;
        const tag = String(target.tagName || '').toUpperCase();
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
    }

    /**
     * Returns true if any modal dialog is currently open
     * @returns {boolean}
     */
    hasOpenModalDialog() {
        const openDialogs = document.querySelectorAll?.('dialog[open]') || [];
        if (openDialogs.length > 0) return true;
        return Boolean(
            document.getElementById('collectionModal')?.open ||
            document.getElementById('apiKeyDialog')?.open ||
            document.getElementById('shortcutsDialog')?.open
        );
    }

    /**
     * Moves focus to the search input, optionally selecting its text
     * @param {{select?: boolean}} [options]
     * @returns {void}
     */
    focusSearchInput({ select = false } = {}) {
        const input = document.getElementById('searchInput');
        if (!input) return;
        input.focus?.();
        if (select && typeof input.select === 'function') {
            input.select();
        }
    }

    /**
     * Handles global keyboard shortcuts for search, mode switching, help, and Escape dismissal
     * @param {KeyboardEvent} event
     * @returns {void}
     */
    handleGlobalKeydown(event) {
        const key = String(event?.key || '');
        const code = String(event?.code || '');

        if (key === 'Escape') {
            if (this.providerMenuOpen) {
                event.preventDefault?.();
                this.closeProviderSwitcher({ restoreFocus: true });
                return;
            }
            const shortcutsDialog = document.getElementById('shortcutsDialog');
            if (shortcutsDialog?.open) {
                event.preventDefault?.();
                this.closeShortcutsDialog();
                return;
            }
            if (this.hasOpenModalDialog()) {
                return;
            }
            if (this.answerInProgress) {
                event.preventDefault?.();
                this.stopAnswer();
                return;
            }
            if (this.editingFavorites) {
                event.preventDefault?.();
                this.editingFavorites = false;
                this.refreshSites();
                document.getElementById('editFavorites')?.focus?.();
                return;
            }
            if (event.target?.id === 'historyFilterInput' && this.historyFilter) {
                event.preventDefault?.();
                this.setHistoryFilter('');
                return;
            }
            if (event.target?.id === 'collectionsFilterInput' && this.collectionsFilter) {
                event.preventDefault?.();
                this.setCollectionsFilter('');
                return;
            }
            if (event.target?.id === 'searchInput' && event.target.value) {
                event.preventDefault?.();
                event.target.value = '';
                return;
            }
            return;
        }

        if (this.hasOpenModalDialog()) {
            return;
        }

        if ((event.metaKey || event.ctrlKey) && !event.altKey && key.toLowerCase() === 'k') {
            event.preventDefault?.();
            if (this.providerMenuOpen) this.closeProviderSwitcher({ restoreFocus: false });
            this.focusSearchInput({ select: true });
            return;
        }

        if (event.altKey && !event.ctrlKey && !event.metaKey) {
            let nextMode = null;
            if (key === '1' || code === 'Digit1') nextMode = 'smart';
            else if (key === '2' || code === 'Digit2') nextMode = 'ai';
            else if (key === '3' || code === 'Digit3') nextMode = 'web';

            if (nextMode) {
                event.preventDefault?.();
                this.setSearchMode(nextMode);
                return;
            }
        }

        if (this.isEditableTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }

        if (key === '/') {
            event.preventDefault?.();
            if (this.providerMenuOpen) this.closeProviderSwitcher({ restoreFocus: false });
            this.focusSearchInput();
            return;
        }

        if (key === '?') {
            event.preventDefault?.();
            if (this.providerMenuOpen) this.closeProviderSwitcher({ restoreFocus: false });
            this.openShortcutsDialog();
        }
    }

    /**
     * Closes the provider switcher when clicking outside it
     * @param {MouseEvent} event
     * @returns {void}
     */
    handleOutsideClick(event) {
        if (!this.providerMenuOpen) return;
        const container = document.getElementById('providerSwitcher');
        if (container && typeof container.contains === 'function' && container.contains(event.target)) {
            return;
        }
        this.closeProviderSwitcher({ restoreFocus: false });
    }

    /**
     * Toggles the AI provider quick-switcher menu
     * @returns {void}
     */
    toggleProviderSwitcher() {
        if (this.providerMenuOpen) {
            this.closeProviderSwitcher({ restoreFocus: true });
        } else {
            this.openProviderSwitcher();
        }
    }

    /**
     * Opens the AI provider quick-switcher menu
     * @param {{focusIndex?: number}} [options]
     * @returns {void}
     */
    openProviderSwitcher({ focusIndex } = {}) {
        const btn = document.getElementById('providerSwitcherBtn');
        const menu = document.getElementById('providerSwitcherMenu');
        if (!btn || !menu) return;
        this.providerMenuOpen = true;
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');

        const items = [...(menu.querySelectorAll?.('[role^="menuitem"]') || [])];
        if (items.length > 0) {
            let target = null;
            if (typeof focusIndex === 'number') {
                target = focusIndex < 0 ? items[items.length - 1] : items[focusIndex];
            } else {
                target = items.find(el => el.getAttribute?.('aria-checked') === 'true') || items[0];
            }
            target?.focus?.();
        }
    }

    /**
     * Closes the AI provider quick-switcher menu
     * @param {{restoreFocus?: boolean}} [options]
     * @returns {void}
     */
    closeProviderSwitcher({ restoreFocus = false } = {}) {
        const btn = document.getElementById('providerSwitcherBtn');
        const menu = document.getElementById('providerSwitcherMenu');
        this.providerMenuOpen = false;
        if (menu) menu.hidden = true;
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            if (restoreFocus) btn.focus?.();
        }
    }

    /**
     * Supports ArrowUp/ArrowDown/Home/End navigation inside the provider switcher menu
     * @param {KeyboardEvent} event
     * @returns {void}
     */
    handleProviderMenuKeydown(event) {
        const menu = document.getElementById('providerSwitcherMenu');
        if (!menu) return;
        const items = [...(menu.querySelectorAll?.('[role^="menuitem"]') || [])];
        if (items.length === 0) return;

        const currentIndex = items.indexOf(document.activeElement);
        let nextIndex = null;
        if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1 + items.length) % items.length;
        else if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + items.length) % items.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = items.length - 1;

        if (nextIndex !== null) {
            event.preventDefault?.();
            items[nextIndex]?.focus?.();
        }
    }

    /**
     * Switches the active AI provider without reloading or losing the in-progress search query
     * @param {string} providerId
     * @returns {Promise<boolean>}
     */
    async selectProvider(providerId) {
        const normalized = typeof providerId === 'string' ? providerId.trim().toLowerCase() : '';
        if (!Object.prototype.hasOwnProperty.call(AI_PROVIDERS, normalized)) {
            return false;
        }

        const searchInput = document.getElementById('searchInput');
        const preservedQuery = searchInput ? searchInput.value : '';

        this.activeProvider = normalized;
        await browser.storage.session.set({ aiProvider: normalized });
        const state = await this.loadProviderState();
        this.providerConfigs = state.configs;
        this.apiKey = state.apiKey;

        this.updateProviderSwitcherUI();
        this.closeProviderSwitcher({ restoreFocus: false });

        if (searchInput) {
            searchInput.value = preservedQuery;
            searchInput.focus?.();
        }

        const meta = AI_PROVIDERS[normalized];
        showToast(this.isProviderConfigured(normalized)
            ? `Switched AI provider to ${meta.name}`
            : `Switched to ${meta.name} — add an API key to use AI search`);
        return true;
    }

    /**
     * Updates the provider switcher badge and menu checked states in place
     * @returns {void}
     */
    updateProviderSwitcherUI() {
        const container = document.getElementById('providerSwitcher');
        if (!container) return;
        const activeId = this.getActiveProviderId();
        const activeMeta = AI_PROVIDERS[activeId] || AI_PROVIDERS[DEFAULT_AI_PROVIDER];
        const configured = this.isProviderConfigured(activeId);

        const btn = document.getElementById('providerSwitcherBtn');
        if (btn) {
            btn.setAttribute('aria-label', `AI provider: ${activeMeta.name}${configured ? ' (ready)' : ' (needs API key)'}`);
            const nameEl = btn.querySelector?.('.provider-badge-name');
            if (nameEl) nameEl.textContent = activeMeta.name;
            const dotEl = btn.querySelector?.('.provider-status-dot');
            if (dotEl) dotEl.classList.toggle('configured', configured);
        }

        const menu = document.getElementById('providerSwitcherMenu');
        const options = menu?.querySelectorAll?.('.provider-option[data-provider]') || [];
        options.forEach(option => {
            const id = option.dataset.provider;
            const hasKey = this.isProviderConfigured(id);
            option.setAttribute('aria-checked', id === activeId ? 'true' : 'false');
            const stateEl = option.querySelector?.('.provider-option-state');
            if (stateEl) {
                stateEl.textContent = hasKey ? 'Ready' : 'Needs key';
                stateEl.classList.toggle('configured', hasKey);
            }
        });
    }

    /**
     * Opens the keyboard shortcuts help dialog and remembers focus for restoration
     * @returns {void}
     */
    openShortcutsDialog() {
        const dialog = document.getElementById('shortcutsDialog');
        if (!dialog || dialog.open) return;
        this.lastFocusBeforeShortcuts = document.activeElement || null;
        openDialog(dialog);
    }

    /**
     * Closes the keyboard shortcuts help dialog and restores focus
     * @returns {void}
     */
    closeShortcutsDialog() {
        const dialog = document.getElementById('shortcutsDialog');
        if (dialog?.open) {
            dialog.close();
        }
        this.restoreFocusAfterShortcuts();
    }

    /**
     * Restores focus to the element active before the shortcuts dialog opened
     * @returns {void}
     */
    restoreFocusAfterShortcuts() {
        const previous = this.lastFocusBeforeShortcuts;
        this.lastFocusBeforeShortcuts = null;
        if (previous && previous !== document.body && previous.isConnected !== false) {
            previous.focus?.();
        } else if (previous?.id) {
            document.getElementById(previous.id)?.focus?.();
        } else {
            document.getElementById('searchInput')?.focus?.();
        }
    }

    /**
     * Sets the search mode directly while preserving any in-progress query
     * @param {'smart'|'ai'|'web'} mode
     * @returns {boolean}
     */
    setSearchMode(mode) {
        if (mode !== 'smart' && mode !== 'ai' && mode !== 'web') {
            return false;
        }
        this.searchMode = mode;
        browser.storage.local.set({ searchMode: this.searchMode });

        const toggle = document.getElementById('searchModeToggle');
        if (toggle) {
            toggle.classList.toggle('active', this.searchMode === 'ai');
            toggle.setAttribute('aria-pressed', this.searchMode === 'ai' ? 'true' : 'false');
            toggle.setAttribute('aria-label', `Search mode: ${this.getSearchModeLabel()}`);
            const span = toggle.querySelector?.('span');
            if (span) span.textContent = this.getSearchModeLabel();
        }

        const input = document.getElementById('searchInput');
        if (input) {
            input.placeholder = this.getSearchPlaceholder();
        }
        return true;
    }

    /**
     * Toggles between search modes (smart/ai/web)
     * @returns {void}
     */
    toggleSearchMode() {
        const modes = ['smart', 'ai', 'web'];
        const currentIndex = modes.indexOf(this.searchMode);
        this.setSearchMode(modes[(currentIndex + 1) % modes.length]);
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
     * Suggests past searches and known sites that match what is typed
     * @param {string} query - The current search query
     * @returns {void}
     */
    handleSearchInput(query) {
        this.suggestionList?.show(rankSuggestions(this.suggestionIndex, query));
    }

    /**
     * Reads what suggestions are made from. A failure leaves the search box working without them.
     * @returns {Promise<void>}
     */
    async loadSuggestions() {
        try {
            const stored = await browser.storage.local.get([
                'searchHistory', 'collections', 'favorites', 'frequentlyVisited', 'savedSummaries'
            ]);
            // Until they are first changed, the default favorites are not in storage
            this.suggestionIndex = buildSuggestionIndex({ ...stored, favorites: stored.favorites ?? this.favorites });
        } catch (error) {
            console.error('Could not load suggestions:', error);
        }
    }

    /**
     * Opens a suggested site, or runs a suggested search in the current mode
     * @param {import('./search-suggestions.js').Suggestion} suggestion
     * @returns {Promise<void>}
     */
    async openSuggestion(suggestion) {
        if (suggestion.type === 'search') {
            document.getElementById('searchInput').value = suggestion.title;
            return this.performSearch(suggestion.title);
        }
        if (!isSafeHttpUrl(suggestion.url)) return;
        try {
            // Leaving the page stops its work, so save first
            await this.storage.trackVisit(suggestion.url, suggestion.title);
        } catch (error) {
            console.error('Could not track the visit:', error);
        }
        window.location.href = suggestion.url;
    }

    /**
     * Performs a search based on the query
     * @param {string} query - The search query
     * @returns {Promise<void>}
     */
    async performSearch(rawQuery) {
        const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
        if (!query || this.isLoading) return;
        
        this.suggestionList?.close();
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
        if (!leaving) await this.loadSuggestions();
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
     * Performs an AI search using the configured AI provider, showing the answer as it is written
     * @param {string} query - The search query
     * @returns {Promise<boolean>} False when no answer was shown: there is no API key, or the
     *     person stopped the search before any text arrived
     */
    async performAISearch(query) {
        const config = await this.getProviderConfig();
        if (!config.apiKey) {
            this.showAPIKeyPrompt();
            return false;
        }

        const inProgress = new AbortController();
        this.setAnswerInProgress(inProgress);
        let soFar = null;
        let drawSoFar = null;
        let result;
        let notice = '';
        try {
            result = await streamAISearch(query, config, {
                signal: inProgress.signal,
                onUpdate: update => {
                    soFar = update;
                    // The first piece can be blank, and an empty card says less than the spinner
                    if (!drawSoFar && update.answer.trim()) drawSoFar = this.showAnswerInProgress(query);
                    drawSoFar?.(update.answer);
                }
            });
            if (result.truncated) notice = 'The answer reached the length limit and may be incomplete.';
        } catch (error) {
            if (inProgress.signal.aborted) {
                if (!soFar?.answer.trim()) return false;
                result = soFar;
                notice = 'You stopped this answer before it was finished.';
            } else if (error instanceof AnswerInterruptedError) {
                console.error('AI answer interrupted:', error);
                result = error.partial;
                notice = `This answer is incomplete. ${error.message}`;
            } else {
                console.error('AI Search error:', error);
                throw error;
            }
        } finally {
            this.setAnswerInProgress(null);
        }

        this.displayResults(query, result.answer, result.sources, { notice, replacesDraft: Boolean(drawSoFar) });
        this.generateCopilotSuggestions(query, result.answer);
        return true;
    }

    /**
     * Stops the answer being written and keeps the text that has arrived
     * @returns {void}
     */
    stopAnswer() {
        this.answerInProgress?.abort();
    }

    /**
     * Shows or hides the Stop button and tells screen readers to wait for the whole answer
     * @param {AbortController|null} inProgress
     * @returns {void}
     */
    setAnswerInProgress(inProgress) {
        this.answerInProgress = inProgress;
        document.getElementById('resultsSection')?.setAttribute('aria-busy', String(Boolean(inProgress)));
        const stopButton = document.getElementById('stopSearchBtn');
        if (!stopButton) return;
        // Hiding a focused button would drop the keyboard position
        if (!inProgress && document.activeElement === stopButton) this.focusSearchInput();
        stopButton.hidden = !inProgress;
    }

    /**
     * Replaces the spinner with a card that fills in as the answer arrives. Finished
     * paragraphs are drawn once and only the last one is redrawn, at most once a frame, so a
     * long answer costs no more per piece than a short one.
     * @param {string} query
     * @returns {(answer: string) => void} Draws the answer so far
     */
    showAnswerInProgress(query) {
        const card = this.createElement('div', 'result-card');
        const header = this.createElement('div', 'result-header');
        const title = this.createElement('h2', '', query);
        title.dir = 'auto';
        header.appendChild(title);
        card.appendChild(header);

        const content = this.createElement('div', 'result-content');
        const finished = this.createElement('div', '');
        const unfinished = this.createElement('div', 'answer-in-progress');
        content.appendChild(finished);
        content.appendChild(unfinished);
        card.appendChild(content);

        const resultsSection = document.getElementById('resultsSection');
        resultsSection.innerHTML = '';
        resultsSection.appendChild(card);
        this.hideLoading();

        let latest = '';
        let finishedLength = 0;
        let waiting = false;
        const draw = () => {
            waiting = false;
            const lastBreak = latest.lastIndexOf('\n\n');
            if (lastBreak >= finishedLength) {
                this.formatAnswerToElement(finished, latest.slice(finishedLength, lastBreak));
                finishedLength = lastBreak + 2;
            }
            unfinished.innerHTML = '';
            this.formatAnswerToElement(unfinished, latest.slice(finishedLength));
        };
        return answer => {
            latest = answer;
            if (waiting) return;
            waiting = true;
            nextFrame(draw);
        };
    }

    /**
     * Formats an AI search answer and its safe citations as Markdown
     * @param {string} query
     * @param {string} answer
     * @param {Array<string|{url: string, title?: string}>} [sources]
     * @returns {string}
     */
    formatAnswerAsMarkdown(query, answer, sources = []) {
        const sections = [];
        const cleanQuery = String(query ?? '').trim();
        const cleanAnswer = String(answer ?? '').trim();
        if (cleanQuery) sections.push(`## ${cleanQuery}`);
        if (cleanAnswer) sections.push(cleanAnswer);

        const safeSources = (Array.isArray(sources) ? sources : [])
            .map(source => {
                if (typeof source === 'string') {
                    const url = this.safeUrl(source);
                    return url === '#' ? null : { title: this.extractDomain(url), url };
                }
                const url = this.safeUrl(source?.url);
                if (url === '#') return null;
                const title = String(source?.title || this.extractDomain(url)).trim() || this.extractDomain(url);
                return { title, url };
            })
            .filter(Boolean);

        if (safeSources.length > 0) {
            const list = safeSources.map((source, index) => `${index + 1}. [${source.title}](${source.url})`).join('\n');
            sections.push(`### Sources\n${list}`);
        }
        return sections.join('\n\n');
    }

    /**
     * Copies the current AI answer as Markdown to the clipboard
     * @param {string} query
     * @param {string} answer
     * @param {Array<string|{url: string, title?: string}>} sources
     * @param {HTMLButtonElement} [button]
     * @returns {Promise<boolean>}
     */
    async copyAnswerAsMarkdown(query, answer, sources, button) {
        const markdown = this.formatAnswerAsMarkdown(query, answer, sources);
        try {
            if (!navigator?.clipboard?.writeText) {
                throw new Error('Clipboard unavailable');
            }
            await navigator.clipboard.writeText(markdown);
            if (button) {
                button.textContent = 'Copied';
                clearTimeout(this._copyResetTimer);
                this._copyResetTimer = setTimeout(() => {
                    if (button.isConnected !== false) {
                        button.textContent = 'Copy Markdown';
                    }
                }, 2000);
                this._copyResetTimer?.unref?.();
            }
            showToast('Copied answer as Markdown');
            return true;
        } catch (error) {
            console.error('Could not copy answer:', error);
            showToast('Could not copy answer');
            return false;
        }
    }

    /**
     * Displays search results in the UI
     * @param {string} query - The original query
     * @param {string} answer - The AI-generated answer
     * @param {Array<string|{url: string, title: string}>} sources - Source citations
     * @param {Object} [options]
     * @param {string} [options.notice] - Why the answer is not whole
     * @param {boolean} [options.replacesDraft] - The answer is already on screen, so it does
     *     not slide in again
     * @returns {void}
     */
    displayResults(query, answer, sources = [], { notice = '', replacesDraft = false } = {}) {
        this.lastResult = { query, answer, sources };
        const resultsSection = document.getElementById('resultsSection');
        const resultCard = document.createElement('div');
        resultCard.className = replacesDraft ? 'result-card replaces-draft' : 'result-card';

        const header = document.createElement('div');
        header.className = 'result-header';

        const title = document.createElement('h2');
        title.dir = 'auto';
        title.textContent = query;
        header.appendChild(title);

        const actions = document.createElement('div');
        actions.className = 'result-actions';

        const copyButton = document.createElement('button');
        copyButton.id = 'copyAnswerBtn';
        copyButton.className = 'result-action-btn copy-markdown-btn';
        copyButton.type = 'button';
        copyButton.textContent = 'Copy Markdown';
        copyButton.addEventListener('click', () => {
            this.copyAnswerAsMarkdown(query, answer, sources, copyButton);
        });
        actions.appendChild(copyButton);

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
        actions.appendChild(addButton);

        header.appendChild(actions);
        resultCard.appendChild(header);

        const content = document.createElement('div');
        content.className = 'result-content';
        this.formatAnswerToElement(content, answer);
        resultCard.appendChild(content);
        if (notice) resultCard.appendChild(this.createElement('p', 'result-notice', notice));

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
        const content = [];
        if (collection.queries?.length > 0) {
            const saved = this.createElement('ul', 'collection-queries');
            const emptyFilter = this.createElement('p', 'filter-empty-state', 'No matching saved searches.');
            emptyFilter.setAttribute('role', 'status');
            emptyFilter.style.display = 'none';

            const renderQueries = (filterTerm = '') => {
                const term = String(filterTerm || '').trim().toLowerCase();
                saved.innerHTML = '';
                const matches = term
                    ? collection.queries.filter(query => String(query?.text || '').toLowerCase().includes(term))
                    : collection.queries;
                matches.forEach(query => {
                    const button = this.createButton('query-item', '', () => this.rerunSearch(query.text));
                    const text = this.createElement('span', 'query-text', query.text);
                    text.dir = 'auto';
                    button.appendChild(text);
                    button.appendChild(this.createElement('span', 'query-date', new Date(query.timestamp).toLocaleDateString()));
                    const item = this.createElement('li', '');
                    item.appendChild(button);
                    saved.appendChild(item);
                });
                emptyFilter.style.display = matches.length === 0 ? 'block' : 'none';
            };

            if (collection.queries.length > 1) {
                const filterInput = document.createElement('input');
                filterInput.type = 'search';
                filterInput.id = 'collectionQueryFilter';
                filterInput.className = 'text-field';
                filterInput.placeholder = 'Filter saved searches...';
                filterInput.setAttribute('aria-label', 'Filter saved searches');
                filterInput.addEventListener('input', (e) => renderQueries(e.target.value));
                content.push(filterInput);
            }

            renderQueries('');
            content.push(saved, emptyFilter);
        } else {
            content.push(this.createElement('p', 'empty-collection', active
                ? 'No saved searches yet. Your next search is saved here.'
                : 'No saved searches yet. Search into this collection to save what you look for.'));
        }

        const toggle = active
            ? this.createButton('secondary-button', 'Stop searching into this collection', () => this.setActiveCollection(null))
            : this.createButton('primary-button', 'Search into this collection', () => this.setActiveCollection(collectionId));
        content.push(toggle);
        this.showCollectionDialog(`${collection.icon} ${collection.name}`, content, 'collection');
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
     * Loads the active provider and all stored per-provider configs from session storage
     * @returns {Promise<{provider: string, apiKey: string|undefined, baseURL: string, model: string, configs: Record<string, {apiKey?: string, baseURL?: string, model?: string}>}>}
     */
    async loadProviderState() {
        const result = await browser.storage.session.get(['aiProvider', 'providerConfigs', 'perplexityAPIKey']);
        const rawProvider = typeof result?.aiProvider === 'string' && result.aiProvider.trim()
            ? result.aiProvider.trim().toLowerCase()
            : DEFAULT_AI_PROVIDER;
        const provider = Object.prototype.hasOwnProperty.call(AI_PROVIDERS, rawProvider)
            ? rawProvider
            : DEFAULT_AI_PROVIDER;
        const rawConfigs = result?.providerConfigs && typeof result.providerConfigs === 'object'
            ? result.providerConfigs
            : {};
        const configs = { ...rawConfigs };
        if (result?.perplexityAPIKey && !configs[DEFAULT_AI_PROVIDER]?.apiKey) {
            configs[DEFAULT_AI_PROVIDER] = {
                ...(configs[DEFAULT_AI_PROVIDER] || {}),
                apiKey: result.perplexityAPIKey
            };
        }
        const entry = configs[provider] && typeof configs[provider] === 'object' ? configs[provider] : {};
        const apiKey = entry.apiKey || (provider === DEFAULT_AI_PROVIDER ? result?.perplexityAPIKey : undefined);
        return {
            provider,
            apiKey,
            baseURL: typeof entry.baseURL === 'string' ? entry.baseURL : '',
            model: typeof entry.model === 'string' ? entry.model : '',
            configs
        };
    }

    /**
     * Gets the stored provider configuration from session storage
     * @returns {Promise<{provider: string, apiKey: string|undefined, baseURL: string, model: string}>}
     */
    async getProviderConfig() {
        const { provider, apiKey, baseURL, model } = await this.loadProviderState();
        return { provider, apiKey, baseURL, model };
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
        const [config, { apiKeyPromptDismissed }] = await Promise.all([
            this.getProviderConfig(),
            browser.storage.session.get(['apiKeyPromptDismissed'])
        ]);
        if (!config.apiKey && !apiKeyPromptDismissed) {
            this.showAPIKeyPrompt();
        }
    }

    /**
     * Syncs API key setup dialog labels and fields for a given provider
     * @param {string} providerId
     * @returns {void}
     */
    syncProviderDialogFields(providerId) {
        const meta = AI_PROVIDERS[providerId] || AI_PROVIDERS.perplexity;
        const providerSelect = document.getElementById('providerSelect');
        const baseUrlLabel = document.getElementById('providerBaseUrlLabel');
        const baseUrlInput = document.getElementById('providerBaseUrlInput');
        const modelInput = document.getElementById('providerModelInput');
        const apiKeyFieldLabel = document.getElementById('apiKeyFieldLabel');
        const apiKeyInput = document.getElementById('apiKeyInput');
        const signupLink = document.getElementById('providerSignupLink');
        const problem = document.getElementById('apiKeyProblem');
        const saved = this.providerConfigs?.[meta.id] || {};

        if (providerSelect && providerSelect.value !== meta.id) {
            providerSelect.value = meta.id;
        }
        if (baseUrlLabel) {
            baseUrlLabel.style.display = meta.id === 'custom' ? 'flex' : 'none';
        }
        if (baseUrlInput) {
            baseUrlInput.value = typeof saved.baseURL === 'string' ? saved.baseURL : '';
        }
        if (modelInput) {
            modelInput.placeholder = meta.defaultModel
                ? `Model (optional, default: ${meta.defaultModel})`
                : 'Model name (required)';
            modelInput.value = typeof saved.model === 'string' ? saved.model : '';
        }
        if (apiKeyFieldLabel) {
            apiKeyFieldLabel.textContent = `${meta.name} API key`;
        }
        if (apiKeyInput) {
            apiKeyInput.placeholder = `Enter your ${meta.name} API key`;
            apiKeyInput.value = typeof saved.apiKey === 'string' ? saved.apiKey : '';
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
    }

    /**
     * Shows the API key setup dialog
     * @returns {void}
     */
    showAPIKeyPrompt() {
        this.syncProviderDialogFields(this.getActiveProviderId());
        openDialog(document.getElementById('apiKeyDialog'));
    }

    /**
     * Attaches event listeners to the API key setup dialog
     * @returns {void}
     */
    attachAPIKeyListeners() {
        const dialog = document.getElementById('apiKeyDialog');
        const providerSelect = document.getElementById('providerSelect');
        const baseUrlInput = document.getElementById('providerBaseUrlInput');
        const modelInput = document.getElementById('providerModelInput');
        const apiKeyInput = document.getElementById('apiKeyInput');
        const problem = document.getElementById('apiKeyProblem');

        if (providerSelect) {
            providerSelect.addEventListener('change', () => {
                this.syncProviderDialogFields(providerSelect.value);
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

            // Always record the provider and its config: an older entry would otherwise win over this key.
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
        const nextHistory = [query, ...others].slice(0, 10);
        await browser.storage.local.set({ searchHistory: nextHistory });
        this.searchHistory = nextHistory;
        const filterContainer = document.getElementById('historyFilterContainer');
        if (filterContainer && !document.getElementById('historyFilterInput')) {
            filterContainer.innerHTML = this.renderHistoryFilter();
            document.getElementById('historyFilterInput')?.addEventListener('input', (e) => {
                this.setHistoryFilter(e.target.value);
            });
        }
        const quickActions = document.getElementById('quickActions');
        if (quickActions) {
            quickActions.innerHTML = this.renderQuickActions();
            this.attachQuickActionListeners();
        }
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
            return u.hostname.startsWith('www.') ? u.hostname.slice(4) : u.hostname;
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
