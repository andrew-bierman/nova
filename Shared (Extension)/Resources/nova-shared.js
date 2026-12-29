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

/**
 * Endings that make a bare host an address. A list is needed because file and library
 * names, such as `Node.js`, look like hosts. Keep in step with `SearchService.hostEndings`;
 * Tests/fixtures/address-cases.json checks both.
 */
export const HOST_ENDINGS = new Set(`
    ac academy ad ae aero af africa ag agency ai al am amsterdam ao app aq ar art as asia at au
    auto aw ax az ba bank bar bb bd be berlin best bf bg bh bi bike biz bj blog bm bn bo br bs
    bt bw by bz ca cafe capital care cars cat cc cd cf cg ch charity chat church ci city ck cl
    click clinic cloud club cm cn co codes coffee college com community company computer
    consulting cool coop cr cu cv cw cx cy cz dating de design dev digital dj dk dm do dog dz ec
    edu ee eg email engineering er es estate et eu eus events expert family fashion fi finance
    fitness fj fk flights fm fo foundation fr fun fund fyi ga gal gallery game games garden gay
    gd ge gf gg gh gi gl gm gn gov gp gq gr group gs gt gu guru gw gy health hk hm hn holiday
    homes house hr ht hu icu id ie il im in info int io iq ir is it je jm jo jobs jp ke kg kh ki
    kids kitchen km kn kp kr kw ky kz la land law lb lc legal lgbt li life link live lk lol
    london love lr ls lt lu lv ly ma marketing mc me media mg mh mil mk ml mm mn mo mobi money
    mp mq mr ms mt mu museum mv mw mx my mz na nc ne net network news nf ng ngo ni ninja nl no
    np nr nu nyc nz om one ong online org pa page paris partners pe pf pg ph photography photos
    pizza pk pl plus pm pn pr pro ps pt pw qa re rent restaurant ro rocks ru rw sa sb sc school
    scot sd se services sg shop shopping si site sk sl sm sn so social software solutions space
    sr ss st store studio su support sv swiss sx sy systems sz taxi tc td team tech technology
    tel tf tg th tj tk tl tm tn to today tokyo tools top tours toys tr travel tt tv tw tz ua ug
    uk university us uy uz va vacations vc ve ventures vg vi video vip vn vu wales web website
    wf wiki win world ws wtf xyz ye yt za zm zone zw
`.trim().split(/\s+/));

/** Real endings that are far more often file names, so a bare host needs a path as well. */
const FILE_LIKE_ENDINGS = new Set(['md', 'py', 'rs', 'sh']);

function isIPv4(host) {
    const octets = host.split('.');
    return octets.length === 4 && octets.every(octet => /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255);
}

function isNamedHost(host, hasPath) {
    const labels = host.toLowerCase().split('.');
    if (labels.length < 2 || !labels.every(label => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label))) {
        return false;
    }
    const ending = labels.at(-1);
    return HOST_ENDINGS.has(ending)
        || ending.startsWith('xn--')
        || (FILE_LIKE_ENDINGS.has(ending) && hasPath)
        || (labels[0] === 'www' && labels.length > 2 && /^[a-z]{2,}$/.test(ending));
}

/**
 * Reads a typed term as a web address.
 * @param {string} input - What the person typed
 * @param {'smart'|'ai'|'web'} mode - Only Smart mode guesses; every mode follows http(s)://
 * @returns {string|null} The URL to open, or null when the term is not an address
 */
