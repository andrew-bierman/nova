import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
    AI_PROVIDERS,
    PROVIDER_MODEL_PRESETS,
    buildPrompt,
    buildProviderCacheKey,
    computeBackoffDelay,
    createInFlightDeduper,
    createLRUCache,
    executeProviderRequest,
    fetchWithRetry,
    fingerprintSecret,
    getProviderModelPresets,
    parseRetryAfter,
    redactSecrets
} from '../Shared (Extension)/Resources/nova-shared.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contentPath = resolve(__dirname, '../Shared (Extension)/Resources/content.js');
const contentSource = readFileSync(contentPath, 'utf8');

let messageListener;
let storageChangeListener;
let sessionStore = {};

globalThis.browser = {
    runtime: {
        onMessage: { addListener: cb => { messageListener = cb; } },
        getManifest: () => ({ chrome_url_overrides: { newtab: 'newtab.html' } }),
        getURL: path => `safari-web-extension://test-id/${path}`
    },
    storage: {
        onChanged: { addListener: cb => { storageChangeListener = cb; } },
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
    action: { onClicked: { addListener() {} } }
};

const {
    clearBackgroundAICache,
    getBackgroundCacheStats,
    handleSearch,
    handleSummarization,
    handleTestProviderConnection
} = await import('../Shared (Extension)/Resources/background.js');

function dispatch(request) {
    return new Promise(resolvePromise => {
        const keepOpen = messageListener(request, {}, resolvePromise);
        assert.equal(keepOpen, true);
    });
}

describe('LRUCache / createLRUCache', () => {
    it('enforces maxEntries bound, refreshes recency on get, and clones stored values', () => {
        let nowMs = 1000;
        const cache = createLRUCache({ maxEntries: 2, ttlMs: 10_000, now: () => nowMs });

        const first = { answer: 'one', sources: ['https://a.example'] };
        cache.set('k1', first);
        first.sources.push('https://mutated.example');
        assert.deepEqual(cache.get('k1'), { answer: 'one', sources: ['https://a.example'] });

        const fromCache = cache.get('k1');
        fromCache.answer = 'tampered';
        assert.equal(cache.get('k1').answer, 'one');

        cache.set('k2', { answer: 'two', sources: [] });
        // Access k1 so k2 becomes the LRU entry
        assert.equal(cache.get('k1').answer, 'one');
        cache.set('k3', { answer: 'three', sources: [] });

        assert.equal(cache.has('k2'), false);
        assert.equal(cache.has('k1'), true);
        assert.equal(cache.has('k3'), true);
        assert.equal(cache.stats().evictions, 1);
    });

    it('preserves __proto__ as data, sparse holes, and extra array properties when cloning', () => {
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 10_000, now: () => 1000 });

        const withProto = JSON.parse('{"__proto__":{"polluted":"yes"},"answer":"x"}');
        cache.set('proto', withProto);
        const protoClone = cache.get('proto');
        assert.equal(Object.getPrototypeOf(protoClone), Object.prototype);
        assert.equal(Object.prototype.hasOwnProperty.call(protoClone, '__proto__'), true);
        assert.deepEqual(protoClone.__proto__, { polluted: 'yes' });
        assert.equal({}.polluted, undefined);

        const sparse = [1, , 3];
        sparse.extra = 'kept';
        cache.set('sparse', sparse);
        const sparseClone = cache.get('sparse');
        assert.equal(sparseClone.length, 3);
        assert.equal(1 in sparseClone, false);
        assert.equal(sparseClone[0], 1);
        assert.equal(sparseClone[2], 3);
        assert.equal(sparseClone.extra, 'kept');
    });

    it('preserves an own __proto__ data property on arrays without changing the prototype', () => {
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 10_000, now: () => 1000 });
        const arr = [1, 2, 3];
        Object.defineProperty(arr, '__proto__', {
            value: { polluted: 'yes' }, enumerable: true, writable: true, configurable: true
        });
        cache.set('arr', arr);
        const clone = cache.get('arr');
        assert.equal(Object.getPrototypeOf(clone), Array.prototype);
        assert.equal(Object.prototype.hasOwnProperty.call(clone, '__proto__'), true);
        assert.deepEqual(clone.__proto__, { polluted: 'yes' });
        assert.deepEqual([...clone], [1, 2, 3]);
        assert.equal({}.polluted, undefined);
        // The stored entry itself (seen by invalidateWhere) must keep Array.prototype.
        const seen = [];
        cache.invalidateWhere((_key, value) => { seen.push(value); return true; });
        assert.equal(Object.getPrototypeOf(seen[0]), Array.prototype);
        assert.equal(Object.prototype.hasOwnProperty.call(seen[0], '__proto__'), true);
    });

    it('keeps undefined-valued properties on the fast path without falling back to structuredClone', () => {
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 10_000, now: () => 1000 });
        const original = globalThis.structuredClone;
        let calls = 0;
        globalThis.structuredClone = (...args) => { calls += 1; return original(...args); };
        try {
            cache.set('undef', { a: 1, b: undefined, c: { d: undefined, e: 2 } });
            const clone = cache.get('undef');
            assert.equal(calls, 0);
            assert.equal(Object.prototype.hasOwnProperty.call(clone, 'b'), true);
            assert.equal(clone.b, undefined);
            assert.equal(clone.c.d, undefined);
            assert.equal(clone.c.e, 2);
            assert.equal(clone.a, 1);
        } finally {
            globalThis.structuredClone = original;
        }
    });

    it('preserves shared references and cycles like structuredClone', () => {
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 10_000, now: () => 1000 });
        const shared = { inner: 1 };
        cache.set('shared', { x: shared, y: shared });
        const clone = cache.get('shared');
        assert.equal(clone.x, clone.y);
        assert.notEqual(clone.x, shared);
        assert.equal(clone.x.inner, 1);

        const cyclic = { name: 'root' };
        cyclic.self = cyclic;
        cache.set('cyclic', cyclic);
        const cyclicClone = cache.get('cyclic');
        assert.equal(cyclicClone.self, cyclicClone);
        assert.notEqual(cyclicClone, cyclic);
    });

    it('falls back to a shallow copy for values containing functions, as structuredClone throws', () => {
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 10_000, now: () => 1000 });
        const inner = { deep: true };
        const fn = () => 42;
        cache.set('fn', { inner, fn });
        const clone = cache.get('fn');
        assert.equal(clone.fn, fn);
        // Origin fallback was `{ ...value }`: nested objects are shared, not deep-copied.
        assert.equal(clone.inner, inner);
    });

    it('expires entries after TTL and supports invalidateWhere/clear', () => {
        let nowMs = 5000;
        const cache = createLRUCache({ maxEntries: 5, ttlMs: 1000, now: () => nowMs });

        cache.set('search:a', { answer: 'A' });
        cache.set('summary:b', { answer: 'B' }, 3000);
        assert.equal(cache.size, 2);

        nowMs = 6000;
        assert.equal(cache.get('search:a'), undefined);
        assert.equal(cache.get('summary:b').answer, 'B');
        assert.equal(cache.size, 1);

        cache.set('search:c', { answer: 'C' }, 5000);
        assert.equal(cache.invalidateWhere(key => key.startsWith('summary:')), 1);
        assert.equal(cache.has('summary:b'), false);
        assert.equal(cache.has('search:c'), true);

        cache.clear();
        assert.equal(cache.size, 0);
    });

    it('treats maxEntries <= 0 or ttl <= 0 as disabled without storing entries', () => {
        const disabled = createLRUCache({ maxEntries: 0, ttlMs: 5000 });
        disabled.set('k', { answer: 'no' });
        assert.equal(disabled.get('k'), undefined);
        assert.equal(disabled.size, 0);
    });
});

