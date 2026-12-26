// Nova Shared Utilities
// Shared between popup and new tab for consistent functionality

/**
 * @typedef {Object} SearchResult
 * @property {'navigate'|'search'|'ai'} type - The type of search result
 * @property {string} [url] - The URL to navigate to (for navigate/search types)
 * @property {string} [query] - The query string (for AI type)
 */

/**
 * @typedef {Object} AISearchResult
 * @property {string} answer - The AI-generated answer
 * @property {Array<string|{url: string, title: string}>} sources - Source citations
 */

/** @class NovaSearch - Handles search logic and routing */
export class NovaSearch {
    constructor() {
        /** @type {Object.<string, string>} Map of site shortcuts to URLs */
        this.commonSites = {
            // Search engines
            'google': 'https://www.google.com',
            'bing': 'https://www.bing.com',
            'duckduckgo': 'https://duckduckgo.com',
            'ddg': 'https://duckduckgo.com',
            
            // Social media
            'facebook': 'https://www.facebook.com',
            'fb': 'https://www.facebook.com',
            'twitter': 'https://twitter.com',
            'x': 'https://x.com',
            'instagram': 'https://www.instagram.com',
            'ig': 'https://www.instagram.com',
            'linkedin': 'https://www.linkedin.com',
            'reddit': 'https://www.reddit.com',
            'youtube': 'https://www.youtube.com',
            'yt': 'https://www.youtube.com',
            'tiktok': 'https://www.tiktok.com',
            
            // Developer
            'github': 'https://github.com',
            'gh': 'https://github.com',
            'gitlab': 'https://gitlab.com',
            'stackoverflow': 'https://stackoverflow.com',
            'so': 'https://stackoverflow.com',
            'npm': 'https://www.npmjs.com',
            'mdn': 'https://developer.mozilla.org',
            
            // Productivity
            'gmail': 'https://mail.google.com',
            'drive': 'https://drive.google.com',
            'notion': 'https://www.notion.so',
            'slack': 'https://slack.com',
            'figma': 'https://www.figma.com',
            
            // Shopping
            'amazon': 'https://www.amazon.com',
            'ebay': 'https://www.ebay.com',
            'etsy': 'https://www.etsy.com',
            
            // News
            'cnn': 'https://www.cnn.com',
            'bbc': 'https://www.bbc.com',
            'nytimes': 'https://www.nytimes.com',
            'nyt': 'https://www.nytimes.com',
            
            // AI/Tech
            'openai': 'https://openai.com',
            'chatgpt': 'https://chat.openai.com',
            'perplexity': 'https://www.perplexity.ai',
            'anthropic': 'https://www.anthropic.com',
            'claude': 'https://claude.ai',
            
            // Entertainment
            'netflix': 'https://www.netflix.com',
            'spotify': 'https://www.spotify.com',
            'twitch': 'https://www.twitch.tv',
            
            // Apple
            'apple': 'https://www.apple.com',
            'icloud': 'https://www.icloud.com',
            'appstore': 'https://apps.apple.com'
        };
    }

    /**
     * Determines the type of search to perform based on query
     * @param {string} query - The search query
     * @param {'smart'|'ai'|'web'} mode - The search mode
     * @returns {'direct'|'web'|'ai'} The determined search type
     */
    determineSearchType(query, mode = 'smart') {
        if (mode === 'web') return 'web';
        if (mode === 'ai') return 'ai';
        
        const trimmedQuery = query.trim().toLowerCase();
        
        // Check if it's a known site shortcut
        if (Object.prototype.hasOwnProperty.call(this.commonSites, trimmedQuery)) {
            return 'direct';
        }
        
        // Check for URL patterns
        const urlPatterns = [
            /^(https?:\/\/)/i,
            /^www\./i,
            /\.(com|org|net|edu|gov|io|co|uk|ca|de|fr|au|jp|cn|in|br|mx|ru|it|es|nl|se|no|dk|fi|pl|kr|tw|hk|sg|my|th|vn|id|ph|nz|za|eg|ng|ke|ma|tn|gh|et|ug|tz|zm|zw|bw|mz|na|sz|ls|mw|rw|bi|dj|so|er|sd|ss|ly|td|cf|cm|gq|ga|cg|cd|ao|zm|zw|bw|mz|na|sz|ls|mw|rw|bi|dj|so|er|sd|ss|ly|td|cf|cm|gq|ga|cg|cd|ao)$/i,
            /^localhost/i,
            /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/  // IP address
        ];
        
        if (urlPatterns.some(pattern => pattern.test(trimmedQuery))) {
            return 'web';
        }
        
        // Navigation commands
        const navigationPhrases = [
            /^(go to|navigate to|open|visit|browse to)\b/i,
            /^(www\.|https?:\/\/)/i
        ];
        
        if (navigationPhrases.some(pattern => pattern.test(trimmedQuery))) {
            return 'web';
        }
        
        // Check for search operators (indicates web search intent)
        const searchOperators = [
            /\bsite:/i,
            /\bfiletype:/i,
            /\binurl:/i,
            /\bintitle:/i,
            /".*"/  // Quoted search
        ];
        
        if (searchOperators.some(pattern => pattern.test(trimmedQuery))) {
            return 'web';
        }
        
        // Question patterns - use AI
        const questionPatterns = [
            /^(what|when|where|who|why|how|is|are|can|could|should|would|will|do|does|did)\b/i,
            /\?$/,  // Ends with question mark
            /\b(explain|describe|tell me|help|guide|tutorial|definition|meaning)\b/i
        ];
        
        if (questionPatterns.some(pattern => pattern.test(trimmedQuery))) {
            return 'ai';
        }
        
        // Single word that's not a domain - likely a web search
        if (!trimmedQuery.includes(' ') && !trimmedQuery.includes('.')) {
            return 'web';
        }
        
        // Default to AI for complex queries
        return 'ai';
    }