export function addressURL(input, mode = 'smart') {
    const text = input.trim();
    if (!text || /\s/.test(text)) return null;

    const scheme = text.match(/^https?:\/\//i)?.[0];
    if (scheme) {
        const url = scheme.toLowerCase() + text.slice(scheme.length);
        return isSafeHttpUrl(url) ? url : null;
    }
    if (mode !== 'smart') return null;

    const [, host, port, rest] = text.match(/^([^/?#:@\\]+)(?::(\d{1,5}))?([/?#].*)?$/) ?? [];
    if (!host || Number(port ?? 0) > 65535) return null;

    if (host.toLowerCase() === 'localhost' || isIPv4(host)) return `http://${text}`;
    return isNamedHost(host, Boolean(rest?.startsWith('/'))) ? `https://${text}` : null;
}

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
        if (addressURL(query, mode)) return 'direct';
        if (mode === 'web') return 'web';
        if (mode === 'ai') return 'ai';
        
        const trimmedQuery = query.trim().toLowerCase();
        
        // Check if it's a known site shortcut
        if (Object.prototype.hasOwnProperty.call(this.commonSites, trimmedQuery)) {
            return 'direct';
        }
        
        // Words around an address, an email address or a URL we do not open are a lookup
        if (/^(https?:\/\/|www\.|localhost|\d{1,3}(\.\d{1,3}){3})/.test(trimmedQuery)
            || /^\S*@\S+\.\S+$/.test(trimmedQuery)
            || (!trimmedQuery.endsWith('?') && addressURL(trimmedQuery.split(/\s+/).at(-1)))) {
            return 'web';
        }
        
        // Navigation commands
        const navigationPhrases = [
            /^(go to|navigate to|open|visit|browse to)\b/i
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
        
        // One word that is not an address, such as Node.js, is likely a web search
        if (!/\s/.test(trimmedQuery)) {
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
                return {
                    type: 'navigate',
                    url: addressURL(query, mode) ?? this.commonSites[query.trim().toLowerCase()]
                };
                
            case 'web':
                return {
                    type: 'search',
                    url: `https://www.google.com/search?q=${encodeURIComponent(query.trim())}`
                };
                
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

/**
 * Reduces a URL to what may leave the browser: scheme, host and path. Credentials, query
 * and fragment often carry secrets. Pages that are not on the web have no shareable URL.
 * @param {string} url - The page URL
 * @returns {string} The shareable URL, or an empty string
 */
function shareableURL(url) {
    if (!isSafeHttpUrl(url)) return '';
    const { origin, pathname } = new URL(url);
    return origin + pathname;
}

/**
 * Builds the text sent to the AI provider. This is the only place page data enters a prompt.
 * @param {Object} request
 * @param {string} [request.question] - What the person asked; empty to summarize the page
 * @param {{title?: string, url?: string, text: string}} [request.page] - The page, when the
 *     person chose to include it
 * @returns {string} The prompt
 */
export function buildPrompt({ question = '', page = null }) {
    if (!page) return question;

    const about = [`Title: ${page.title || 'Untitled'}`];
    const url = shareableURL(page.url);
    if (url) about.push(`URL: ${url}`);

    return question
        ? `${question}\n\nContext from this webpage:\n\n${about.join('\n')}\n\nContent:\n${page.text.slice(0, 2000)}`
        : `Please provide a concise summary of this webpage:\n\n${about.join('\n')}\n\nContent:\n${page.text.slice(0, 3000)}`;
}

export const AI_PROVIDERS = Object.freeze({
    perplexity: Object.freeze({
        id: 'perplexity',
        name: 'Perplexity',
        defaultBaseURL: 'https://api.perplexity.ai',
        defaultModel: 'sonar',
        signupURL: 'https://www.perplexity.ai/settings/api',
        placeholder: 'pplx-...'
    }),
    openai: Object.freeze({
        id: 'openai',
        name: 'OpenAI',
        defaultBaseURL: 'https://api.openai.com/v1',
        defaultModel: 'gpt-4o-mini',
        signupURL: 'https://platform.openai.com/api-keys',
        placeholder: 'sk-...'
    }),
    anthropic: Object.freeze({
        id: 'anthropic',
        name: 'Anthropic',
        defaultBaseURL: 'https://api.anthropic.com/v1',
        defaultModel: 'claude-3-5-haiku-latest',
        signupURL: 'https://console.anthropic.com/settings/keys',
        placeholder: 'sk-ant-...'
    }),
    google: Object.freeze({
        id: 'google',
        name: 'Google Gemini',
        defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
        defaultModel: 'gemini-2.5-flash',
        signupURL: 'https://aistudio.google.com/apikey',
        placeholder: 'AIza...'
    }),
    openrouter: Object.freeze({
        id: 'openrouter',
        name: 'OpenRouter',
        defaultBaseURL: 'https://openrouter.ai/api/v1',
        defaultModel: 'openai/gpt-4o-mini',
        signupURL: 'https://openrouter.ai/keys',
        placeholder: 'sk-or-...'
    }),
    custom: Object.freeze({
        id: 'custom',
        name: 'Custom (OpenAI-compatible)',
        defaultBaseURL: '',
        defaultModel: '',
        signupURL: '',
        placeholder: 'Enter API key'
    })
});

export const DEFAULT_AI_PROVIDER = 'perplexity';

/**
 * Normalizes and validates an AI provider configuration (or legacy API key string).
 * @param {string|{provider?: string, apiKey?: string, baseURL?: string, model?: string}} input
 * @param {{requireApiKey?: boolean}} [options]
 * @returns {{provider: string, apiKey: string, baseURL: string, model: string, meta: typeof AI_PROVIDERS[keyof typeof AI_PROVIDERS]}}
 */
export function normalizeProviderConfig(input, { requireApiKey = true } = {}) {
    const raw = typeof input === 'string'
        ? { provider: DEFAULT_AI_PROVIDER, apiKey: input }
        : (input && typeof input === 'object' ? input : {});

    const providerId = typeof raw.provider === 'string' && raw.provider.trim()
        ? raw.provider.trim().toLowerCase()
        : DEFAULT_AI_PROVIDER;

    const meta = Object.prototype.hasOwnProperty.call(AI_PROVIDERS, providerId)
        ? AI_PROVIDERS[providerId]
        : null;

    if (!meta) {
        const supported = Object.keys(AI_PROVIDERS).join(', ');
        throw new Error(`Unsupported AI provider "${providerId}". Supported providers: ${supported}`);
    }

    const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    if (requireApiKey && !apiKey) {
        throw new Error('API key required for AI search');
    }

    const rawBaseURL = typeof raw.baseURL === 'string' ? raw.baseURL.trim() : '';
    let baseURL = meta.defaultBaseURL;
    if (rawBaseURL) {
        if (!isSafeHttpUrl(rawBaseURL)) {
            throw new Error(`Invalid base URL for ${meta.name}: must be a valid http(s) URL`);
        }
        baseURL = rawBaseURL.replace(/\/+$/, '');
    } else if (providerId === 'custom') {
        throw new Error('Base URL is required for custom provider');
    }

    const rawModel = typeof raw.model === 'string' ? raw.model.trim() : '';
    const model = rawModel || meta.defaultModel;
    if (providerId === 'custom' && !model) {
        throw new Error('Model name is required for custom provider');
    }

    return { provider: providerId, apiKey, baseURL, model, meta };
}

/**
 * Builds the HTTP request URL, headers, and JSON body for a provider.
 * @param {ReturnType<typeof normalizeProviderConfig>} config
 * @param {{operation: 'search'|'summarize', systemPrompt?: string, userPrompt: string, maxTokens?: number}} params
 * @returns {{url: string, headers: Record<string, string>, body: string}}
 */
export function buildProviderRequest(config, { operation, systemPrompt, userPrompt, maxTokens }) {
    const { provider, apiKey, baseURL, model } = config;
    const defaultSystem = operation === 'summarize'
        ? 'You are a helpful assistant that summarizes web content concisely. Keep summaries under 200 words.'
        : 'You are Nova, a concise and accurate AI search assistant. Answer clearly using Markdown.';
    const system = systemPrompt || defaultSystem;
    const tokens = maxTokens || (operation === 'summarize' ? 512 : 1024);

    if (provider === 'perplexity' && operation === 'search') {
        return {
            url: `${baseURL}/v1/agent`,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({ effort: 'fast', input: userPrompt })
        };
    }

    if (provider === 'anthropic') {
        return {
            url: `${baseURL}/messages`,
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model,
                max_tokens: tokens,
                system,
                messages: [{ role: 'user', content: userPrompt }]
            })
        };
    }

    if (provider === 'google') {
        return {
            url: `${baseURL}/models/${encodeURIComponent(model)}:generateContent`,
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey
            },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: system }] },
                contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                generationConfig: {
                    temperature: 0.2,
                    maxOutputTokens: tokens
                }
            })
        };
    }

    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
    };
    if (provider === 'openrouter') {
        headers['X-Title'] = 'Nova';
    }

    return {
        url: `${baseURL}/chat/completions`,
        headers,
        body: JSON.stringify({
            model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: userPrompt }
            ],
            temperature: 0.2,
            max_tokens: tokens
        })
    };
}