describe('InFlightDeduper / createInFlightDeduper', () => {
    it('coalesces concurrent identical calls and clones results per caller', async () => {
        const deduper = createInFlightDeduper();
        let runs = 0;
        let release;
        const gate = new Promise(resolveGate => { release = resolveGate; });

        const p1 = deduper.run('same-key', async () => {
            runs += 1;
            await gate;
            return { answer: 'shared', sources: ['https://one.example'] };
        });
        const p2 = deduper.run('same-key', async () => {
            runs += 1;
            return { answer: 'should not run', sources: [] };
        });

        assert.equal(deduper.size, 1);
        assert.equal(deduper.has('same-key'), true);
        release();

        const [r1, r2] = await Promise.all([p1, p2]);
        assert.equal(runs, 1);
        assert.equal(deduper.size, 0);
        assert.equal(deduper.stats().joined, 1);
        r1.sources.push('https://mutated.example');
        assert.deepEqual(r2.sources, ['https://one.example']);
    });

    it('propagates errors to all joined callers and clears pending key for subsequent calls', async () => {
        const deduper = createInFlightDeduper();
        let runs = 0;

        await assert.rejects(
            Promise.all([
                deduper.run('fail-key', async () => {
                    runs += 1;
                    throw new Error('upstream boom');
                }),
                deduper.run('fail-key', async () => {
                    runs += 1;
                    return { ok: true };
                })
            ]),
            /upstream boom/
        );
        assert.equal(runs, 1);
        assert.equal(deduper.size, 0);

        const next = await deduper.run('fail-key', async () => {
            runs += 1;
            return { recovered: true };
        });
        assert.equal(runs, 2);
        assert.deepEqual(next, { recovered: true });
    });
});

