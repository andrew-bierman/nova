import { requestAISearch } from './nova-shared.js';

const SAVED_SUMMARIES_KEY = 'savedSummaries';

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
    const record = normalizeSummaryRecord(input);
    if (!record) {
        return { error: 'Summary content is required', summaries: Array.isArray(existing) ? existing : [] };
    }

    const list = Array.isArray(existing) ? existing : [];
    const index = list.findIndex(item => item && item.id === record.id);

    let updated;
    if (index >= 0) {
        updated = list.slice();
        updated[index] = record;
    } else {
        updated = [record, ...list];
    }

    return { summary: record, summaries: updated };
}

export function removeSavedSummary(existing, id) {
    if (typeof id !== 'string' || !id.trim()) {
        return { error: 'Summary id is required', deleted: false, summaries: Array.isArray(existing) ? existing : [] };
    }

    const targetId = id.trim();
    const list = Array.isArray(existing) ? existing : [];
    const filtered = list.filter(item => item && item.id !== targetId);

    return {
        deleted: filtered.length < list.length,
        summaries: filtered
    };
}

async function readSavedSummaries() {
    const result = await browser.storage.local.get([SAVED_SUMMARIES_KEY]);
    return Array.isArray(result[SAVED_SUMMARIES_KEY]) ? result[SAVED_SUMMARIES_KEY] : [];
}

export async function handleSaveSummary(summaryInput) {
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
        return { error: error.message };
    }
}

export async function handleGetSummaries() {
    try {
        const summaries = await readSavedSummaries();
        return { summaries };
    } catch (error) {
        return { error: error.message, summaries: [] };
    }
}

export async function handleDeleteSummary(id) {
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
        return { error: error.message };
    }
}

browser.runtime.onMessage.addListener((request, sender, sendResponse) => {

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
            .catch(error => sendResponse({ error: error.message }));
        return true;
    }

    if (request.action === "summarize") {
        handleSummarization(request.data).then(sendResponse);
        return true;
    }

    if (request.action === "search" || request.action === "askAI") {
        handleSearch(request.query).then(sendResponse);
        return true;
    }

    if (request.action === "saveAPIKey") {
        browser.storage.session.set({ perplexityAPIKey: request.apiKey })
            .then(() => sendResponse({ success: true }));
        return true;
    }

    if (request.action === "getAPIKey") {
        browser.storage.session.get(['perplexityAPIKey'])
            .then(result => sendResponse({ apiKey: result.perplexityAPIKey }));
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

    if (request.action === "deleteSummary") {
        handleDeleteSummary(request.id).then(sendResponse);
        return true;
    }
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

async function handleSummarization(data) {
    try {
        const { perplexityAPIKey } = await browser.storage.session.get(['perplexityAPIKey']);
        if (!perplexityAPIKey) {
            return { error: 'API key not configured' };
        }


        const response = await fetch('https://api.perplexity.ai/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${perplexityAPIKey}`
            },
            body: JSON.stringify({
                model: 'sonar',
                messages: [
                    {
                        role: 'system',
                        content: 'You are a helpful assistant that summarizes web content concisely. Keep summaries under 200 words.'
                    },
                    {
                        role: 'user',
                        content: `Please summarize the following webpage:\n\nTitle: ${data.title}\nContent: ${data.content}`
                    }
                ],
                temperature: 0.2,
                max_tokens: 512
            })
        });


        if (!response.ok) {
            throw new Error(`API request failed: ${response.status}`);
        }

        const result = await response.json();

        if (!result.choices || !result.choices[0] || !result.choices[0].message) {
            throw new Error('Invalid API response format');
        }

        return {
            summary: result.choices[0].message.content,
            title: data.title,
            url: data.url
        };
    } catch (error) {
        return { error: error.message };
    }
}

async function handleSearch(query) {
    try {
        const { perplexityAPIKey } = await browser.storage.session.get(['perplexityAPIKey']);
        if (!perplexityAPIKey) {
            return { error: 'API key not configured' };
        }

        return await requestAISearch(query, perplexityAPIKey);
    } catch (error) {
        return { error: error.message };
    }
}

browser.action.onClicked.addListener((tab) => {
    browser.action.openPopup();
});