    /**
     * Performs a search based on the query and mode
     * @param {string} query - The search query
     * @param {'smart'|'ai'|'web'} mode - The search mode
     * @returns {Promise<SearchResult>} The search result
     */
    async performSearch(query, mode = 'smart') {
        const searchType = this.determineSearchType(query, mode);
        
        switch (searchType) {
            case 'direct':
                const url = this.commonSites[query.trim().toLowerCase()];
                return { type: 'navigate', url };
                
            case 'web': {
                const trimmedQuery = query.trim();
                if (/^(https?:\/\/|www\.)/i.test(trimmedQuery) && !/\s/.test(trimmedQuery) && !/^www\.?$/i.test(trimmedQuery)) {
                    let url = trimmedQuery;
                    if (!/^https?:\/\//i.test(url)) {
                        url = 'https://' + url;
                    } else {
                        url = url.replace(/^https?:\/\//i, match => match.toLowerCase());
                    }
                    if (isSafeHttpUrl(url)) {
                        return { type: 'navigate', url };
                    }
                }
                return {
                    type: 'search',
                    url: `https://www.google.com/search?q=${encodeURIComponent(trimmedQuery)}`
                };
            }
                
            case 'ai':
                return { type: 'ai', query: query.trim() };
                
            default:
                return { type: 'ai', query: query.trim() };
        }
    }

    /**
     * Performs an AI search using Perplexity API
     * @param {string} query - The search query
     * @param {string} apiKey - The Perplexity API key
     * @param {{timeoutMs?: number}} [options] - Optional request settings
     * @returns {Promise<AISearchResult>} The AI search result
     * @throws {Error} If API key is missing or request fails
     */
    async performAISearch(query, apiKey, options) {
        return requestAISearch(query, apiKey, options);
    }
}

/**
 * Validates that a URL uses an explicit http: or https: scheme with a non-empty hostname.
 * @param {string} url - The URL to validate
 * @returns {boolean} True if safe http/https URL
 */
export function isSafeHttpUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed) return false;
    try {
        const parsed = new URL(trimmed);
        return Boolean(parsed.hostname) && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
    } catch {
        return false;
    }
}