describe('retry backoff, Retry-After, and secret redaction', () => {
    it('parses Retry-After delay-seconds and HTTP-date values safely', () => {
        const nowMs = Date.UTC(2026, 11, 29, 12, 0, 0);
        assert.equal(parseRetryAfter('2', nowMs), 2000);
        assert.equal(parseRetryAfter('0.25', nowMs), 250);
        assert.equal(parseRetryAfter('0', nowMs), 0);
        assert.equal(parseRetryAfter('Tue, 29 Dec 2026 12:00:05 GMT', nowMs), 5000);
        assert.equal(parseRetryAfter('Tue, 29 Dec 2026 11:59:55 GMT', nowMs), 0);
        assert.equal(parseRetryAfter('-5', nowMs), null);
        assert.equal(parseRetryAfter('not-a-date', nowMs), null);
        assert.equal(parseRetryAfter('', nowMs), null);
        assert.equal(parseRetryAfter(null, nowMs), null);
    });

    it('computes bounded exponential backoff and bounded jitter', () => {
        assert.equal(computeBackoffDelay(0, { baseDelayMs: 200, maxDelayMs: 1000, jitter: false }), 200);
        assert.equal(computeBackoffDelay(1, { baseDelayMs: 200, maxDelayMs: 1000, jitter: false }), 400);
        assert.equal(computeBackoffDelay(2, { baseDelayMs: 200, maxDelayMs: 1000, jitter: false }), 800);
        assert.equal(computeBackoffDelay(3, { baseDelayMs: 200, maxDelayMs: 1000, jitter: false }), 1000);
        assert.equal(computeBackoffDelay(0, { baseDelayMs: 200, maxDelayMs: 1000, retryAfterMs: 750 }), 750);
        assert.equal(computeBackoffDelay(0, { baseDelayMs: 200, maxDelayMs: 1000, retryAfterMs: 60_000 }), 1000);

        const minJitter = computeBackoffDelay(1, { baseDelayMs: 200, maxDelayMs: 1000, jitter: true, random: () => 0 });
        const maxJitter = computeBackoffDelay(1, { baseDelayMs: 200, maxDelayMs: 1000, jitter: true, random: () => 1 });
        assert.equal(minJitter, 200);
        assert.equal(maxJitter, 400);
    });

    it('retries transient 429/502/503/504 responses and honors Retry-After', async () => {
        for (const status of [429, 502, 503, 504]) {
            const sleeps = [];
            let calls = 0;
            const result = await executeProviderRequest(
                { provider: 'openai', apiKey: 'sk-retry-test-key' },
                {
                    operation: 'search',
                    userPrompt: 'test retry',
                    fetchImpl: async () => {
                        calls += 1;
                        if (calls < 3) {
                            return new Response('busy', {
                                status,
                                headers: status === 429 ? { 'Retry-After': '1.5' } : {}
                            });
                        }
                        return Response.json({ choices: [{ message: { content: `ok after ${status}` } }] });
                    },
                    sleep: async ms => { sleeps.push(ms); },
                    retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 5000, jitter: false }
                }
            );
            assert.equal(result.answer, `ok after ${status}`);
            assert.equal(calls, 3);
            if (status === 429) {
                assert.deepEqual(sleeps, [1500, 1500]);
            } else {
                assert.deepEqual(sleeps, [100, 200]);
            }
        }
    });

    it('never retries 400/401/403 or aborts', async () => {
        for (const status of [400, 401, 403]) {
            let calls = 0;
            let sleepCalls = 0;
            await assert.rejects(
                executeProviderRequest(
                    { provider: 'openai', apiKey: 'sk-no-retry' },
                    {
                        operation: 'search',
                        userPrompt: 'test',
                        fetchImpl: async () => {
                            calls += 1;
                            return new Response('bad', { status });
                        },
                        sleep: async () => { sleepCalls += 1; },
                        retry: { maxRetries: 3, baseDelayMs: 50, jitter: false }
                    }
                ),
                new RegExp(String(status))
            );
            assert.equal(calls, 1);
            assert.equal(sleepCalls, 0);
        }

        let abortCalls = 0;
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(
            fetchWithRetry('https://example.com', { signal: controller.signal }, {
                fetchImpl: async () => {
                    abortCalls += 1;
                    return Response.json({});
                }
            }),
            err => err.name === 'AbortError'
        );
        assert.equal(abortCalls, 0);
    });

    it('stops retrying cleanly if timeout budget expires during backoff', async () => {
        let nowMs = 1000;
        let calls = 0;
        await assert.rejects(
            executeProviderRequest(
                { provider: 'perplexity', apiKey: 'pplx-budget-test' },
                {
                    operation: 'search',
                    userPrompt: 'budget test',
                    timeoutMs: 300,
                    now: () => nowMs,
                    fetchImpl: async () => {
                        calls += 1;
                        nowMs += 200;
                        return new Response('busy', { status: 503 });
                    },
                    sleep: async ms => {
                        nowMs += ms;
                    },
                    retry: { maxRetries: 3, baseDelayMs: 250, jitter: false }
                }
            ),
            /timed out/
        );
        assert.equal(calls, 2);
    });

    it('does not retry before a Retry-After it cannot wait out', async () => {
        let calls = 0;
        await assert.rejects(
            executeProviderRequest(
                { provider: 'openai', apiKey: 'sk-long-retry-after' },
                {
                    operation: 'search',
                    userPrompt: 'test',
                    fetchImpl: async () => {
                        calls += 1;
                        return new Response('busy', { status: 429, headers: { 'Retry-After': '60' } });
                    },
                    sleep: async () => assert.fail('must not sleep'),
                    retry: { maxRetries: 2 }
                }
            ),
            /Rate limit/
        );
        assert.equal(calls, 1);
    });

    it('redacts raw secrets, URL-encoded secrets, and auth headers without corrupting normal text', () => {
        const secret = 'sk-ant-super+secret/value=123';
        const msg = `Failed for ${secret} encoded=${encodeURIComponent(secret)} header=Bearer mytoken123 x-api-key: anotherkey999 normal=disk-1234567890123`;
        const redacted = redactSecrets(msg, [secret]);
        assert.equal(redacted.includes(secret), false);
        assert.equal(redacted.includes(encodeURIComponent(secret)), false);
        assert.equal(redacted.includes('mytoken123'), false);
        assert.equal(redacted.includes('anotherkey999'), false);
        assert.ok(redacted.includes('disk-1234567890123'));

        const key = buildProviderCacheKey({
            namespace: 'search',
            operation: 'search',
            provider: 'anthropic',
            baseURL: 'https://api.anthropic.com/v1',
            model: 'claude-3-5-haiku-latest',
            apiKey: secret,
            body: '{"q":"secret page text"}'
        });
        assert.equal(key.includes(secret), false);
        assert.equal(key.includes('secret page text'), false);
        assert.notEqual(fingerprintSecret(secret), secret);
    });
});

