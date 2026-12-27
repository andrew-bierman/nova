import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

let messageListener;
let actionClickListener;
let sessionStore = {};
let activeTabs = [];
let tabsQueryError = null;
let sendMessageImpl = async () => ({ content: '' });
let manifestImpl = () => ({ chrome_url_overrides: { newtab: 'newtab.html' } });
let openPopupCalls = 0;

globalThis.browser = {
    runtime: {
        onMessage: { addListener: cb => { messageListener = cb; } },
        getManifest: () => manifestImpl(),
        getURL: path => `safari-web-extension://test-id/${path}`
    },
    tabs: {
        query: async () => {
            if (tabsQueryError) throw tabsQueryError;
            return activeTabs;
        },
        sendMessage: (tabId, msg) => sendMessageImpl(tabId, msg)
    },
    storage: {
        session: {
            get: async keys => {
                const out = {};
                for (const k of keys) {
                    if (k in sessionStore) out[k] = sessionStore[k];
                }
                return out;
            },
            set: async values => {
                Object.assign(sessionStore, values);
            }
        }
    },
    action: {
        onClicked: { addListener: cb => { actionClickListener = cb; } },
        openPopup: () => { openPopupCalls += 1; }
    }
};

const { handleSummarization } = await import('../Shared (Extension)/Resources/background.js');

function dispatch(request) {
    return new Promise(resolve => {
        const keepOpen = messageListener(request, {}, resolve);
        assert.equal(keepOpen, true);
    });
}