/**
 * Extracts answer text and safe HTTP(S) source URLs from a provider JSON payload.
 * @param {string} provider
 * @param {'search'|'summarize'} operation
 * @param {any} data
 * @returns {{answer: string, sources: string[]}}
 */
export function parseProviderResponse(provider, operation, data) {
    if (provider === 'perplexity' && operation === 'search') {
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
                    if (isSafeHttpUrl(result?.url)) {
                        sources.add(result.url);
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

    if (provider === 'anthropic') {
        if (!Array.isArray(data?.content)) {
            throw new Error('Invalid API response format');
        }
        const answer = data.content
            .filter(part => part?.type === 'text' && typeof part.text === 'string')
            .map(part => part.text)
            .join('');
        if (!answer.trim()) {
            throw new Error('Invalid API response format');
        }
        return { answer, sources: [] };
    }

    if (provider === 'google') {
        const candidate = Array.isArray(data?.candidates) ? data.candidates[0] : null;
        const parts = candidate?.content?.parts;
        if (!Array.isArray(parts)) {
            throw new Error('Invalid API response format');
        }
        const answer = parts
            .filter(part => typeof part?.text === 'string')
            .map(part => part.text)
            .join('');
        if (!answer.trim()) {
            throw new Error('Invalid API response format');
        }
        const sources = new Set();
        const chunks = candidate?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
            for (const chunk of chunks) {
                const uri = chunk?.web?.uri;
                if (isSafeHttpUrl(uri)) {
                    sources.add(uri);
                }
            }
        }
        return { answer, sources: [...sources] };
    }

    // OpenAI-compatible (/chat/completions): perplexity summarize, openai, openrouter, custom
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
        throw new Error('Invalid API response format');
    }
    const sources = Array.isArray(data?.citations)
        ? [...new Set(data.citations.filter(url => isSafeHttpUrl(url)))]
        : [];
    return { answer: content, sources };
}

