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

const WHITESPACE_RE = /\s/;
const LAST_WORD_RE = /\S+$/;
const HTTP_SCHEME_RE = /^https?:\/\//i;
const ADDRESS_PARTS_RE = /^([^/?#:@\\]+)(?::(\d{1,5}))?([/?#].*)?$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const WWW_ENDING_RE = /^[a-z]{2,}$/;
const LOOKUP_PREFIX_RE = /^(?:https?:\/\/|www\.|localhost|\d{1,3}(?:\.\d{1,3}){3})/;
const EMAIL_RE = /^\S*@\S+\.\S+$/;
const NAV_PHRASE_RE = /^(?:go to|navigate to|open|visit|browse to)\b/;
const SEARCH_OPERATOR_RE = /\b(?:site|filetype|inurl|intitle):|".*"/;
const QUESTION_PATTERN_RE = /^(?:what|when|where|who|why|how|is|are|can|could|should|would|will|do|does|did)\b|\?$|\b(?:explain|describe|tell me|help|guide|tutorial|definition|meaning)\b/;
const TRAILING_SLASHES_RE = /\/+$/;
const RETRY_AFTER_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

const DEFAULT_COMMON_SITES = Object.freeze({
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
});

function isIPv4(host) {
    const len = host.length;
    if (len < 7 || len > 15) return false;
    let dots = 0;
    let start = 0;
    for (let i = 0; i <= len; i += 1) {
        if (i === len || host.charCodeAt(i) === 46) {
            const segLen = i - start;
            if (segLen === 0 || segLen > 3) return false;
            if (segLen > 1 && host.charCodeAt(start) === 48) return false;
            let val = 0;
            for (let j = start; j < i; j += 1) {
                const digit = host.charCodeAt(j) - 48;
                if (digit < 0 || digit > 9) return false;
                val = val * 10 + digit;
            }
            if (val > 255) return false;
            if (i < len) {
                dots += 1;
                if (dots > 3) return false;
            }
            start = i + 1;
        }
    }
    return dots === 3;
}

function isNamedHost(host, hasPath) {
    if (!host.includes('.')) return false;
    const labels = host.toLowerCase().split('.');
    if (labels.length < 2) return false;
    for (let i = 0; i < labels.length; i += 1) {
        if (!HOST_LABEL_RE.test(labels[i])) return false;
    }
    const ending = labels[labels.length - 1];
    return HOST_ENDINGS.has(ending)
        || ending.startsWith('xn--')
        || (FILE_LIKE_ENDINGS.has(ending) && hasPath)
        || (labels[0] === 'www' && labels.length > 2 && WWW_ENDING_RE.test(ending));
}

/**
 * Reads a typed term as a web address.
 * @param {string} input - What the person typed
 * @param {'smart'|'ai'|'web'} mode - Only Smart mode guesses; every mode follows http(s)://
 * @returns {string|null} The URL to open, or null when the term is not an address
 */
export function addressURL(input, mode = 'smart') {
    const text = input.trim();
    if (!text || WHITESPACE_RE.test(text)) return null;

    const schemeMatch = HTTP_SCHEME_RE.exec(text);
    if (schemeMatch) {
        const scheme = schemeMatch[0];
        const url = scheme.toLowerCase() + text.slice(scheme.length);
        return isSafeHttpUrl(url) ? url : null;
    }
    if (mode !== 'smart') return null;

    const parts = ADDRESS_PARTS_RE.exec(text);
    if (!parts) return null;
    const host = parts[1];
    const port = parts[2];
    const rest = parts[3];
    if (!host || (port !== undefined && Number(port) > 65535)) return null;

    if (host.toLowerCase() === 'localhost' || isIPv4(host)) return `http://${text}`;
    return isNamedHost(host, Boolean(rest && rest.charCodeAt(0) === 47)) ? `https://${text}` : null;
}

/** @class NovaSearch - Handles search logic and routing */
export class NovaSearch {
    constructor() {
        /** @type {Object.<string, string>} Map of site shortcuts to URLs */
        this.commonSites = { ...DEFAULT_COMMON_SITES };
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

        const hasWhitespace = WHITESPACE_RE.test(trimmedQuery);

        // Words around an address, an email address or a URL we do not open are a lookup
        if (LOOKUP_PREFIX_RE.test(trimmedQuery)
            || EMAIL_RE.test(trimmedQuery)
            || (hasWhitespace && !trimmedQuery.endsWith('?') && addressURL(LAST_WORD_RE.exec(trimmedQuery)[0]))) {
            return 'web';
        }

        // Navigation commands
        if (NAV_PHRASE_RE.test(trimmedQuery)) {
            return 'web';
        }

        // Check for search operators (indicates web search intent)
        if (SEARCH_OPERATOR_RE.test(trimmedQuery)) {
            return 'web';
        }

        // Question patterns - use AI
        if (QUESTION_PATTERN_RE.test(trimmedQuery)) {
            return 'ai';
        }

        // One word that is not an address, such as Node.js, is likely a web search
        if (!hasWhitespace) {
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
        const trimmed = query.trim();

        switch (searchType) {
            case 'direct':
                return {
                    type: 'navigate',
                    url: addressURL(trimmed, mode) ?? this.commonSites[trimmed.toLowerCase()]
                };

            case 'web':
                return {
                    type: 'search',
                    url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`
                };

            case 'ai':
                return { type: 'ai', query: trimmed };

            default:
                return { type: 'ai', query: trimmed };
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

function parseSafeHttpUrl(url) {
    if (typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (trimmed.length < 6) return null;
    const first = trimmed.charCodeAt(0);
    if (first !== 104 && first !== 72) return null; // 'h' / 'H'
    try {
        const parsed = new URL(trimmed);
        return Boolean(parsed.hostname) && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            ? parsed
            : null;
    } catch {
        return null;
    }
}

/**
 * Validates that a URL uses an explicit http: or https: scheme with a non-empty hostname.
 * @param {string} url - The URL to validate
 * @returns {boolean} True if safe http/https URL
 */
export function isSafeHttpUrl(url) {
    return parseSafeHttpUrl(url) !== null;
}

/**
 * Reduces a URL to what may leave the browser: scheme, host and path. Credentials, query
 * and fragment often carry secrets. Pages that are not on the web have no shareable URL.
 * @param {string} url - The page URL
 * @returns {string} The shareable URL, or an empty string
 */
function shareableURL(url) {
    const parsed = parseSafeHttpUrl(url);
    return parsed ? parsed.origin + parsed.pathname : '';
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

    if (page.metadata && typeof page.metadata === 'object') {
        if (typeof page.metadata.author === 'string' && page.metadata.author.trim()) {
            about.push(`Author: ${page.metadata.author.trim().slice(0, 120)}`);
        }
        if (typeof page.metadata.publishedAt === 'string' && page.metadata.publishedAt.trim()) {
            about.push(`Published: ${page.metadata.publishedAt.trim().slice(0, 64)}`);
        }
        if (typeof page.metadata.description === 'string' && page.metadata.description.trim()) {
            about.push(`Description: ${page.metadata.description.trim().slice(0, 280)}`);
        }
    }

    if (Array.isArray(page.headings) && page.headings.length > 0) {
        const outline = page.headings
            .filter(h => h && typeof h.text === 'string' && h.text.trim())
            .slice(0, 12)
            .map(h => `${'#'.repeat(Math.min(6, Math.max(1, Number(h.level) || 1)))} ${h.text.trim().slice(0, 100)}`)
            .join(' | ');
        if (outline) {
            about.push(`Headings: ${outline}`);
        }
    }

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
        defaultModel: 'claude-haiku-5-5',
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

export const PROVIDER_MODEL_PRESETS = Object.freeze({
    perplexity: Object.freeze([
        Object.freeze({ id: 'sonar', label: 'Sonar', description: 'Fast web-grounded answers', recommended: true }),
        Object.freeze({ id: 'sonar-pro', label: 'Sonar Pro', description: 'Deeper multi-step research' }),
        Object.freeze({ id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro', description: 'Complex reasoning with search' })
    ]),
    openai: Object.freeze([
        Object.freeze({ id: 'gpt-4o-mini', label: 'GPT-4o mini', description: 'Fast and cost-effective', recommended: true }),
        Object.freeze({ id: 'gpt-4o', label: 'GPT-4o', description: 'Flagship multimodal model' }),
        Object.freeze({ id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', description: 'Balanced speed and accuracy' }),
        Object.freeze({ id: 'o4-mini', label: 'o4-mini', description: 'Fast reasoning model' })
    ]),
    anthropic: Object.freeze([
        Object.freeze({ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', description: 'Fast and concise', recommended: true }),
        Object.freeze({ id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', description: 'High quality reasoning' }),
        Object.freeze({ id: 'claude-opus-5-6', label: 'Claude Opus 5.6', description: 'Most capable' })
    ]),
    google: Object.freeze([
        Object.freeze({ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Fast everyday tasks', recommended: true }),
        Object.freeze({ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: 'Complex analysis and coding' }),
        Object.freeze({ id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', description: 'Low latency responses' })
    ]),
    openrouter: Object.freeze([
        Object.freeze({ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini', description: 'OpenAI via OpenRouter', recommended: true }),
        Object.freeze({ id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet', description: 'Anthropic via OpenRouter' }),
        Object.freeze({ id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Google via OpenRouter' }),
        Object.freeze({ id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B', description: 'Open-weights model' })
    ]),
    custom: Object.freeze([
        Object.freeze({ id: 'llama3.2', label: 'Llama 3.2', description: 'Local Ollama default', recommended: true }),
        Object.freeze({ id: 'qwen2.5:14b', label: 'Qwen 2.5 14B', description: 'Local coding and analysis' }),
        Object.freeze({ id: 'gpt-4o-mini', label: 'gpt-4o-mini', description: 'OpenAI-compatible proxy' })
    ])
});

/**
 * Returns the curated model preset options for a provider id.
 * @param {string} providerId
 * @returns {readonly Array<{id: string, label: string, description: string, recommended?: boolean}>}
 */
export function getProviderModelPresets(providerId) {
    const key = typeof providerId === 'string' ? providerId.trim().toLowerCase() : '';
    return Object.prototype.hasOwnProperty.call(PROVIDER_MODEL_PRESETS, key)
        ? PROVIDER_MODEL_PRESETS[key]
        : [];
}

export const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);

const TOKEN_SECRET_PATTERN = /(?<![A-Za-z0-9_-])(pplx-[A-Za-z0-9_-]{6,}|sk-ant-[A-Za-z0-9_-]{6,}|sk-or-[A-Za-z0-9_-]{6,}|sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{12,})(?![A-Za-z0-9_-])/g;
const HEADER_SECRET_PATTERN = /((?:Bearer\s+|x-api-key\s*:\s*|x-goog-api-key\s*:\s*))[^\s"',;]+/gi;

/**
 * Redacts explicit secrets and common provider API token shapes from diagnostic strings.
 * @param {unknown} value
 * @param {Array<string|undefined|null>} [secrets]
 * @returns {string}
 */
export function redactSecrets(value, secrets = []) {
    let text = value instanceof Error ? value.message : String(value ?? '');
    if (!text) return '';

    if (Array.isArray(secrets) && secrets.length > 0) {
        const candidates = new Set();
        for (let i = 0; i < secrets.length; i += 1) {
            const secret = secrets[i];
            if (typeof secret !== 'string') continue;
            const trimmed = secret.trim();
            if (!trimmed) continue;
            candidates.add(secret);
            candidates.add(trimmed);
            try {
                const encoded = encodeURIComponent(trimmed);
                if (encoded && encoded !== trimmed) candidates.add(encoded);
            } catch {
                // Ignore malformed surrogate sequences
            }
        }

        if (candidates.size > 0) {
            const sorted = [...candidates].sort((a, b) => b.length - a.length);
            for (let i = 0; i < sorted.length; i += 1) {
                const token = sorted[i];
                if (text.includes(token)) {
                    text = text.split(token).join('[REDACTED]');
                }
            }
        }
    }

    text = text.replace(HEADER_SECRET_PATTERN, '$1[REDACTED]');
    text = text.replace(TOKEN_SECRET_PATTERN, '[REDACTED]');
    return text;
}

function fnv1a32(input, seed) {
    let hash = seed >>> 0;
    for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/**
 * Produces a synchronous, non-reversible 128-bit digest so secrets never sit in cache keys.
 * @param {string} value
 * @returns {string}
 */
export function fingerprintSecret(value) {
    const str = String(value ?? '');
    return [
        fnv1a32(str, 0x811c9dc5),
        fnv1a32(str, 0x9e3779b9),
        fnv1a32(str, 0x243f6a88),
        fnv1a32(str, 0xb7e15162)
    ].join('');
}

// Sentinel for "not a plain value": a legitimate `undefined` property
// must survive the fast path, so it cannot double as the bail signal.
const CLONE_BAIL = Symbol('clone-bail');

function clonePlainValue(value, depth, seen) {
    if (typeof value === 'function') return CLONE_BAIL;
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (depth > 8) return CLONE_BAIL;
    if (Array.isArray(value)) {
        const out = [];
        seen.set(value, out);
        // Iterate own keys only: preserves sparse holes and extra named
        // properties, unlike an index loop over `length`.
        for (const key of Object.keys(value)) {
            const item = value[key];
            const cloned = item === null || (typeof item !== 'object' && typeof item !== 'function')
                ? item
                : clonePlainValue(item, depth + 1, seen);
            if (cloned === CLONE_BAIL) return CLONE_BAIL;
            // Plain assignment would set the prototype for an own __proto__
            // key instead of storing it as data.
            if (key === '__proto__') {
                Object.defineProperty(out, key, { value: cloned, enumerable: true, writable: true, configurable: true });
            } else {
                out[key] = cloned;
            }
        }
        out.length = value.length;
        return out;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) return CLONE_BAIL;
    const keys = Object.keys(value);
    const out = {};
    seen.set(value, out);
    for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        const prop = value[key];
        const cloned = prop === null || (typeof prop !== 'object' && typeof prop !== 'function')
            ? prop
            : clonePlainValue(prop, depth + 1, seen);
        if (cloned === CLONE_BAIL) return CLONE_BAIL;
        // Plain assignment would set the prototype for an own __proto__
        // key instead of storing it as data.
        if (key === '__proto__') {
            Object.defineProperty(out, key, { value: cloned, enumerable: true, writable: true, configurable: true });
        } else {
            out[key] = cloned;
        }
    }
    return out;
}

function cloneCacheValue(value) {
    if (value === null || typeof value !== 'object') return value;
    const fast = clonePlainValue(value, 0, new Map());
    if (fast !== CLONE_BAIL) return fast;
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(value);
        } catch {
            // Fall through for non-cloneable test stubs
        }
    }
    if (Array.isArray(value)) return value.map(cloneCacheValue);
    return { ...value };
}

/**
 * Bounded LRU cache with per-entry TTL expiration.
 */
export class LRUCache {
    /**
     * @param {{maxEntries?: number, ttlMs?: number, now?: () => number}} [options]
     */
    constructor({ maxEntries = 50, ttlMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
        this.maxEntries = Number.isFinite(maxEntries) ? Math.max(0, Math.floor(maxEntries)) : 50;
        this.ttlMs = Number.isFinite(ttlMs) ? Math.max(0, ttlMs) : 5 * 60 * 1000;
        this.now = typeof now === 'function' ? now : () => Date.now();
        this.entries = new Map();
        this.hits = 0;
        this.misses = 0;
        this.evictions = 0;
        this.expirations = 0;
    }

    /**
     * Removes all expired entries and returns the count removed.
     * @returns {number}
     */
    pruneExpired() {
        const current = this.now();
        let removed = 0;
        for (const [key, entry] of this.entries) {
            if (current >= entry.expiresAt) {
                this.entries.delete(key);
                this.expirations += 1;
                removed += 1;
            }
        }
        return removed;
    }

    /**
     * @param {string} key
     * @returns {any}
     */
    get(key) {
        if (this.maxEntries <= 0) {
            this.misses += 1;
            return undefined;
        }
        const entry = this.entries.get(key);
        if (!entry) {
            this.misses += 1;
            return undefined;
        }
        if (this.now() >= entry.expiresAt) {
            this.entries.delete(key);
            this.expirations += 1;
            this.misses += 1;
            return undefined;
        }
        // Refresh LRU order
        this.entries.delete(key);
        this.entries.set(key, entry);
        this.hits += 1;
        return cloneCacheValue(entry.value);
    }

    /**
     * @param {string} key
     * @returns {boolean}
     */
    has(key) {
        const entry = this.entries.get(key);
        if (!entry) return false;
        if (this.now() >= entry.expiresAt) {
            this.entries.delete(key);
            this.expirations += 1;
            return false;
        }
        return true;
    }

    /**
     * @param {string} key
     * @param {any} value
     * @param {number} [ttlOverrideMs]
     * @returns {void}
     */
    set(key, value, ttlOverrideMs) {
        const ttl = Number.isFinite(ttlOverrideMs) ? ttlOverrideMs : this.ttlMs;
        if (this.maxEntries <= 0 || ttl <= 0) {
            this.entries.delete(key);
            return;
        }

        if (this.entries.has(key)) {
            this.entries.delete(key);
        } else if (this.entries.size >= this.maxEntries) {
            this.pruneExpired();
            while (this.entries.size >= this.maxEntries) {
                const oldestKey = this.entries.keys().next().value;
                this.entries.delete(oldestKey);
                this.evictions += 1;
            }
        }

        this.entries.set(key, {
            value: cloneCacheValue(value),
            expiresAt: this.now() + ttl
        });
    }

    /**
     * @param {string} key
     * @returns {boolean}
     */
    delete(key) {
        return this.entries.delete(key);
    }

    /**
     * Deletes every entry for which `predicate(key, value)` returns truthy.
     * @param {(key: string, value: any) => boolean} predicate
     * @returns {number}
     */
    invalidateWhere(predicate) {
        let removed = 0;
        for (const [key, entry] of this.entries) {
            if (predicate(key, entry.value)) {
                this.entries.delete(key);
                removed += 1;
            }
        }
        return removed;
    }

    /**
     * @returns {void}
     */
    clear() {
        this.entries.clear();
    }

    get size() {
        this.pruneExpired();
        return this.entries.size;
    }

    stats() {
        this.pruneExpired();
        return {
            size: this.entries.size,
            maxEntries: this.maxEntries,
            ttlMs: this.ttlMs,
            hits: this.hits,
            misses: this.misses,
            evictions: this.evictions,
            expirations: this.expirations
        };
    }
}

/**
 * Factory for bounded LRU TTL caches.
 * @param {{maxEntries?: number, ttlMs?: number, now?: () => number}} [options]
 * @returns {LRUCache}
 */
export function createLRUCache(options) {
    return new LRUCache(options);
}

/**
 * An LRUCache that keeps a copy of its entries in a WebExtension storage area. Safari unloads
 * the background page when it is idle, which empties anything held only in memory.
 *
 * Await `ready()` before the first `get` or `set`. Storage failures are never thrown: the
 * cache then works from memory alone.
 */
export class StoredLRUCache extends LRUCache {
    /**
     * @param {{
     *   storageKey: string,
     *   storageArea: () => {get: Function, set: Function, remove: Function}|undefined,
     *   maxStoredChars?: number,
     *   maxEntries?: number,
     *   ttlMs?: number,
     *   now?: () => number
     * }} options
     */
    constructor({ storageKey, storageArea, maxStoredChars = 1_000_000, ...options }) {
        super(options);
        this.storageKey = storageKey;
        this.storageArea = storageArea;
        this.maxStoredChars = maxStoredChars;
        this.loading = null;
        this.cleared = false;
        this.saveQueued = false;
        this.saves = Promise.resolve();
    }

    /**
     * Loads the stored entries, once.
     * @returns {Promise<void>}
     */
    ready() {
        this.loading ??= this.load();
        return this.loading;
    }

    async load() {
        let stored;
        try {
            stored = (await this.storageArea().get([this.storageKey]))?.[this.storageKey];
        } catch {
            return;
        }
        // Entries read before a `clear` must not come back after it.
        if (this.cleared || this.maxEntries <= 0 || !Array.isArray(stored)) return;

        const current = this.now();
        for (const item of stored.slice(-this.maxEntries)) {
            const [key, value, expiresAt] = Array.isArray(item) ? item : [];
            // An expiry further away than the TTL means the clock was set back.
            if (typeof key === 'string' && value && typeof value === 'object'
                && expiresAt > current && expiresAt <= current + this.ttlMs) {
                this.entries.set(key, { value, expiresAt });
            }
        }
        // Drop what expired while the page was unloaded
        if (this.entries.size < stored.length) this.save();
    }

    set(key, value, ttlOverrideMs) {
        super.set(key, value, ttlOverrideMs);
        this.save();
    }

    clear() {
        super.clear();
        this.cleared = true;
        this.loading = Promise.resolve();
        this.save();
    }

    /**
     * Queues a write of whatever the cache holds when the write starts, so that a burst of
     * changes costs one write and an older state never lands on top of a newer one.
     * @returns {Promise<void>}
     */
    save() {
        if (!this.saveQueued) {
            this.saveQueued = true;
            this.saves = this.saves.then(async () => {
                this.saveQueued = false;
                const items = this.storedItems();
                try {
                    if (items.length > 0) {
                        await this.storageArea().set({ [this.storageKey]: items });
                    } else {
                        await this.storageArea().remove([this.storageKey]);
                    }
                } catch {
                    // The answer is still in memory
                }
            });
        }
        return this.saves;
    }

    /** The newest entries that fit in `maxStoredChars`, oldest first. API keys share the quota. */
    storedItems() {
        this.pruneExpired();
        const items = [];
        let chars = 0;
        for (const [key, { value, expiresAt }] of [...this.entries].reverse()) {
            const size = key.length + JSON.stringify(value).length;
            if (chars + size > this.maxStoredChars) continue;
            chars += size;
            items.push([key, value, expiresAt]);
        }
        return items.reverse();
    }
}

/**
 * Deduplicates concurrent identical async operations by key.
 */
export class InFlightDeduper {
    constructor() {
        this.pending = new Map();
        this.joined = 0;
    }

    get size() {
        return this.pending.size;
    }

    /**
     * @param {string} key
     * @returns {boolean}
     */
    has(key) {
        return this.pending.has(key);
    }

    /**
     * @template T
     * @param {string} key
     * @param {() => Promise<T>} factory
     * @returns {Promise<T>}
     */
    run(key, factory) {
        if (this.pending.has(key)) {
            this.joined += 1;
            return this.pending.get(key).then(cloneCacheValue);
        }

        let promise;
        try {
            promise = Promise.resolve().then(() => factory());
        } catch (error) {
            return Promise.reject(error);
        }

        const tracked = promise.finally(() => {
            if (this.pending.get(key) === tracked) {
                this.pending.delete(key);
            }
        });

        this.pending.set(key, tracked);
        return tracked.then(cloneCacheValue);
    }

    clear() {
        this.pending.clear();
    }

    stats() {
        return {
            inFlight: this.pending.size,
            joined: this.joined
        };
    }
}

/**
 * Factory for in-flight request deduplicators.
 * @returns {InFlightDeduper}
 */
export function createInFlightDeduper() {
    return new InFlightDeduper();
}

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
        baseURL = rawBaseURL.replace(TRAILING_SLASHES_RE, '');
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
                // Claude thinks by default and thinking counts toward max_tokens, so leave room for the answer.
                max_tokens: Math.max(tokens, 4096),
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
        let answer = '';
        for (let i = 0; i < data.content.length; i += 1) {
            const part = data.content[i];
            if (part?.type === 'text' && typeof part.text === 'string') {
                answer += part.text;
            }
        }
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
        let answer = '';
        for (let i = 0; i < parts.length; i += 1) {
            const part = parts[i];
            // Skip Gemini 2.5 internal thinking blocks so reasoning never leaks into the answer.
            if (!part?.thought && typeof part?.text === 'string') {
                answer += part.text;
            }
        }
        if (!answer.trim()) {
            throw new Error('Invalid API response format');
        }
        const sources = new Set();
        const chunks = candidate?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
            for (let i = 0; i < chunks.length; i += 1) {
                const uri = chunks[i]?.web?.uri;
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

function createAbortError(message = 'The operation was aborted') {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
}

function defaultSleep(ms, signal) {
    if (signal?.aborted) {
        return Promise.reject(createAbortError());
    }
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(createAbortError());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener?.('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener?.('abort', onAbort, { once: true });
    });
}

/**
 * Parses an HTTP Retry-After header (delay-seconds or HTTP-date) into milliseconds.
 * @param {string|null|undefined} headerValue
 * @param {number} [nowMs]
 * @returns {number|null}
 */
export function parseRetryAfter(headerValue, nowMs = Date.now()) {
    if (typeof headerValue !== 'string') return null;
    const trimmed = headerValue.trim();
    if (!trimmed) return null;

    if (RETRY_AFTER_NUMBER_RE.test(trimmed)) {
        const seconds = Number(trimmed);
        if (!Number.isFinite(seconds) || seconds < 0) return null;
        return Math.round(seconds * 1000);
    }

    const targetMs = Date.parse(trimmed);
    if (!Number.isFinite(targetMs)) return null;
    return Math.max(0, targetMs - nowMs);
}

/**
 * Computes bounded backoff delay in milliseconds, honoring Retry-After when present.
 * @param {number} attempt - Zero-based retry attempt index
 * @param {{baseDelayMs?: number, maxDelayMs?: number, jitter?: boolean, random?: () => number, retryAfterMs?: number|null}} [options]
 * @returns {number}
 */
export function computeBackoffDelay(
    attempt,
    { baseDelayMs = 200, maxDelayMs = 5000, jitter = true, random = Math.random, retryAfterMs = null } = {}
) {
    const cap = Number.isFinite(maxDelayMs) ? Math.max(0, maxDelayMs) : 5000;
    if (retryAfterMs !== null && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
        return Math.min(cap, retryAfterMs);
    }
    const base = Number.isFinite(baseDelayMs) ? Math.max(0, baseDelayMs) : 200;
    const expDelay = Math.min(cap, base * (2 ** Math.max(0, attempt)));
    if (!jitter) return expDelay;
    const factor = 0.5 + 0.5 * Math.min(1, Math.max(0, random()));
    return Math.min(cap, Math.round(expDelay * factor));
}

/**
 * Executes fetch with timeout enforcement and bounded exponential backoff retry for
 * transient HTTP 429/502/503/504 responses. Never retries 400/401/403 or aborts.
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {Object} [options]
 * @returns {Promise<{response: Response, attempts: number, cleanup: () => void}>}
 */
export async function fetchWithRetry(url, init = {}, options = {}) {
    const {
        fetchImpl = globalThis.fetch,
        timeoutMs = 30_000,
        maxRetries = 2,
        baseDelayMs = 200,
        maxDelayMs = 5000,
        jitter = true,
        random = Math.random,
        now = () => Date.now(),
        sleep = defaultSleep,
        secrets = [],
        retryableStatuses = RETRYABLE_STATUS_CODES
    } = options;

    const controller = new AbortController();
    const externalSignal = init?.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
        if (externalSignal.aborted) {
            throw createAbortError();
        }
        externalSignal.addEventListener?.('abort', onExternalAbort, { once: true });
    }

    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30_000;
    const deadlineMs = now() + effectiveTimeout;
    const timeoutId = setTimeout(() => controller.abort(), effectiveTimeout);

    const cleanup = () => {
        clearTimeout(timeoutId);
        externalSignal?.removeEventListener?.('abort', onExternalAbort);
    };

    const allowedRetries = Number.isFinite(maxRetries) ? Math.max(0, Math.floor(maxRetries)) : 2;

    for (let attempt = 0; attempt <= allowedRetries; attempt += 1) {
        if (controller.signal.aborted) {
            cleanup();
            throw createAbortError();
        }

        let response;
        try {
            response = await fetchImpl(url, { ...init, signal: controller.signal });
        } catch (error) {
            cleanup();
            if (error?.name === 'AbortError' || controller.signal.aborted) {
                throw createAbortError(error?.message);
            }
            if (error instanceof Error) {
                const sanitized = redactSecrets(error.message, secrets);
                if (sanitized !== error.message) {
                    const wrapped = error instanceof TypeError ? new TypeError(sanitized) : new Error(sanitized);
                    throw wrapped;
                }
                throw error;
            }
            if (typeof error === 'string') {
                throw redactSecrets(error, secrets);
            }
            throw error;
        }

        if (response.ok || attempt >= allowedRetries || !retryableStatuses.has(response.status)) {
            return { response, attempts: attempt + 1, cleanup };
        }

        const retryAfterHeader = response.headers && typeof response.headers.get === 'function'
            ? response.headers.get('Retry-After')
            : null;
        const retryAfterMs = parseRetryAfter(retryAfterHeader, now());
        const delayMs = computeBackoffDelay(attempt, {
            baseDelayMs,
            maxDelayMs,
            jitter,
            random,
            retryAfterMs
        });

        const remainingMs = deadlineMs - now();
        if (remainingMs <= 0 || controller.signal.aborted) {
            cleanup();
            throw createAbortError();
        }

        // Retrying before the server's Retry-After only spends another request, so report this response.
        if (retryAfterMs !== null && (retryAfterMs > delayMs || retryAfterMs >= remainingMs)) {
            return { response, attempts: attempt + 1, cleanup };
        }

        try {
            if (response.body && typeof response.body.cancel === 'function') {
                Promise.resolve(response.body.cancel()).catch(() => {});
            }
        } catch {
            // Ignore stream cancel errors on mock responses
        }

        try {
            await sleep(Math.min(delayMs, remainingMs), controller.signal);
        } catch (error) {
            cleanup();
            if (error?.name === 'AbortError' || controller.signal.aborted) {
                throw createAbortError(error?.message);
            }
            throw error;
        }
    }

    cleanup();
    throw createAbortError();
}

/**
 * Builds a deterministic, secret-free cache key for an AI provider request.
 * @param {{namespace?: string, operation: string, provider: string, baseURL: string, model: string, apiKey: string, body: string}} params
 * @returns {string}
 */
export function buildProviderCacheKey({ namespace = 'default', operation, provider, baseURL, model, apiKey, body }) {
    return [
        namespace,
        operation,
        provider,
        baseURL,
        model,
        fingerprintSecret(apiKey),
        fingerprintSecret(body)
    ].join(':');
}

function formatProviderHttpError(config, operation, status) {
    if (operation === 'summarize') {
        if (status === 401) return new Error('Invalid API key (401)');
        if (status === 403) return new Error('Access denied (403)');
        if (status === 429) return new Error('Rate limit exceeded (429). Please try again later.');
        return new Error(`API request failed: ${status}`);
    }
    if (status === 401) return new Error('Invalid or expired API key (401)');
    if (status === 403) return new Error('Access denied (403)');
    if (status === 429) return new Error('Rate limit exceeded. Please try again later (429)');
    if (status >= 500 && status < 600) return new Error(`${config.meta.name} service unavailable (${status})`);
    return new Error(`API request failed: ${status}`);
}

function formatProviderRequestError(config, operation, error) {
    if (error?.name === 'AbortError') {
        return new Error(operation === 'summarize' ? 'Summarization request timed out' : 'AI search request timed out');
    }
    if (error instanceof TypeError) {
        return new Error(`Can't reach ${config.meta.name}. Check your internet connection and try again.`);
    }
    if (error instanceof Error) {
        const sanitized = redactSecrets(error.message, [config.apiKey]);
        return sanitized === error.message ? error : new Error(sanitized);
    }
    if (typeof error === 'string') {
        return redactSecrets(error, [config.apiKey]);
    }
    return error;
}

/**
 * Executes a multi-provider AI request with optional LRU TTL caching, in-flight
 * deduplication, bounded transient retries, and secret redaction.
 * @param {string|{provider?: string, apiKey?: string, baseURL?: string, model?: string}} apiKeyOrConfig
 * @param {Object} [options]
 * @returns {Promise<{answer: string, sources: string[]}>}
 */
export async function executeProviderRequest(apiKeyOrConfig, options = {}) {
    const config = normalizeProviderConfig(apiKeyOrConfig, { requireApiKey: true });
    const {
        operation = 'search',
        systemPrompt,
        userPrompt,
        maxTokens,
        timeoutMs = 30_000,
        retry = {},
        cache = null,
        deduper = null,
        bypassCache = false,
        cacheNamespace = operation,
        shouldCache = null,
        fetchImpl,
        sleep,
        now,
        random
    } = options;

    const req = buildProviderRequest(config, {
        operation,
        systemPrompt,
        userPrompt,
        maxTokens
    });

    const key = (cache || deduper)
        ? buildProviderCacheKey({
            namespace: cacheNamespace,
            operation,
            provider: config.provider,
            baseURL: config.baseURL,
            model: config.model,
            apiKey: config.apiKey,
            body: req.body
        })
        : '';

    if (cache && !bypassCache) {
        const cached = cache.get(key);
        if (cached !== undefined) {
            return cached;
        }
    }

    const runAttempt = async () => {
        if (cache && !bypassCache) {
            const cached = cache.get(key);
            if (cached !== undefined) {
                return cached;
            }
        }

        const { response, cleanup } = await fetchWithRetry(
            req.url,
            { method: 'POST', headers: req.headers, body: req.body },
            {
                ...retry,
                timeoutMs,
                fetchImpl,
                sleep,
                now,
                random,
                secrets: [config.apiKey]
            }
        );

        let data;
        try {
            if (!response.ok) {
                throw formatProviderHttpError(config, operation, response.status);
            }
            // The timeout stays armed until the body is fully read so a stalled body cannot hang forever.
            data = await response.json();
        } finally {
            cleanup();
        }

        const parsed = parseProviderResponse(config.provider, operation, data);
        if (cache && !bypassCache && (typeof shouldCache !== 'function' || shouldCache())) {
            cache.set(key, parsed);
        }
        return parsed;
    };

    try {
        return deduper && !bypassCache
            ? await deduper.run(key, runAttempt)
            : await runAttempt();
    } catch (error) {
        throw formatProviderRequestError(config, operation, error);
    }
}

export async function requestAISearch(query, apiKeyOrConfig, options = {}) {
    const config = normalizeProviderConfig(apiKeyOrConfig, { requireApiKey: true });
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';
    if (!trimmedQuery) {
        throw new Error('Search query is required');
    }

    return executeProviderRequest(config, {
        ...options,
        operation: 'search',
        userPrompt: trimmedQuery
    });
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
            const nowIso = new Date().toISOString();
            const existing = visited.find(v => v.url === url);
            if (existing) {
                existing.visits = (existing.visits || 0) + 1;
                existing.lastVisit = nowIso;
            } else {
                visited.unshift({
                    url,
                    title: title || this.extractDomain(url),
                    visits: 1,
                    firstVisit: nowIso,
                    lastVisit: nowIso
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
            const { hostname } = new URL(url);
            return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
        } catch {
            return url;
        }
    }
}
