import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import { buildPrompt, HOST_ENDINGS, isSafeHttpUrl, NovaSearch, NovaStorage, requestAISearch } from '../Shared (Extension)/Resources/nova-shared.js';

const addresses = JSON.parse(readFileSync(new URL('./fixtures/address-cases.json', import.meta.url), 'utf8'));

describe('buildPrompt', () => {
    const page = { title: 'Doc', url: 'https://user:pw@site.test:8443/doc?token=abc#x', text: 'Body text' };

    it('sends only the scheme, host and path of a page address', () => {
        for (const question of ['', 'What is this?']) {
            const prompt = buildPrompt({ question, page });
            assert.match(prompt, /^URL: https:\/\/site\.test:8443\/doc$/m);
            assert.doesNotMatch(prompt, /user|pw|token|abc|#x/);
            assert.match(prompt, /^Title: Doc$/m);
            assert.match(prompt, /Body text/);
        }
    });

    it('leaves out an address that is not on the web', () => {
        for (const url of ['file:///Users/me/secret.html', 'about:blank', 'not a url', '', undefined]) {
            assert.doesNotMatch(buildPrompt({ page: { ...page, url } }), /URL:|secret/);
        }
    });

    it('sends the question alone when the page is left out', () => {
        assert.equal(buildPrompt({ question: 'Where is Paris?' }), 'Where is Paris?');
        assert.equal(buildPrompt({ question: 'Where is Paris?', page: null }), 'Where is Paris?');
    });

    it('limits how much page text is sent', () => {
        const long = { ...page, text: '~'.repeat(9000) };
        assert.equal(buildPrompt({ page: long }).match(/~/g).length, 3000);
        assert.equal(buildPrompt({ question: 'Why?', page: long }).match(/~/g).length, 2000);
    });
});

describe('NovaSearch', () => {
    const search = new NovaSearch();

    it('routes known commonSites shortcuts to direct navigation (case- and whitespace-insensitive)', async () => {
        for (const [shortcut, expectedUrl] of [
            ['gh', 'https://github.com'],
            ['  GitHub  ', 'https://github.com'],
            ['yt', 'https://www.youtube.com'],
            ['ddg', 'https://duckduckgo.com'],
            ['so', 'https://stackoverflow.com'],
            ['perplexity', 'https://www.perplexity.ai'],
            ['CLAUDE', 'https://claude.ai']
        ]) {
            assert.equal(search.determineSearchType(shortcut, 'smart'), 'direct');
            assert.deepEqual(await search.performSearch(shortcut, 'smart'), {
                type: 'navigate',
                url: expectedUrl
            });
        }
    });

    it('does not treat Object.prototype keys as commonSites shortcuts', async () => {
        for (const key of ['constructor', 'toString', 'valueOf', '__proto__']) {
            assert.notEqual(search.determineSearchType(key, 'smart'), 'direct');
            const result = await search.performSearch(key, 'smart');
            assert.equal(result.type, 'search');
        }
    });

    it('respects explicit web and ai modes over smart heuristics', async () => {
        assert.equal(search.determineSearchType('what is swift?', 'web'), 'web');
        assert.deepEqual(await search.performSearch('what is swift?', 'web'), {
            type: 'search',
            url: 'https://www.google.com/search?q=what%20is%20swift%3F'
        });

        assert.equal(search.determineSearchType('github', 'ai'), 'ai');
        assert.deepEqual(await search.performSearch('github', 'ai'), {
            type: 'ai',
            query: 'github'
        });
    });

    it('sends navigation phrases, search operators and words around an address to web search', async () => {
        for (const input of [
            'go to news',
            'open settings',
            'open github.com',
            'what is example.com',
            '192.168.1.1 login',
            'me@example.com',
            'site:apple.com swiftui',
            'filetype:pdf manual',
            'inurl:docs nova',
            'intitle:guide safari',
            '"exact phrase"'
        ]) {
            assert.equal(search.determineSearchType(input, 'smart'), 'web', `expected web for ${input}`);
        }

        assert.deepEqual(await search.performSearch('www.example.com', 'smart'), {
            type: 'navigate',
            url: 'https://www.example.com'
        });
        assert.deepEqual(await search.performSearch('http://example.org', 'smart'), {
            type: 'navigate',
            url: 'http://example.org'
        });
        assert.deepEqual(await search.performSearch('  HTTPS://EXAMPLE.COM/path  ', 'smart'), {
            type: 'navigate',
            url: 'https://EXAMPLE.COM/path'
        });
        assert.deepEqual(await search.performSearch('  WWW.EXAMPLE.COM  ', 'smart'), {
            type: 'navigate',
            url: 'https://WWW.EXAMPLE.COM'
        });
        assert.deepEqual(await search.performSearch('site:apple.com swift', 'smart'), {
            type: 'search',
            url: 'https://www.google.com/search?q=site%3Aapple.com%20swift'
        });

        for (const phrase of ['https://example.com is down', 'www.example.com login help', 'http://', 'www.']) {
            assert.deepEqual(await search.performSearch(phrase, 'smart'), {
                type: 'search',
                url: `https://www.google.com/search?q=${encodeURIComponent(phrase)}`
            });
            assert.deepEqual(await search.performSearch(phrase, 'web'), {
                type: 'search',
                url: `https://www.google.com/search?q=${encodeURIComponent(phrase)}`
            });
        }
    });

    it('opens every address in the shared case table from Smart mode, and nothing else', async () => {
        for (const { input, url } of addresses.cases) {
            const result = await search.performSearch(input, 'smart');
            assert.equal(result.type === 'navigate' ? result.url : null, url, `for "${input}"`);
        }
        assert.deepEqual([...HOST_ENDINGS].sort(), addresses.hostEndings.toSorted());
        for (const ending of addresses.hostEndings) {
            const host = `example.${ending}`;
            assert.deepEqual(await search.performSearch(host, 'smart'), { type: 'navigate', url: `https://${host}` });
        }
    });

    it('opens only http(s):// addresses from AI and Web modes', async () => {
        for (const { input, url } of addresses.cases) {
            const explicit = /^https?:\/\//i.test(input.trim()) ? url : null;
            for (const [mode, fallback] of [['ai', 'ai'], ['web', 'search']]) {
                const result = await search.performSearch(input, mode);
                if (explicit) {
                    assert.deepEqual(result, { type: 'navigate', url: explicit }, `${mode} mode for "${input}"`);
                } else {
                    assert.equal(result.type, fallback, `${mode} mode for "${input}"`);
                }
            }
        }
    });

    it('matches question words and keywords as whole words', () => {
        for (const word of ['dominos', 'howitzer', 'whatsapp', 'candle', 'helpdesk', 'guidewire']) {
            assert.equal(search.determineSearchType(word, 'smart'), 'web', `for ${word}`);
        }
        for (const term of ['Node.js', 'v1.2.3', 'README.md']) {
            assert.equal(search.determineSearchType(term, 'smart'), 'web', `for ${term}`);
        }
        for (const question of ['who owns github.com?', 'is github.com?', 'how do magnets work', "what's a quark", 'do', 'swift tutorial', 'help']) {
            assert.equal(search.determineSearchType(question, 'smart'), 'ai', `for ${question}`);
        }
    });

    it('routes questions and multi-word queries to AI, and single non-domain words to web', () => {
        for (const q of [
            'What is SwiftUI?',
            'how does Safari handle extensions',
            'Explain actors in Swift',
            'best keyboard shortcuts for macOS',
            'rain tomorrow?'
        ]) {
            assert.equal(search.determineSearchType(q, 'smart'), 'ai', `expected ai for ${q}`);
        }

        assert.equal(search.determineSearchType('weather', 'smart'), 'web');
    });

    it('only treats whole words as question or navigation prefixes', () => {
        // "dogs" starts with "do", "island" with "is", "download" with "do", "cannon" with "can"
        for (const word of ['dogs', 'island', 'download', 'cannon', 'whenever', 'helpdesk', 'openai-status']) {
            assert.equal(search.determineSearchType(word, 'smart'), 'web', `expected web for ${word}`);
        }
        assert.equal(search.determineSearchType('do dogs dream', 'smart'), 'ai');
        assert.equal(search.determineSearchType('visitor center hours', 'smart'), 'ai');
        assert.equal(search.determineSearchType('open example', 'smart'), 'web');
    });

    it('ignores surrounding whitespace when routing smart queries', async () => {
        for (const [padded, expected] of [
            [' weather', 'web'],
            ['weather ', 'web'],
            ['weather\u00a0', 'web'],
            ['  rain tomorrow?  ', 'ai'],
            ['  how does this work  ', 'ai']
        ]) {
            assert.equal(search.determineSearchType(padded, 'smart'), expected, `expected ${expected} for ${JSON.stringify(padded)}`);
        }
        assert.deepEqual(await search.performSearch('  weather ', 'smart'), {
            type: 'search',
            url: 'https://www.google.com/search?q=weather'
        });
        assert.deepEqual(await search.performSearch('  what is swift?  ', 'smart'), {
            type: 'ai',
            query: 'what is swift?'
        });
    });

    it('only treats search operators as operators at a word boundary', () => {
        for (const q of ['best website: examples', 'my hairsite: yes', 'a prefilterfiletype:pdf b']) {
            assert.equal(search.determineSearchType(q, 'smart'), 'ai', `expected ai for ${q}`);
        }
        for (const q of ['swiftui site:apple.com', 'manual filetype:pdf', 'docs inurl:nova', 'guide intitle:safari']) {
            assert.equal(search.determineSearchType(q, 'smart'), 'web', `expected web for ${q}`);
        }
    });

    it('sends a trimmed query, rejects blank queries, and de-duplicates sources in requestAISearch', async t => {
        const bodies = [];
        t.mock.method(globalThis, 'fetch', async (_url, init) => {
            bodies.push(JSON.parse(init.body));
            return Response.json({
                output: [
                    { type: 'search_results', results: [{ url: 'https://a.example/x' }, { url: 'https://a.example/x' }] },
                    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] },
                    { type: 'search_results', results: [{ url: 'https://a.example/x' }, { url: 'https://b.example/' }] }
                ]
            });
        });

        const result = await requestAISearch('  padded query \n', 'synthetic-key');
        assert.equal(bodies[0].input, 'padded query');
        assert.deepEqual(result.sources, ['https://a.example/x', 'https://b.example/']);

        for (const blank of ['', '   ', undefined, null, 42]) {
            await assert.rejects(requestAISearch(blank, 'synthetic-key'), /Search query is required/);
        }
        assert.equal(bodies.length, 1, 'blank queries must not reach the provider');
    });

    it('filters non-http(s) and malformed source URLs from requestAISearch responses', async t => {
        t.mock.method(globalThis, 'fetch', async () => Response.json({
            output: [
                {
                    type: 'search_results',
                    results: [
                        { url: 'https://valid.example/a' },
                        { url: 'http://valid.example/b' },
                        { url: 'javascript:alert(1)' },
                        { url: 'file:///etc/passwd' },
                        { url: 'not a url' },
                        { url: 123 }
                    ]
                },
                {
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: 'Filtered answer' }]
                }
            ]
        }));

        const result = await requestAISearch('test query', 'synthetic-key');
        assert.deepEqual(result, {
            answer: 'Filtered answer',
            sources: ['https://valid.example/a', 'http://valid.example/b']
        });
    });

    it('surfaces specific errors for 401, 429, and 5xx responses and aborts on timeout', async t => {
        t.mock.method(globalThis, 'fetch', async () => new Response('Unauthorized', { status: 401 }));
        await assert.rejects(
            requestAISearch('test', 'bad-key'),
            /Invalid or expired API key \(401\)/
        );

        t.mock.restoreAll();
        t.mock.method(globalThis, 'fetch', async () => new Response('Too Many Requests', { status: 429 }));
        await assert.rejects(
            requestAISearch('test', 'key'),
            /Rate limit exceeded.*429/
        );

        t.mock.restoreAll();
        t.mock.method(globalThis, 'fetch', async () => new Response('Bad Gateway', { status: 502 }));
        await assert.rejects(
            requestAISearch('test', 'key'),
            /Perplexity service unavailable \(502\)/
        );

        t.mock.restoreAll();
        t.mock.method(globalThis, 'fetch', (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
                const err = new Error('The operation was aborted');
                err.name = 'AbortError';
                reject(err);
            });
        }));
        await assert.rejects(
            requestAISearch('test', 'key', { timeoutMs: 10 }),
            /timed out/
        );
    });

    it('keeps the timeout armed while the response body is read', async t => {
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
        await assert.rejects(
            Promise.race([
                requestAISearch('test', 'key', { timeoutMs: 20 }),
                new Promise((_r, reject) => setTimeout(() => reject(new Error('body read hung')), 500))
            ]),
            /timed out/
        );
    });
});

