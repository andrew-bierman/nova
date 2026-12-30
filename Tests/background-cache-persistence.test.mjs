import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { StoredLRUCache } from '../Shared (Extension)/Resources/nova-shared.js';

const CACHE_KEY = 'aiResponseCache';
const API_KEY = 'sk-openai-synthetic-000001';
const PAGE = { title: 'Doc', url: 'https://example.com/', content: 'Private page text.' };

let sessionStore;
let storageChangeListener;
let loads = 0;

const session = {
    get: async keys => structuredClone(Object.fromEntries(
        keys.filter(key => key in sessionStore).map(key => [key, sessionStore[key]])
    )),
    set: async values => { Object.assign(sessionStore, structuredClone(values)); },
    remove: async keys => { for (const key of keys) delete sessionStore[key]; }
};

globalThis.browser = {
    runtime: { onMessage: { addListener() {} } },
    storage: {
        session,
        onChanged: { addListener: listener => { storageChangeListener = listener; } }
    },
    action: { onClicked: { addListener() {} } }
};

/** Evaluates background.js afresh, as Safari does when it wakes an unloaded background page. */
function wakeBackground() {
    loads += 1;
    return import(`../Shared (Extension)/Resources/background.js?load=${loads}`);
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function countingFetch(t) {
    const counter = { calls: 0 };
    t.mock.method(globalThis, 'fetch', async () => {
        counter.calls += 1;
        return Response.json({ choices: [{ message: { content: `Answer ${counter.calls}` } }] });
    });
    return counter;
}

describe('AI answers across background page unloads', () => {
    beforeEach(() => {
        sessionStore = { aiProvider: 'openai', providerConfigs: { openai: { apiKey: API_KEY } } };
    });

    it('answers repeated requests from storage after a restart', async t => {
        const fetches = countingFetch(t);
        const first = await wakeBackground();
        const search = await first.handleSearch('tide times');
        const summary = await first.handleSummarization(PAGE);
        await settle();

        const second = await wakeBackground();
        assert.deepEqual(await second.handleSearch('tide times'), search);
        assert.deepEqual(await second.handleSummarization(PAGE), summary);
        assert.equal(fetches.calls, 2);

        await second.handleSearch('a different question');
        assert.equal(fetches.calls, 3);
    });

    it('stores neither the API key nor the prompt in the cache', async t => {
        countingFetch(t);
        const background = await wakeBackground();
        await background.handleSummarization(PAGE);
        await settle();

        const stored = JSON.stringify(sessionStore[CACHE_KEY]);
        assert.match(stored, /Answer 1/);
        assert.equal(stored.includes(API_KEY), false);
        assert.equal(stored.includes(PAGE.content), false);
    });

    it('forgets stored answers when a settings change wakes the page', async t => {
        const fetches = countingFetch(t);
        await (await wakeBackground()).handleSearch('tide times');
        await settle();
        assert.ok(sessionStore[CACHE_KEY]);

        const woken = await wakeBackground();
        storageChangeListener({ providerConfigs: {} }, 'session');
        await settle();
        assert.equal(CACHE_KEY in sessionStore, false);

        await woken.handleSearch('tide times');
        assert.equal(fetches.calls, 2);
    });

    it('still answers when session storage rejects the cache', async t => {
        const fetches = countingFetch(t);
        t.mock.method(session, 'set', async () => { throw new Error('QuotaExceededError'); });
        const background = await wakeBackground();
        assert.equal((await background.handleSearch('tide times')).answer, 'Answer 1');
        await settle();
        assert.equal((await background.handleSearch('tide times')).answer, 'Answer 1');
        assert.equal(fetches.calls, 1);
    });
});

describe('StoredLRUCache', () => {
    let nowMs;
    const create = options => new StoredLRUCache({
        storageKey: CACHE_KEY,
        storageArea: () => session,
        ttlMs: 1000,
        now: () => nowMs,
        ...options
    });

    beforeEach(() => {
        nowMs = 10_000;
        sessionStore = {};
    });

    it('keeps the original expiry across a reload and drops expired entries from storage', async () => {
        const cache = create();
        cache.set('a', { answer: 'A' });
        await cache.saves;

        nowMs += 999;
        const early = create();
        await early.ready();
        assert.deepEqual(early.get('a'), { answer: 'A' });

        nowMs += 1;
        const late = create();
        await late.ready();
        assert.equal(late.get('a'), undefined);
        await late.saves;
        assert.equal(CACHE_KEY in sessionStore, false);
    });

    it('ignores malformed entries and expiries beyond the TTL', async () => {
        sessionStore[CACHE_KEY] = [
            null, 'x', ['no-value'], [7, { answer: 'n' }, nowMs + 10], ['text', 'v', nowMs + 10],
            ['far', { answer: 'far' }, nowMs + 1001], ['ok', { answer: 'ok' }, nowMs + 10]
        ];
        const cache = create();
        await cache.ready();
        assert.deepEqual([...cache.entries.keys()], ['ok']);
    });

    it('does not bring entries back when cleared while loading', async () => {
        sessionStore[CACHE_KEY] = [['a', { answer: 'A' }, nowMs + 10]];
        const cache = create();
        const loading = cache.ready();
        cache.clear();
        await Promise.all([loading, cache.saves]);
        assert.equal(cache.size, 0);
        assert.equal(CACHE_KEY in sessionStore, false);
    });

    it('writes a burst once and keeps the newest entries that fit', async t => {
        const set = t.mock.method(session, 'set');
        const cache = create({ maxStoredChars: 60 });
        cache.set('old', { answer: 'x'.repeat(20) });
        cache.set('new', { answer: 'y'.repeat(20) });
        cache.set('huge', { answer: 'z'.repeat(500) });
        await cache.saves;

        assert.equal(set.mock.callCount(), 1);
        assert.deepEqual(sessionStore[CACHE_KEY].map(([key]) => key), ['new']);
        assert.equal(cache.size, 3);
    });
});
