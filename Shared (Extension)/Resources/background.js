import {
    AI_PROVIDERS,
    DEFAULT_AI_PROVIDER,
    PROVIDER_MODEL_PRESETS,
    StoredLRUCache,
    buildPrompt,
    createInFlightDeduper,
    executeProviderRequest,
    normalizeProviderConfig,
    redactSecrets,
    requestAISearch,
    restoreRecord
} from './nova-shared.js';

const SAVED_SUMMARIES_KEY = 'savedSummaries';
export const MAX_SAVED_SUMMARIES = 100;
export const AI_CACHE_MAX_ENTRIES = 50;
export const AI_CACHE_TTL_MS = 5 * 60 * 1000;
const AI_CACHE_STORAGE_KEY = 'aiResponseCache';
const SUMMARIZE_TIMEOUT_MS = 30_000;
const CONNECTION_CHECK_TIMEOUT_MS = 15_000;

let summaryWriteQueue = Promise.resolve();
// Session storage is memory-only: Safari drops it on quit, along with the API keys.
const aiResponseCache = new StoredLRUCache({
    storageKey: AI_CACHE_STORAGE_KEY,
    storageArea: () => browser.storage.session,
    maxEntries: AI_CACHE_MAX_ENTRIES,
    ttlMs: AI_CACHE_TTL_MS
});
const aiInFlightRequests = createInFlightDeduper();
let configGeneration = 0;

export function clearBackgroundAICache() {
    configGeneration += 1;
    aiResponseCache.clear();
    aiInFlightRequests.clear();
}

export function getBackgroundCacheStats() {
    return {
        cache: aiResponseCache.stats(),
        inFlight: aiInFlightRequests.stats(),
        configGeneration
    };
}

browser.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName !== 'session' || !changes || typeof changes !== 'object') {
        return;
    }
    if ('aiProvider' in changes || 'providerConfigs' in changes || 'perplexityAPIKey' in changes) {
        configGeneration += 1;
        aiResponseCache.clear();
    }
});

function enqueueSummaryWrite(operation) {
    const run = summaryWriteQueue.then(operation, operation);
    summaryWriteQueue = run.catch(() => {});
    return run;
}

function formatErrorMessage(error, fallback = 'Unexpected error', secrets = []) {
    if (error && typeof error.message === 'string' && error.message) {
        return redactSecrets(error.message, secrets);
    }
    if (error !== undefined && error !== null && String(error)) {
        return redactSecrets(String(error), secrets);
    }
    return fallback;
}