describe('PROVIDER_MODEL_PRESETS metadata', () => {
    it('defines frozen model presets for every supported provider including defaultModel', () => {
        for (const [providerId, meta] of Object.entries(AI_PROVIDERS)) {
            const presets = getProviderModelPresets(providerId);
            assert.ok(Array.isArray(presets) && presets.length >= 3, `${providerId} presets`);
            assert.equal(Object.isFrozen(PROVIDER_MODEL_PRESETS[providerId]), true);
            for (const preset of presets) {
                assert.equal(typeof preset.id, 'string');
                assert.ok(preset.id.length > 0);
                assert.equal(typeof preset.label, 'string');
                assert.equal(typeof preset.description, 'string');
            }
            if (meta.defaultModel) {
                assert.equal(presets[0].id, meta.defaultModel);
                assert.equal(presets[0].recommended, true);
            }
        }
        assert.deepEqual(getProviderModelPresets('unknown'), []);
        assert.deepEqual(getProviderModelPresets('  OPENAI  '), PROVIDER_MODEL_PRESETS.openai);
    });
});

describe('background.js cache, dedup, invalidation, secret redaction, and testProviderConnection', () => {
    beforeEach(() => {
        sessionStore = {};
        clearBackgroundAICache();
    });

    it('caches search & summarize responses and invalidates on provider/key/storage changes', async t => {
        sessionStore = {
            aiProvider: 'openai',
            providerConfigs: {
                openai: { apiKey: 'sk-openai-cache-1', model: 'gpt-4o-mini', baseURL: '' }
            }
        };

        let calls = 0;
        t.mock.method(globalThis, 'fetch', async () => {
            calls += 1;
            return Response.json({
                choices: [{ message: { content: `Response #${calls}` } }]
            });
        });

        const first = await dispatch({ action: 'askAI', query: 'What is caching?' });
        const second = await dispatch({ action: 'askAI', query: 'What is caching?' });
        assert.equal(first.answer, 'Response #1');
        assert.equal(second.answer, 'Response #1');
        assert.equal(calls, 1);

        // bypassCache forces a fresh call
        const bypassed = await dispatch({ action: 'askAI', query: 'What is caching?', bypassCache: true });
        assert.equal(bypassed.answer, 'Response #2');
        assert.equal(calls, 2);

        // Summarize caching
        const sum1 = await handleSummarization({ title: 'Doc', url: 'https://example.com', content: 'Long body text.' });
        const sum2 = await handleSummarization({ title: 'Doc', url: 'https://example.com', content: 'Long body text.' });
        assert.equal(sum1.summary, 'Response #3');
        assert.equal(sum2.summary, 'Response #3');
        assert.equal(calls, 3);

        // Changing API key via saveProviderConfig clears cache
        await dispatch({ action: 'saveProviderConfig', provider: 'openai', apiKey: 'sk-openai-cache-2', model: 'gpt-4o-mini' });
        const third = await dispatch({ action: 'askAI', query: 'What is caching?' });
        assert.equal(third.answer, 'Response #4');
        assert.equal(calls, 4);

        // External storage.onChanged invalidates cache too
        storageChangeListener({ aiProvider: { oldValue: 'openai', newValue: 'openai' } }, 'session');
        const fourth = await dispatch({ action: 'askAI', query: 'What is caching?' });
        assert.equal(fourth.answer, 'Response #5');
        assert.equal(calls, 5);
    });

    it('deduplicates concurrent identical requests and prevents stale in-flight cache pollution on key change', async t => {
        sessionStore = { perplexityAPIKey: 'pplx-concurrent-1' };
        let calls = 0;
        let release;
        const gate = new Promise(resolveGate => { release = resolveGate; });

        t.mock.method(globalThis, 'fetch', async () => {
            calls += 1;
            await gate;
            return Response.json({
                choices: [{ message: { content: `Summary #${calls}` } }]
            });
        });

        const req1 = handleSummarization({ title: 'Page', url: 'https://example.com', content: 'Body' });
        const req2 = handleSummarization({ title: 'Page', url: 'https://example.com', content: 'Body' });

        // Change key while req1/req2 are in flight
        await dispatch({ action: 'saveAPIKey', apiKey: 'pplx-concurrent-2' });
        release();

        const [res1, res2] = await Promise.all([req1, req2]);
        assert.equal(calls, 1);
        assert.equal(res1.summary, 'Summary #1');
        assert.equal(res2.summary, 'Summary #1');

        // Because config changed mid-flight, stale Summary #1 was not stored for new config
        assert.equal(getBackgroundCacheStats().cache.size, 0);
        const fresh = await handleSummarization({ title: 'Page', url: 'https://example.com', content: 'Body' });
        assert.equal(fresh.summary, 'Summary #2');
        assert.equal(calls, 2);
    });

    it('redacts secrets if upstream error messages echo API keys', async t => {
        const secret = 'sk-ant-leak-999999999999';
        sessionStore = {
            aiProvider: 'anthropic',
            providerConfigs: {
                anthropic: { apiKey: secret }
            }
        };

        t.mock.method(globalThis, 'fetch', async () => {
            throw new Error(`Unauthorized token ${secret} in Authorization: Bearer ${secret}`);
        });

        const searchErr = await handleSearch('hello', null, { retry: { maxRetries: 0 } });
        assert.equal(searchErr.error.includes(secret), false);
        assert.match(searchErr.error, /\[REDACTED\]/);

        const sumErr = await handleSummarization({ title: 'T', content: 'Body' }, { retry: { maxRetries: 0 } });
        assert.equal(sumErr.error.includes(secret), false);
        assert.match(sumErr.error, /\[REDACTED\]/);
    });

    it('getProviderConfig exposes PROVIDER_MODEL_PRESETS and testProviderConnection checks unsaved & saved configs', async t => {
        const config = await dispatch({ action: 'getProviderConfig' });
        assert.deepEqual(config.presets, PROVIDER_MODEL_PRESETS);

        // Missing API key fails without calling fetch
        let calls = 0;
        t.mock.method(globalThis, 'fetch', async (_url, init) => {
            calls += 1;
            const body = JSON.parse(init.body);
            if (init.headers['x-api-key'] === 'sk-ant-bad-key-123456') {
                return new Response('Unauthorized', { status: 401 });
            }
            return Response.json({
                content: [{ type: 'text', text: `OK (${body.model})` }],
                choices: [{ message: { content: 'OK' } }]
            });
        });

        const missing = await dispatch({ action: 'testProviderConnection' });
        assert.equal(missing.ok, false);
        assert.equal(missing.success, false);
        assert.equal(missing.error, 'API key not configured');
        assert.equal(calls, 0);

        const blankExplicit = await dispatch({ action: 'testProviderConnection', provider: 'openai', apiKey: '   ' });
        assert.equal(blankExplicit.ok, false);
        assert.equal(blankExplicit.error, 'Valid API key is required');
        assert.equal(calls, 0);

        // Unsaved Anthropic config check succeeds without overwriting sessionStore
        const okRes = await dispatch({
            action: 'testProviderConnection',
            provider: 'anthropic',
            apiKey: 'sk-ant-valid-test-12345',
            model: 'claude-3-7-sonnet-latest'
        });
        assert.equal(okRes.ok, true);
        assert.equal(okRes.success, true);
        assert.equal(okRes.provider, 'anthropic');
        assert.equal(okRes.model, 'claude-3-7-sonnet-latest');
        assert.equal(typeof okRes.latencyMs, 'number');
        assert.equal(sessionStore.aiProvider, undefined);

        // Failing 401 check fails fast (1 call, no retries)
        const failRes = await dispatch({
            action: 'testProviderConnection',
            provider: 'anthropic',
            apiKey: 'sk-ant-bad-key-123456'
        });
        assert.equal(failRes.ok, false);
        assert.equal(failRes.error, 'Invalid API key (401)');
        assert.equal(calls, 2);

        // Active OpenAI config must not leak OpenAI key when testing unconfigured Perplexity
        sessionStore = {
            aiProvider: 'openai',
            providerConfigs: { openai: { apiKey: 'sk-openai-only-key' } }
        };
        const isolatedPerplexity = await dispatch({ action: 'testProviderConnection', provider: 'perplexity' });
        assert.equal(isolatedPerplexity.ok, false);
        assert.equal(isolatedPerplexity.error, 'API key not configured');

        // Saved Perplexity config check uses stored config when fields are omitted
        sessionStore = {};
        await dispatch({ action: 'saveAPIKey', apiKey: 'pplx-stored-123456' });
        const storedCheck = await dispatch({ action: 'testProviderConnection' });
        assert.equal(storedCheck.ok, true);
        assert.equal(storedCheck.provider, 'perplexity');
        assert.equal(storedCheck.model, 'sonar');

        const before = calls;
        const elsewhere = await dispatch({ action: 'testProviderConnection', baseURL: 'https://elsewhere.example/v1' });
        assert.equal(elsewhere.ok, false);
        assert.match(elsewhere.error, /API key/);
        assert.equal(calls, before);
    });
});

