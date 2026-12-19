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

await import('../Shared (Extension)/Resources/background.js');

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
});