export function createSummaryId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    return `summary-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeSummaryRecord(input) {
    if (!input || typeof input !== 'object') {
        return null;
    }

    const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
    if (!summary) {
        return null;
    }

    const url = typeof input.url === 'string' ? input.url.trim() : '';
    const rawTitle = typeof input.title === 'string' ? input.title.trim() : '';
    const title = rawTitle || url || 'Untitled';
    const rawId = typeof input.id === 'string' ? input.id.trim() : '';
    const id = rawId || createSummaryId();
    const createdAt = typeof input.createdAt === 'string' && input.createdAt.trim()
        ? input.createdAt.trim()
        : new Date().toISOString();

    return {
        id,
        url,
        title,
        summary,
        createdAt
    };
}

export function upsertSavedSummary(existing, input) {
    const list = Array.isArray(existing) ? existing : [];
    const rawId = input && typeof input === 'object' && typeof input.id === 'string' ? input.id.trim() : '';
    const index = rawId ? list.findIndex(item => item && item.id === rawId) : -1;
    const hasExplicitCreatedAt = Boolean(
        input && typeof input === 'object' && typeof input.createdAt === 'string' && input.createdAt.trim()
    );
    const normalizedInput = index >= 0 && !hasExplicitCreatedAt && list[index]?.createdAt
        ? { ...input, createdAt: list[index].createdAt }
        : input;

    const record = normalizeSummaryRecord(normalizedInput);
    if (!record) {
        return { error: 'Summary content is required', summaries: list };
    }

    const matchIndex = index >= 0 ? index : list.findIndex(item => item && item.id === record.id);

    let updated;
    if (matchIndex >= 0) {
        updated = list.slice();
        updated[matchIndex] = record;
    } else {
        updated = [record, ...list];
    }

    if (updated.length > MAX_SAVED_SUMMARIES) {
        updated = updated.slice(0, MAX_SAVED_SUMMARIES);
    }

    return { summary: record, summaries: updated };
}

export function removeSavedSummary(existing, id) {
    if (typeof id !== 'string' || !id.trim()) {
        return { error: 'Summary id is required', deleted: false, summaries: Array.isArray(existing) ? existing : [] };
    }

    const targetId = id.trim();
    const list = Array.isArray(existing) ? existing : [];
    let deleted = false;
    const filtered = list.filter(item => {
        if (!item) {
            return false;
        }
        if (item.id === targetId) {
            deleted = true;
            return false;
        }
        return true;
    });

    return {
        deleted,
        summaries: filtered
    };
}

async function readSavedSummaries() {
    const result = await browser.storage.local.get([SAVED_SUMMARIES_KEY]);
    if (!Array.isArray(result[SAVED_SUMMARIES_KEY])) {
        return [];
    }
    return result[SAVED_SUMMARIES_KEY].filter(
        item => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()
    );
}

/**
 * Puts back a summary that was just deleted, where it was in the list.
 * @param {Object} summaryInput - The deleted summary
 * @param {number} index - Where it was
 * @returns {Promise<{success: boolean, summaries: Array}|{error: string}>}
 */
export function handleRestoreSummary(summaryInput, index) {
    return enqueueSummaryWrite(async () => {
        try {
            const summary = normalizeSummaryRecord(summaryInput);
            if (!summary || !Number.isInteger(index) || index < 0) {
                return { error: 'Could not restore summary' };
            }
            const summaries = restoreRecord(await readSavedSummaries(), summary, index).slice(0, MAX_SAVED_SUMMARIES);
            await browser.storage.local.set({ [SAVED_SUMMARIES_KEY]: summaries });
            return { success: true, summaries };
        } catch (error) {
            return { error: formatErrorMessage(error, 'Could not restore summary') };
        }
    });
}

export function handleSaveSummary(summaryInput) {
    return enqueueSummaryWrite(async () => {
        try {
            const existing = await readSavedSummaries();
            const result = upsertSavedSummary(existing, summaryInput);
            if (result.error) {
                return { error: result.error };
            }

            await browser.storage.local.set({ [SAVED_SUMMARIES_KEY]: result.summaries });
            return {
                success: true,
                summary: result.summary,
                summaries: result.summaries
            };
        } catch (error) {
            return { error: formatErrorMessage(error, 'Could not save summary') };
        }
    });
}

export async function handleGetSummaries() {
    try {
        const summaries = await readSavedSummaries();
        return { summaries };
    } catch (error) {
        return { error: formatErrorMessage(error, 'Could not load summaries'), summaries: [] };
    }
}

export function handleDeleteSummary(id) {
    return enqueueSummaryWrite(async () => {
        try {
            const existing = await readSavedSummaries();
            const result = removeSavedSummary(existing, id);
            if (result.error) {
                return { error: result.error };
            }

            await browser.storage.local.set({ [SAVED_SUMMARIES_KEY]: result.summaries });
            return {
                success: true,
                deleted: result.deleted,
                summaries: result.summaries
            };
        } catch (error) {
            return { error: formatErrorMessage(error, 'Could not delete summary') };
        }
    });
}

async function getStoredProviderConfig() {
    const stored = await browser.storage.session.get([
        'aiProvider',
        'providerConfigs',
        'perplexityAPIKey'
    ]);
    const provider = typeof stored?.aiProvider === 'string' && stored.aiProvider.trim()
        ? stored.aiProvider.trim().toLowerCase()
        : DEFAULT_AI_PROVIDER;
    const providerConfigs = stored?.providerConfigs && typeof stored.providerConfigs === 'object'
        ? stored.providerConfigs
        : {};
    const activeEntry = providerConfigs[provider] && typeof providerConfigs[provider] === 'object'
        ? providerConfigs[provider]
        : {};
    const apiKey = activeEntry.apiKey
        || (provider === DEFAULT_AI_PROVIDER ? stored?.perplexityAPIKey : undefined)
        || '';

    return {
        provider,
        apiKey,
        legacyPerplexityAPIKey: typeof stored?.perplexityAPIKey === 'string' ? stored.perplexityAPIKey : '',
        baseURL: typeof activeEntry.baseURL === 'string' ? activeEntry.baseURL : '',
        model: typeof activeEntry.model === 'string' ? activeEntry.model : '',
        providerConfigs
    };
}

async function saveProviderSettings(request) {
    if (typeof request.apiKey !== 'string' || !request.apiKey.trim()) {
        return { error: 'Valid API key is required' };
    }

    let existing;
    try {
        existing = await getStoredProviderConfig();
    } catch {
        existing = { provider: DEFAULT_AI_PROVIDER, providerConfigs: {} };
    }

    const provider = typeof request.provider === 'string' && request.provider.trim()
        ? request.provider.trim().toLowerCase()
        : (existing.provider || DEFAULT_AI_PROVIDER);

    let normalized;
    try {
        normalized = normalizeProviderConfig({
            provider,
            apiKey: request.apiKey,
            baseURL: request.baseURL,
            model: request.model
        });
    } catch (error) {
        return { error: formatErrorMessage(error, 'Invalid provider configuration', [request.apiKey]) };
    }

    const nextConfigs = {
        ...existing.providerConfigs,
        [normalized.provider]: {
            apiKey: normalized.apiKey,
            baseURL: typeof request.baseURL === 'string' ? request.baseURL.trim().replace(/\/+$/, '') : '',
            model: typeof request.model === 'string' ? request.model.trim() : ''
        }
    };

    const payload = {
        aiProvider: normalized.provider,
        providerConfigs: nextConfigs
    };
    if (normalized.provider === DEFAULT_AI_PROVIDER) {
        payload.perplexityAPIKey = normalized.apiKey;
    }

    configGeneration += 1;
    aiResponseCache.clear();
    await browser.storage.session.set(payload);
    return { success: true };
}

export async function handleTestProviderConnection(request = {}) {
    let stored;
    try {
        stored = await getStoredProviderConfig();
    } catch {
        stored = { provider: DEFAULT_AI_PROVIDER, apiKey: '', baseURL: '', model: '', providerConfigs: {} };
    }

    const provider = typeof request.provider === 'string' && request.provider.trim()
        ? request.provider.trim().toLowerCase()
        : stored.provider;

    const storedEntry = stored.providerConfigs?.[provider] && typeof stored.providerConfigs[provider] === 'object'
        ? stored.providerConfigs[provider]
        : (provider === stored.provider ? stored : {});

    let apiKey;
    if (Object.prototype.hasOwnProperty.call(request, 'apiKey') && request.apiKey !== undefined) {
        if (typeof request.apiKey !== 'string' || !request.apiKey.trim()) {
            return { ok: false, success: false, provider, error: 'Valid API key is required' };
        }
        apiKey = request.apiKey.trim();
    } else {
        apiKey = storedEntry.apiKey
            || (provider === stored.provider ? stored.apiKey : '')
            || (provider === DEFAULT_AI_PROVIDER ? stored.legacyPerplexityAPIKey : '')
            || '';
        if (!apiKey) {
            return { ok: false, success: false, provider, error: 'API key not configured' };
        }
        // A saved key only goes to the address it was saved for.
        const requestedURL = typeof request.baseURL === 'string' ? request.baseURL.trim() : '';
        if (requestedURL && requestedURL !== (storedEntry.baseURL || '').trim()) {
            return { ok: false, success: false, provider, error: 'Enter the API key to test a different base URL' };
        }
    }

    const baseURL = request.baseURL !== undefined
        ? (typeof request.baseURL === 'string' ? request.baseURL : '')
        : (storedEntry.baseURL || '');
    const model = request.model !== undefined
        ? (typeof request.model === 'string' ? request.model : '')
        : (storedEntry.model || '');

    let config;
    try {
        config = normalizeProviderConfig({ provider, apiKey, baseURL, model }, { requireApiKey: true });
    } catch (error) {
        return {
            ok: false,
            success: false,
            provider,
            error: formatErrorMessage(error, 'Invalid provider configuration', [apiKey])
        };
    }

    const startMs = Date.now();
    try {
        const parsed = await executeProviderRequest(config, {
            operation: 'summarize',
            systemPrompt: 'Reply with OK.',
            userPrompt: 'Connection check: reply with OK.',
            maxTokens: 8,
            timeoutMs: request.timeoutMs ?? CONNECTION_CHECK_TIMEOUT_MS,
            retry: { maxRetries: 0 },
            bypassCache: true
        });
        return {
            ok: true,
            success: true,
            provider: config.provider,
            model: config.model,
            latencyMs: Math.max(0, Date.now() - startMs),
            preview: parsed.answer.slice(0, 80)
        };
    } catch (error) {
        return {
            ok: false,
            success: false,
            provider: config.provider,
            model: config.model,
            error: formatErrorMessage(error, 'Connection check failed', [config.apiKey])
        };
    }
}

browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request !== 'object' || Array.isArray(request) || typeof request.action !== 'string') {
        return false;
    }

    if (request.action === "getPageContent") {
        browser.tabs.query({ active: true, currentWindow: true })
            .then(tabs => {
                if (!tabs || !tabs[0]) {
                    sendResponse({ error: 'No active tab found' });
                    return;
                }
                return browser.tabs.sendMessage(tabs[0].id, { action: "getPageContent" })
                    .then(response => sendResponse(response));
            })
            .catch(error => sendResponse({ error: formatErrorMessage(error, 'Could not get page content') }));
        return true;
    }

    if (request.action === "summarize") {
        handleSummarization(request.data, { bypassCache: Boolean(request.bypassCache) }).then(sendResponse);
        return true;
    }

    if (request.action === "search" || request.action === "askAI") {
        handleSearch(request.query, request.page, { bypassCache: Boolean(request.bypassCache) }).then(sendResponse);
        return true;
    }

    if (request.action === "saveAPIKey" || request.action === "saveProviderConfig") {
        saveProviderSettings(request)
            .then(sendResponse)
            .catch(error => sendResponse({ error: formatErrorMessage(error, 'Could not save API key', [request.apiKey]) }));
        return true;
    }

    if (request.action === "getAPIKey") {
        getStoredProviderConfig()
            .then(config => sendResponse({ apiKey: config.apiKey || undefined }))
            .catch(error => sendResponse({ error: formatErrorMessage(error, 'Could not get API key') }));
        return true;
    }

    if (request.action === "getProviderConfig") {
        getStoredProviderConfig()
            .then(config => sendResponse({
                provider: config.provider,
                apiKey: config.apiKey || undefined,
                baseURL: config.baseURL,
                model: config.model,
                providerConfigs: config.providerConfigs,
                providers: AI_PROVIDERS,
                presets: PROVIDER_MODEL_PRESETS
            }))
            .catch(error => sendResponse({ error: formatErrorMessage(error, 'Could not get provider configuration') }));
        return true;
    }

    if (request.action === "testProviderConnection") {
        handleTestProviderConnection(request).then(sendResponse);
        return true;
    }

    if (request.action === "checkNewTabStatus") {
        // Check if new tab override is working
        checkNewTabOverride().then(sendResponse);
        return true;
    }

    if (request.action === "saveSummary") {
        handleSaveSummary(request.summary).then(sendResponse);
        return true;
    }

    if (request.action === "getSummaries") {
        handleGetSummaries().then(sendResponse);
        return true;
    }

    if (request.action === "restoreSummary") {
        handleRestoreSummary(request.summary, request.index).then(sendResponse);
        return true;
    }

    if (request.action === "deleteSummary") {
        handleDeleteSummary(request.id).then(sendResponse);
        return true;
    }

    return false;
});

async function checkNewTabOverride() {
    try {
        // Try to create a test tab to see if our new tab page loads
        const manifest = browser.runtime.getManifest();
        const hasNewTabOverride = manifest.chrome_url_overrides && manifest.chrome_url_overrides.newtab;

        return { 
            enabled: hasNewTabOverride,
            url: hasNewTabOverride ? browser.runtime.getURL(manifest.chrome_url_overrides.newtab) : null
        };
    } catch (error) {
        console.error('Error checking new tab override:', error);
        return { enabled: false };
    }
}

export async function handleSummarization(data, options = {}) {
    const {
        timeoutMs = SUMMARIZE_TIMEOUT_MS,
        bypassCache = false,
        retry,
        fetchImpl,
        sleep,
        now,
        random
    } = options;
    let storedKey = '';
    try {
        if (!data || typeof data !== 'object' || typeof data.content !== 'string' || !data.content.trim()) {
            return { error: 'Page content is required for summarization' };
        }

        const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Untitled';
        const url = typeof data.url === 'string' ? data.url : '';
        const content = data.content.trim();

        const generation = configGeneration;
        const [stored] = await Promise.all([getStoredProviderConfig(), aiResponseCache.ready()]);
        if (!stored.apiKey) {
            return { error: 'API key not configured' };
        }
        storedKey = stored.apiKey;

        const config = normalizeProviderConfig(stored);
        const userPrompt = buildPrompt({
            page: {
                title,
                url,
                text: content,
                metadata: data.metadata,
                headings: data.headings
            }
        });

        const parsed = await executeProviderRequest(config, {
            operation: 'summarize',
            systemPrompt: 'You are a helpful assistant that summarizes web content concisely. Keep summaries under 200 words.',
            userPrompt,
            maxTokens: 512,
            timeoutMs,
            retry,
            cache: aiResponseCache,
            deduper: aiInFlightRequests,
            bypassCache,
            cacheNamespace: 'summarize',
            shouldCache: () => generation === configGeneration,
            fetchImpl,
            sleep,
            now,
            random
        });

        return {
            summary: parsed.answer,
            title,
            url
        };
    } catch (error) {
        return { error: formatErrorMessage(error, 'Summarization failed', [storedKey]) };
    }
}

export async function handleSearch(question, page, options = {}) {
    const {
        timeoutMs,
        bypassCache = false,
        retry,
        fetchImpl,
        sleep,
        now,
        random
    } = options;
    let storedKey = '';
    try {
        // Summarize Page sends the page with an empty question
        if (typeof question !== 'string' || (!question.trim() && !page?.text)) {
            return { error: 'Search query is required' };
        }
        const generation = configGeneration;
        const [stored] = await Promise.all([getStoredProviderConfig(), aiResponseCache.ready()]);
        if (!stored.apiKey) {
            return { error: 'API key not configured' };
        }
        storedKey = stored.apiKey;

        return await requestAISearch(buildPrompt({ question, page }), stored, {
            timeoutMs,
            retry,
            cache: aiResponseCache,
            deduper: aiInFlightRequests,
            bypassCache,
            cacheNamespace: 'search',
            shouldCache: () => generation === configGeneration,
            fetchImpl,
            sleep,
            now,
            random
        });
    } catch (error) {
        return { error: formatErrorMessage(error, 'Search failed', [storedKey]) };
    }
}

browser.action.onClicked.addListener((tab) => {
    browser.action.openPopup();
});