describe('content.js richer extraction and buildPrompt integration', () => {
    function makeElement(tag, attrs = {}, children = []) {
        const classes = (attrs.class || '').split(/\s+/).filter(Boolean);
        const nodes = children.map(c => (typeof c === 'string' ? { nodeType: 3, nodeValue: c, parentElement: null, nextSibling: null } : c));
        const el = {
            nodeType: 1,
            tagName: tag.toUpperCase(),
            nodes,
            parentElement: null,
            nextSibling: null,
            firstChild: nodes[0] || null,
            hidden: 'hidden' in attrs,
            style: { display: attrs.display || 'block', visibility: attrs.visibility || 'visible' },
            getAttribute: name => (name in attrs ? attrs[name] : null),
            matches(selector) {
                return selector.split(',').map(p => p.trim()).some(part => {
                    if (part.startsWith('.')) return classes.includes(part.slice(1));
                    const attrMatch = part.match(/^\[([a-z-]+)(?:="(.*)")?\]$/);
                    if (attrMatch) {
                        const val = attrs[attrMatch[1]];
                        return attrMatch[2] === undefined ? val !== undefined : val === attrMatch[2];
                    }
                    return part.toUpperCase() === this.tagName;
                });
            },
            contains(other) {
                for (let n = other; n; n = n.parentElement) {
                    if (n === el) return true;
                }
                return false;
            },
            querySelectorAll(selector) {
                const results = [];
                const visit = node => {
                    if (!node || node.nodeType !== 1) return;
                    if (node !== el && node.matches(selector)) results.push(node);
                    for (const child of node.nodes) visit(child);
                };
                visit(el);
                return results;
            }
        };
        nodes.forEach((child, i) => {
            child.parentElement = el;
            child.nextSibling = nodes[i + 1] || null;
        });
        return el;
    }

    it('skips chrome/hidden landmarks and extracts metadata and heading outline', () => {
        const head = makeElement('head', {}, [
            makeElement('meta', { name: 'description', content: 'Detailed guide to Nova caching.' }),
            makeElement('meta', { name: 'author', content: 'Ada Lovelace' }),
            makeElement('meta', { property: 'og:site_name', content: 'Nova Docs' }),
            makeElement('meta', { property: 'article:published_time', content: '2026-12-29' }),
            makeElement('link', { rel: 'canonical', href: 'https://docs.example.com/caching' })
        ]);
        const body = makeElement('body', {}, [
            makeElement('div', { role: 'navigation' }, ['Home Docs']),
            makeElement('div', { class: 'sidebar' }, ['Related Posts']),
            makeElement('dialog', {}, ['Subscribe now']),
            makeElement('div', { class: 'article-content' }, [
                makeElement('h1', {}, ['Introduction', makeElement('span', { class: 'sr-only' }, [' screenreader note'])]),
                makeElement('p', {}, ['First paragraph explains LRU caching.']),
                makeElement('h2', { hidden: '' }, ['Hidden section']),
                makeElement('h2', {}, ['Retry Backoff']),
                makeElement('p', {}, ['Exponential delays honor Retry-After.']),
                makeElement('div', { class: 'cookie-consent' }, ['Accept cookies'])
            ])
        ]);

        const findAll = (selector, node) => {
            if (!node || node.nodeType !== 1) return [];
            return [...(node.matches(selector) ? [node] : []), ...node.nodes.flatMap(c => findAll(selector, c))];
        };

        const context = vm.createContext({
            document: {
                title: 'Nova Caching Guide',
                documentElement: { getAttribute: name => (name === 'lang' ? 'en-US' : null) },
                head,
                body,
                querySelector: selector => findAll(selector, body)[0] || null,
                querySelectorAll: selector => findAll(selector, body)
            },
            window: {
                location: { href: 'https://docs.example.com/caching?utm=1' },
                getComputedStyle: el => el.style
            },
            browser: { runtime: { onMessage: { addListener() {} } } },
            console: { log() {}, error() {}, warn() {} }
        });

        vm.runInContext(contentSource, context, { filename: contentPath });
        const extracted = structuredClone(context.getPageContent());

        assert.equal(extracted.title, 'Nova Caching Guide');
        assert.match(extracted.content, /Introduction First paragraph explains LRU caching\. Retry Backoff Exponential delays honor Retry-After\./);
        for (const noise of ['Home Docs', 'Related Posts', 'Subscribe now', 'screenreader note', 'Hidden section', 'Accept cookies']) {
            assert.equal(extracted.content.includes(noise), false, `must skip ${noise}`);
        }
        assert.deepEqual(extracted.metadata, {
            lang: 'en-US',
            description: 'Detailed guide to Nova caching.',
            author: 'Ada Lovelace',
            siteName: 'Nova Docs',
            publishedAt: '2026-12-29',
            canonicalUrl: 'https://docs.example.com/caching'
        });
        assert.deepEqual(extracted.headings, [
            { level: 1, text: 'Introduction' },
            { level: 2, text: 'Retry Backoff' }
        ]);

        const prompt = buildPrompt({
            page: {
                title: extracted.title,
                url: extracted.url,
                text: extracted.content,
                metadata: extracted.metadata,
                headings: extracted.headings
            }
        });
        assert.match(prompt, /Author: Ada Lovelace/);
        assert.match(prompt, /Headings: # Introduction \| ## Retry Backoff/);
    });
});