describe('isSafeHttpUrl', () => {
    it('allows http and https URLs and rejects unsafe schemes', () => {
        assert.equal(isSafeHttpUrl('https://example.com'), true);
        assert.equal(isSafeHttpUrl('  HTTP://example.com/path?x=1  '), true);
        assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
        assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
        assert.equal(isSafeHttpUrl('file:///etc/passwd'), false);
        assert.equal(isSafeHttpUrl('vbscript:msgbox(1)'), false);
        assert.equal(isSafeHttpUrl('not-a-url'), false);
        assert.equal(isSafeHttpUrl(''), false);
        assert.equal(isSafeHttpUrl(null), false);
    });
});

describe('NovaStorage', () => {
    let store;
    let storage;

    beforeEach(() => {
        store = {};
        globalThis.browser = {
            storage: {
                local: {
                    get: async keys => {
                        const out = {};
                        for (const k of keys) {
                            if (k in store) out[k] = store[k];
                        }
                        return out;
                    },
                    set: async values => {
                        Object.assign(store, values);
                    }
                }
            }
        };
        storage = new NovaStorage();
    });

    it('returns default favorites when unset, deduplicates on add, and removes by id', async () => {
        const defaults = await storage.getFavorites();
        assert.equal(defaults.length, 6);

        const afterAdd = await storage.addFavorite({ title: 'Example', url: 'https://example.com', icon: '★' });
        assert.equal(afterAdd.length, 7);

        // Duplicate URL is ignored
        const afterDup = await storage.addFavorite({ title: 'Example Again', url: 'https://example.com' });
        assert.equal(afterDup.length, 7);

        const addedId = afterAdd.at(-1).id;
        const afterRemove = await storage.removeFavorite(addedId);
        assert.equal(afterRemove.length, 6);
        assert.equal(afterRemove.some(f => f.id === addedId), false);
    });

    it('manages collections: defaults, create, addToCollection, and delete', async () => {
        const defaults = await storage.getCollections();
        assert.equal(defaults.length, 4);

        const created = await storage.createCollection('Reading');
        const reading = created.find(c => c.name === 'Reading');
        assert.ok(reading);
        assert.equal(reading.icon, '📁');
        assert.equal(reading.count, 0);

        const updated = await storage.addToCollection(reading.id, 'Swift concurrency');
        const updatedReading = updated.find(c => c.id === reading.id);
        assert.equal(updatedReading.count, 1);
        assert.equal(updatedReading.queries[0].text, 'Swift concurrency');

        const remaining = await storage.deleteCollection(reading.id);
        assert.equal(remaining.some(c => c.id === reading.id), false);
    });

    it('puts removed favorites and collections back in place, once', async () => {
        const favorites = [1, 2, 3].map(id => ({ id, title: `Site ${id}`, url: `https://${id}.example` }));
        await storage.saveFavorites(favorites);
        await storage.removeFavorite(2);
        assert.deepEqual(await storage.restoreFavorite(favorites[1], 1), favorites);
        assert.deepEqual(await storage.restoreFavorite(favorites[1], 1), favorites);

        const collections = await storage.getCollections();
        await storage.deleteCollection(collections[0].id);
        assert.deepEqual(await storage.restoreCollection(collections[0], 0), collections);
        assert.deepEqual(await storage.getCollections(), collections);
    });

    it('moves a repeated query to the top of its collection instead of adding it twice', async () => {
        const [{ id }] = await storage.getCollections();
        for (const query of ['tides', 'knots', 'tides']) await storage.addToCollection(id, query);
        const collection = (await storage.getCollections()).find(c => c.id === id);
        assert.deepEqual(collection.queries.map(q => q.text), ['tides', 'knots']);
        assert.equal(collection.count, 2);
    });

    it('tracks visits sorted by frequency, extracts domain fallback, and caps at 20 sites', async () => {
        for (let i = 1; i <= 22; i++) {
            await storage.trackVisit(`https://www.site${i}.example.com/page`);
        }
        await storage.trackVisit('https://www.site5.example.com/page');
        await storage.trackVisit('https://www.site5.example.com/page');

        const top = await storage.getFrequentlyVisited();
        assert.equal(top.length, 20);
        assert.equal(top[0].url, 'https://www.site5.example.com/page');
        assert.equal(top[0].visits, 3);
        assert.equal(top[0].title, 'site5.example.com');
    });

    it('lets a new site displace the least-recent single-visit site once 20 are tracked', async () => {
        for (let i = 1; i <= 20; i++) {
            await storage.trackVisit(`https://www.full${i}.example.com/`);
        }
        await storage.trackVisit('https://www.fresh.example.com/');

        const urls = (await storage.getFrequentlyVisited()).map(v => v.url);
        assert.equal(urls.length, 20);
        assert.ok(urls.includes('https://www.fresh.example.com/'), 'new site must not be evicted immediately');
    });

    it('keeps every change when several overlap', async () => {
        const [{ id }] = await storage.getCollections();
        await Promise.all([
            storage.addFavorite({ title: 'A', url: 'https://a.example' }),
            storage.addFavorite({ title: 'B', url: 'https://b.example' }),
            storage.addToCollection(id, 'tides'),
            storage.addToCollection(id, 'knots'),
            storage.createCollection('One'),
            storage.createCollection('Two'),
            storage.trackVisit('https://x.example/'),
            storage.trackVisit('https://x.example/')
        ]);

        const favorites = await storage.getFavorites();
        assert.deepEqual(favorites.slice(6).map(f => f.title), ['A', 'B']);
        assert.equal(new Set(favorites.map(f => f.id)).size, favorites.length);

        const collections = await storage.getCollections();
        assert.deepEqual(collections.find(c => c.id === id).queries.map(q => q.text), ['knots', 'tides']);
        assert.deepEqual(collections.slice(4).map(c => c.name), ['One', 'Two']);
        assert.equal(new Set(collections.map(c => c.id)).size, collections.length);

        assert.equal((await storage.getFrequentlyVisited())[0].visits, 2);
    });

    it('keeps changing storage after one change fails', async () => {
        const set = browser.storage.local.set;
        browser.storage.local.set = async () => { throw new Error('quota'); };
        await assert.rejects(storage.addFavorite({ title: 'A', url: 'https://a.example' }), /quota/);
        browser.storage.local.set = set;
        assert.equal((await storage.addFavorite({ title: 'B', url: 'https://b.example' })).at(-1).title, 'B');
    });

    it('orders equal-visit sites by most recent lastVisit first', async () => {
        store.frequentlyVisited = [
            { url: 'https://older.example/', title: 'older', visits: 1, lastVisit: '2023-01-01T00:00:00.000Z' },
            { url: 'https://newer.example/', title: 'newer', visits: 1, lastVisit: '2024-01-01T00:00:00.000Z' }
        ];
        await storage.trackVisit('https://fresh.example/');
        const urls = (await storage.getFrequentlyVisited()).map(v => v.url);
        assert.deepEqual(urls, [
            'https://fresh.example/',
            'https://newer.example/',
            'https://older.example/'
        ]);
    });

    it('extractDomain strips leading www. only and falls back on invalid URLs', () => {
        assert.equal(storage.extractDomain('https://www.apple.com/safari/'), 'apple.com');
        assert.equal(storage.extractDomain('https://mywww.example.com/path'), 'mywww.example.com');
        assert.equal(storage.extractDomain('https://docs.swift.org/guide'), 'docs.swift.org');
        assert.equal(storage.extractDomain('not-a-url'), 'not-a-url');
    });
});