export async function requestAISearch(query, apiKey, { timeoutMs = 30000 } = {}) {
    if (!apiKey) {
        throw new Error('API key required for AI search');
    }
    const input = typeof query === 'string' ? query.trim() : '';
    if (!input) {
        throw new Error('Search query is required');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    let data;
    try {
        const response = await fetch('https://api.perplexity.ai/v1/agent', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({ effort: 'fast', input }),
            signal: controller.signal
        });

        if (!response.ok) {
            if (response.status === 401) {
                throw new Error('Invalid or expired API key (401)');
            }
            if (response.status === 429) {
                throw new Error('Rate limit exceeded. Please try again later (429)');
            }
            if (response.status >= 500 && response.status < 600) {
                throw new Error(`Perplexity service unavailable (${response.status})`);
            }
            throw new Error(`API request failed: ${response.status}`);
        }

        // The timeout stays armed until the body is fully read so a stalled body cannot hang forever.
        data = await response.json();
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw new Error('AI search request timed out');
        }
        throw error;
    } finally {
        clearTimeout(timeoutId);
    }

    if (!Array.isArray(data?.output)) {
        throw new Error('Invalid API response format');
    }

    const text = [];
    const sources = new Set();
    for (const item of data.output) {
        if (item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content)) {
            for (const part of item.content) {
                if (part?.type === 'output_text' && typeof part.text === 'string') {
                    text.push(part.text);
                }
            }
        }
        if (item?.type === 'search_results' && Array.isArray(item.results)) {
            for (const result of item.results) {
                if (typeof result?.url !== 'string') continue;
                try {
                    const { protocol, hostname } = new URL(result.url);
                    if (hostname && (protocol === 'https:' || protocol === 'http:')) {
                        sources.add(result.url);
                    }
                } catch {
                    // Ignore invalid source URLs.
                }
            }
        }
    }

    const answer = text.join('');
    if (!answer.trim()) {
        throw new Error('Invalid API response format');
    }
    return { answer, sources: [...sources] };
}

/**
 * @typedef {Object} Favorite
 * @property {number} id - Unique identifier
 * @property {string} title - Display title
 * @property {string} url - Website URL
 * @property {string} [icon] - Optional emoji icon
 * @property {string} [addedAt] - ISO timestamp when added
 */

/**
 * @typedef {Object} Collection
 * @property {number} id - Unique identifier
 * @property {string} name - Collection name
 * @property {string} icon - Emoji icon
 * @property {number} count - Number of items
 * @property {Array<{text: string, timestamp: string}>} queries - Saved queries
 * @property {string} [createdAt] - ISO timestamp when created
 */

/**
 * @typedef {Object} VisitedSite
 * @property {string} url - Website URL
 * @property {string} title - Website title
 * @property {number} visits - Visit count
 * @property {string} firstVisit - ISO timestamp of first visit
 * @property {string} lastVisit - ISO timestamp of last visit
 */

// Every NovaStorage mutation is a read-modify-write of one storage key, so overlapping
// calls would each start from the same snapshot and the last writer would win.
let storageWriteQueue = Promise.resolve();

function enqueueStorageWrite(operation) {
    const run = storageWriteQueue.then(operation, operation);
    storageWriteQueue = run.catch(() => {});
    return run;
}

/** Returns an id that is unique within `items` even when created in the same millisecond. */
function nextUniqueId(items) {
    const highest = items.reduce((max, item) => (Number.isFinite(item?.id) && item.id > max ? item.id : max), 0);
    return Math.max(Date.now(), highest + 1);
}

/** @class NovaStorage - Handles data persistence */
export class NovaStorage {
    /**
     * Gets all favorites from storage
     * @returns {Promise<Favorite[]>} Array of favorites
     */
    async getFavorites() {
        const result = await browser.storage.local.get(['favorites']);
        return result.favorites || this.getDefaultFavorites();
    }

    /**
     * Saves favorites to storage
     * @param {Favorite[]} favorites - Array of favorites to save
     * @returns {Promise<void>}
     */
    async saveFavorites(favorites) {
        await browser.storage.local.set({ favorites });
    }

    /**
     * Adds a new favorite
     * @param {{url: string, title: string, icon?: string}} site - Site to add
     * @returns {Promise<Favorite[]>} Updated favorites array
     */
    addFavorite(site) {
        return enqueueStorageWrite(async () => {
            const favorites = await this.getFavorites();
            if (!favorites.find(f => f.url === site.url)) {
                favorites.push({
                    id: nextUniqueId(favorites),
                    ...site,
                    addedAt: new Date().toISOString()
                });
                await this.saveFavorites(favorites);
            }
            return favorites;
        });
    }

    /**
     * Removes a favorite by ID
     * @param {number} id - Favorite ID to remove
     * @returns {Promise<Favorite[]>} Updated favorites array
     */
    removeFavorite(id) {
        return enqueueStorageWrite(async () => {
            const favorites = await this.getFavorites();
            const filtered = favorites.filter(f => f.id !== id);
            await this.saveFavorites(filtered);
            return filtered;
        });
    }

    /**
     * Gets default favorites for new users
     * @returns {Favorite[]} Default favorites array
     */
    getDefaultFavorites() {
        return [
            { id: 1, title: '9to5Mac', url: 'https://9to5mac.com', icon: '🍎' },
            { id: 2, title: '9to5Google', url: 'https://9to5google.com', icon: '🤖' },
            { id: 3, title: '9to5Toys', url: 'https://9to5toys.com', icon: '🎮' },
            { id: 4, title: 'WordPress', url: 'https://wordpress.com', icon: '📝' },
            { id: 5, title: 'DroneDJ', url: 'https://dronedj.com', icon: '🚁' },
            { id: 6, title: 'Electrek', url: 'https://electrek.co', icon: '⚡' }
        ];
    }