describe('background.js message handlers', () => {
    beforeEach(() => {
        sessionStore = {};
        activeTabs = [{ id: 42, title: 'Test Page', url: 'https://example.com' }];
        tabsQueryError = null;
        sendMessageImpl = async () => ({ content: 'Extracted body text' });
        manifestImpl = () => ({ chrome_url_overrides: { newtab: 'newtab.html' } });
        openPopupCalls = 0;
    });

    it('getPageContent forwards request to active tab and returns content', async () => {
        const calls = [];
        sendMessageImpl = async (tabId, msg) => {
            calls.push({ tabId, msg });
            return { content: 'Hello from page', title: 'Test Page' };
        };

        const response = await dispatch({ action: 'getPageContent' });
        assert.deepEqual(response, { content: 'Hello from page', title: 'Test Page' });
        assert.deepEqual(calls, [{ tabId: 42, msg: { action: 'getPageContent' } }]);
    });

    it('getPageContent returns error when no active tab exists', async () => {
        activeTabs = [];
        const response = await dispatch({ action: 'getPageContent' });
        assert.deepEqual(response, { error: 'No active tab found' });
    });

    it('getPageContent returns error when tabs.sendMessage or tabs.query rejects', async () => {
        sendMessageImpl = async () => { throw new Error('Receiving end does not exist'); };
        assert.deepEqual(await dispatch({ action: 'getPageContent' }), {
            error: 'Receiving end does not exist'
        });

        tabsQueryError = new Error('Tab query denied');
        assert.deepEqual(await dispatch({ action: 'getPageContent' }), {
            error: 'Tab query denied'
        });
    });

    it('checkNewTabStatus reports enabled state and resolved URL from manifest', async () => {
        const response = await dispatch({ action: 'checkNewTabStatus' });
        assert.deepEqual(response, {
            enabled: 'newtab.html',
            url: 'safari-web-extension://test-id/newtab.html'
        });
    });

    it('checkNewTabStatus handles missing override and manifest exceptions', async t => {
        manifestImpl = () => ({});
        const missing = await dispatch({ action: 'checkNewTabStatus' });
        assert.equal(Boolean(missing.enabled), false);
        assert.equal(missing.url, null);

        t.mock.method(console, 'error', () => {});
        manifestImpl = () => { throw new Error('Manifest unavailable'); };
        assert.deepEqual(await dispatch({ action: 'checkNewTabStatus' }), { enabled: false });
    });

    it('summarize handles missing API key, HTTP failure, and malformed payload', async t => {
        const data = { title: 'Doc', url: 'https://example.com', content: 'Body' };

        assert.deepEqual(await dispatch({ action: 'summarize', data }), {
            error: 'API key not configured'
        });

        sessionStore.perplexityAPIKey = 'synthetic-key';

        const fetchFail = t.mock.method(globalThis, 'fetch', async () => new Response('Bad', { status: 502 }));
        assert.deepEqual(await dispatch({ action: 'summarize', data }), {
            error: 'API request failed: 502'
        });
        fetchFail.mock.restore();

        const fetchBad = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [] }));
        assert.deepEqual(await dispatch({ action: 'summarize', data }), {
            error: 'Invalid API response format'
        });
        fetchBad.mock.restore();
    });

    it('action.onClicked opens the toolbar popup', () => {
        assert.equal(typeof actionClickListener, 'function');
        actionClickListener({ id: 42 });
        assert.equal(openPopupCalls, 1);
    });

    it('ignores malformed and unknown runtime messages by returning false', () => {
        const responses = [];
        const sendResponse = res => responses.push(res);

        assert.equal(messageListener(null, {}, sendResponse), false);
        assert.equal(messageListener(undefined, {}, sendResponse), false);
        assert.equal(messageListener('summarize', {}, sendResponse), false);
        assert.equal(messageListener(['summarize'], {}, sendResponse), false);
        assert.equal(messageListener({ action: 123 }, {}, sendResponse), false);
        assert.equal(messageListener({ action: 'unknownAction' }, {}, sendResponse), false);
        assert.equal(responses.length, 0);
    });

    it('saveAPIKey validates string type and trims whitespace', async () => {
        assert.deepEqual(await dispatch({ action: 'saveAPIKey', apiKey: 12345 }), {
            error: 'Valid API key is required'
        });
        assert.deepEqual(await dispatch({ action: 'saveAPIKey', apiKey: '   ' }), {
            error: 'Valid API key is required'
        });
        assert.deepEqual(await dispatch({ action: 'saveAPIKey', apiKey: '  sk-test-key  ' }), {
            success: true
        });
        assert.equal(sessionStore.perplexityAPIKey, 'sk-test-key');
    });

    it('handleSummarization validates input, surfaces 401/429, and aborts on timeout', async t => {
        assert.deepEqual(await handleSummarization(null), {
            error: 'Page content is required for summarization'
        });
        assert.deepEqual(await handleSummarization({ title: 'Doc', content: '   ' }), {
            error: 'Page content is required for summarization'
        });

        sessionStore.perplexityAPIKey = 'synthetic-key';

        const fetch401 = t.mock.method(globalThis, 'fetch', async () => new Response('Unauthorized', { status: 401 }));
        assert.deepEqual(await handleSummarization({ content: 'Body' }), {
            error: 'Invalid API key (401)'
        });
        fetch401.mock.restore();

        const fetch429 = t.mock.method(globalThis, 'fetch', async () => new Response('Too Many Requests', { status: 429 }));
        assert.deepEqual(await handleSummarization({ title: 'Doc', content: 'Body' }), {
            error: 'Rate limit exceeded (429). Please try again later.'
        });
        fetch429.mock.restore();

        const fetchHang = t.mock.method(globalThis, 'fetch', (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
                const err = new Error('The operation was aborted');
                err.name = 'AbortError';
                reject(err);
            });
        }));
        assert.deepEqual(await handleSummarization({ title: 'Doc', content: 'Body' }, { timeoutMs: 10 }), {
            error: 'Summarization request timed out'
        });
        fetchHang.mock.restore();
    });

    it('handleSummarization keeps the timeout armed while the response body is read', async t => {
        sessionStore.perplexityAPIKey = 'synthetic-key';
        t.mock.method(globalThis, 'fetch', async (_url, init) => ({
            ok: true,
            status: 200,
            json: () => new Promise((_resolve, reject) => {
                init.signal.addEventListener('abort', () => {
                    const err = new Error('The operation was aborted');
                    err.name = 'AbortError';
                    reject(err);
                });
            })
        }));
        const result = await Promise.race([
            handleSummarization({ title: 'Doc', content: 'Body' }, { timeoutMs: 20 }),
            new Promise(resolve => setTimeout(() => resolve({ error: 'body read never timed out' }), 500))
        ]);
        assert.deepEqual(result, { error: 'Summarization request timed out' });
    });

    it('handleSummarization reports malformed provider payloads instead of leaking TypeErrors or blank summaries', async t => {
        sessionStore.perplexityAPIKey = 'synthetic-key';
        for (const payload of [
            null,
            {},
            { choices: [] },
            { choices: [{}] },
            { choices: [{ message: {} }] },
            { choices: [{ message: { content: '   ' } }] },
            { choices: [{ message: { content: 42 } }] }
        ]) {
            t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => payload }));
            assert.deepEqual(
                await handleSummarization({ title: 'Doc', content: 'Body' }),
                { error: 'Invalid API response format' },
                `payload ${JSON.stringify(payload)}`
            );
            globalThis.fetch.mock.restore();
        }
    });

    it('search and askAI report non-Error failures with a message', async t => {
        sessionStore.perplexityAPIKey = 'synthetic-key';
        t.mock.method(globalThis, 'fetch', async () => { throw 'socket closed'; });
        for (const action of ['search', 'askAI']) {
            assert.deepEqual(await dispatch({ action, query: 'hello there' }), { error: 'socket closed' });
        }
        globalThis.fetch.mock.restore();
        t.mock.method(globalThis, 'fetch', async () => { throw undefined; });
        assert.deepEqual(await dispatch({ action: 'search', query: 'hello there' }), { error: 'Search failed' });
    });

    it('rejects empty or non-string search queries without calling the provider', async t => {
        sessionStore.perplexityAPIKey = 'synthetic-key';
        const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ output: [] }));
        for (const query of [undefined, null, '', '   ', 42, { toString: () => 'x' }]) {
            for (const action of ['search', 'askAI']) {
                assert.deepEqual(await dispatch({ action, query }), { error: 'Search query is required' });
            }
        }
        assert.deepEqual(await dispatch({ action: 'askAI', query: '', page: { title: 'Doc' } }), { error: 'Search query is required' });
        assert.equal(fetch.mock.callCount(), 0);

        await dispatch({ action: 'askAI', query: '', page: { title: 'Doc', url: 'https://example.com/', text: 'Body' } });
        assert.equal(fetch.mock.callCount(), 1, 'a page without a question is a summary request');
    });
});