export async function requestAISearch(query, apiKeyOrConfig, { timeoutMs = 30000 } = {}) {
    const config = normalizeProviderConfig(apiKeyOrConfig, { requireApiKey: true });
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';
    if (!trimmedQuery) {
        throw new Error('Search query is required');
    }
    const req = buildProviderRequest(config, {
        operation: 'search',
        userPrompt: trimmedQuery
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    let data;
    try {
        const response = await fetch(req.url, {
            method: 'POST',
            headers: req.headers,
            body: req.body,
            signal: controller.signal
        });

        if (!response.ok) {
            if (response.status === 401) {
                throw new Error('Invalid or expired API key (401)');
            }
            if (response.status === 403) {
                throw new Error('Access denied (403)');
            }
            if (response.status === 429) {
                throw new Error('Rate limit exceeded. Please try again later (429)');
            }
            if (response.status >= 500 && response.status < 600) {
                throw new Error(`${config.meta.name} service unavailable (${response.status})`);
            }
            throw new Error(`API request failed: ${response.status}`);
        }

        // The timeout stays armed until the body is fully read so a stalled body cannot hang forever.
        data = await response.json();
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw new Error('AI search request timed out');
        }
        if (error instanceof TypeError) {
            throw new Error("Can't reach Perplexity. Check your internet connection and try again.");
        }
        throw error;
    } finally {
        clearTimeout(timeoutId);
    }

    return parseProviderResponse(config.provider, 'search', data);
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

/**
 * Puts a deleted record back where it was, unless it is already there.
 * @template {{id: number|string}} T
 * @param {T[]} list
 * @param {T} record
 * @param {number} index - Where the record was
 * @returns {T[]} A new list
 */
export function restoreRecord(list, record, index) {
    return list.some(item => item?.id === record.id) ? list : [...list.slice(0, index), record, ...list.slice(index)];
}

/**
 * Runs read-modify-write storage changes one at a time. Two changes that overlap would each
 * read the same list, and the second write would drop the first.
 */
let storageWrites = Promise.resolve();
function serialized(change) {
    const run = storageWrites.then(change, change);
    storageWrites = run.catch(() => {});
    return run;
}

/** An id above every id in the list, so records made in the same millisecond stay distinct. */
function newId(list) {
    return list.reduce((highest, item) => Math.max(highest, Number(item?.id) || 0), Date.now() - 1) + 1;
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
    async addFavorite(site) {
        return serialized(async () => {
            const favorites = await this.getFavorites();
            if (!favorites.find(f => f.url === site.url)) {
                favorites.push({
                    id: newId(favorites),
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
    async removeFavorite(id) {
        return serialized(async () => {
            const favorites = await this.getFavorites();
            const filtered = favorites.filter(f => f.id !== id);
            await this.saveFavorites(filtered);
            return filtered;
        });
    }

    /**
     * Puts back a favorite that was just removed
     * @param {Favorite} favorite - The removed favorite
     * @param {number} index - Where it was
     * @returns {Promise<Favorite[]>} Updated favorites array
     */
    async restoreFavorite(favorite, index) {
        return serialized(async () => {
            const favorites = restoreRecord(await this.getFavorites(), favorite, index);
            await this.saveFavorites(favorites);
            return favorites;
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
     * Adds a query to the top of a collection. A query that is already there moves up.
     * @param {number} collectionId - Collection ID
     * @param {string} query - Query to add
     * @returns {Promise<Collection[]>} Updated collections array
     */
    async addToCollection(collectionId, query) {
        return serialized(async () => {
            const collections = await this.getCollections();
            const collection = collections.find(c => c.id === collectionId);
            if (collection) {
                if (!collection.queries) collection.queries = [];
                const saved = collection.queries.findIndex(q => q.text === query);
                if (saved >= 0) collection.queries.splice(saved, 1);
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
    async createCollection(name, icon) {
        return serialized(async () => {
            const collections = await this.getCollections();
            const newCollection = {
                id: newId(collections),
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
    async deleteCollection(id) {
        return serialized(async () => {
            const collections = await this.getCollections();
            const filtered = collections.filter(c => c.id !== id);
            await this.saveCollections(filtered);
            return filtered;
        });
    }

    /**
     * Puts back a collection that was just deleted
     * @param {Collection} collection - The deleted collection
     * @param {number} index - Where it was
     * @returns {Promise<Collection[]>} Updated collections array
     */
    async restoreCollection(collection, index) {
        return serialized(async () => {
            const collections = restoreRecord(await this.getCollections(), collection, index);
            await this.saveCollections(collections);
            return collections;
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
    async trackVisit(url, title) {
        return serialized(async () => {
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