    /**
     * Gets all collections from storage
     * @returns {Promise<Collection[]>} Array of collections
     */
    async getCollections() {
        const result = await browser.storage.local.get(['collections']);
        return result.collections || this.getDefaultCollections();
    }

    /**
     * Saves collections to storage
     * @param {Collection[]} collections - Array of collections to save
     * @returns {Promise<void>}
     */
    async saveCollections(collections) {
        await browser.storage.local.set({ collections });
    }

    /**
     * Adds a query to a collection
     * @param {number} collectionId - Collection ID
     * @param {string} query - Query to add
     * @returns {Promise<Collection[]>} Updated collections array
     */
    addToCollection(collectionId, query) {
        return enqueueStorageWrite(async () => {
            const collections = await this.getCollections();
            const collection = collections.find(c => c.id === collectionId);
            if (collection) {
                if (!collection.queries) collection.queries = [];
                collection.queries.unshift({
                    text: query,
                    timestamp: new Date().toISOString()
                });
                collection.count = collection.queries.length;
                await this.saveCollections(collections);
            }
            return collections;
        });
    }

    /**
     * Creates a new collection
     * @param {string} name - Collection name
     * @param {string} [icon='📁'] - Emoji icon
     * @returns {Promise<Collection[]>} Updated collections array
     */
    createCollection(name, icon) {
        return enqueueStorageWrite(async () => {
            const collections = await this.getCollections();
            const newCollection = {
                id: nextUniqueId(collections),
                name,
                icon: icon || '📁',
                count: 0,
                queries: [],
                createdAt: new Date().toISOString()
            };
            collections.push(newCollection);
            await this.saveCollections(collections);
            return collections;
        });
    }

    /**
     * Deletes a collection by ID
     * @param {number} id - Collection ID to delete
     * @returns {Promise<Collection[]>} Updated collections array
     */
    deleteCollection(id) {
        return enqueueStorageWrite(async () => {
            const collections = await this.getCollections();
            const filtered = collections.filter(c => c.id !== id);
            await this.saveCollections(filtered);
            return filtered;
        });
    }

    /**
     * Gets default collections for new users
     * @returns {Collection[]} Default collections array
     */
    getDefaultCollections() {
        return [
            { id: 1, name: 'Research', icon: '🔬', count: 0, queries: [] },
            { id: 2, name: 'Work', icon: '💼', count: 0, queries: [] },
            { id: 3, name: 'Learning', icon: '📚', count: 0, queries: [] },
            { id: 4, name: 'Personal', icon: '🏠', count: 0, queries: [] }
        ];
    }

    /**
     * Gets frequently visited sites
     * @returns {Promise<VisitedSite[]>} Array of visited sites
     */
    async getFrequentlyVisited() {
        const result = await browser.storage.local.get(['frequentlyVisited']);
        return result.frequentlyVisited || [];
    }

    /**
     * Tracks a site visit
     * @param {string} url - Website URL
     * @param {string} [title] - Website title
     * @returns {Promise<VisitedSite[]>} Updated visited sites array
     */
    trackVisit(url, title) {
        return enqueueStorageWrite(async () => {
            const visited = await this.getFrequentlyVisited();
            const existing = visited.find(v => v.url === url);

            if (existing) {
                existing.visits = (existing.visits || 0) + 1;
                existing.lastVisit = new Date().toISOString();
            } else {
                visited.unshift({
                    url,
                    title: title || this.extractDomain(url),
                    visits: 1,
                    firstVisit: new Date().toISOString(),
                    lastVisit: new Date().toISOString()
                });
            }

            // Keep only top 20 most visited
            visited.sort((a, b) =>
                (b.visits - a.visits) || String(b.lastVisit).localeCompare(String(a.lastVisit)));
            const topVisited = visited.slice(0, 20);

            await browser.storage.local.set({ frequentlyVisited: topVisited });
            return topVisited;
        });
    }

    /**
     * Extracts domain from URL
     * @param {string} url - Full URL
     * @returns {string} Domain name
     */
    extractDomain(url) {
        try {
            const u = new URL(url);
            return u.hostname.replace('www.', '');
        } catch {
            return url;
        }
    }
}
