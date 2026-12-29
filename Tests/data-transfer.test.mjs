import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
    BACKUP_KEYS,
    buildBackup,
    countAdded,
    countData,
    eraseNovaData,
    MAX_BACKUP_CHARACTERS,
    MAX_HISTORY,
    MAX_SUMMARIES,
    MAX_VISITED,
    mergeBackup,
    parseBackup,
    readNovaData,
    replaceBackup
} from '../Shared (Extension)/Resources/data-transfer.js';

const readResource = name =>
    readFileSync(new URL(`../Shared (Extension)/Resources/${name}`, import.meta.url), 'utf8');

const NOW = new Date('2026-12-29T12:00:00.000Z');
const day = number => new Date(Date.UTC(2026, 0, number)).toISOString();

/** Data as Nova stores it. */
function sampleData() {
    return {
        favorites: [
            { id: 1, title: 'Example', url: 'https://example.com', icon: '⭐' },
            { id: 1767225600000, title: 'Docs', url: 'https://docs.test/start?x=1#top', addedAt: day(2) }
        ],
        collections: [
            {
                id: 1,
                name: 'Research',
                icon: '🔬',
                count: 2,
                queries: [{ text: 'newer', timestamp: day(3) }, { text: 'older', timestamp: day(1) }]
            },
            { id: 1767225600001, name: 'Trips', icon: '📁', count: 0, queries: [], createdAt: day(4) }
        ],
        frequentlyVisited: [
            { url: 'https://example.com', title: 'Example', visits: 3, firstVisit: day(1), lastVisit: day(5) }
        ],
        searchHistory: ['second', 'first'],
        savedSummaries: [
            { id: 'summary-a', url: 'https://example.com/a', title: 'A', summary: '**Text** 🙂', createdAt: day(6) }
        ],
        searchMode: 'web'
    };
}

function backupText(data, overrides = {}) {
    return JSON.stringify({ format: 'nova-backup', version: 1, exportedAt: NOW.toISOString(), data, ...overrides });
}

const parseData = data => parseBackup(backupText(data)).data;

const summaries = (count, prefix, firstDay = 1) => Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    url: '',
    title: `${prefix} ${index}`,
    summary: 'Text',
    createdAt: day(firstDay + index)
}));

describe('buildBackup', () => {
    it('labels the file with its format, version and date', () => {
        const backup = buildBackup(sampleData(), { now: NOW, appVersion: '1.2.3' });
        assert.equal(backup.format, 'nova-backup');
        assert.equal(backup.version, 1);
        assert.equal(backup.exportedAt, '2026-12-29T12:00:00.000Z');
        assert.equal(backup.appVersion, '1.2.3');
        assert.equal('appVersion' in buildBackup({}, { now: NOW }), false);
    });

    it('comes back unchanged from parseBackup', () => {
        const parsed = parseBackup(JSON.stringify(buildBackup(sampleData(), { now: NOW }), null, 2));
        assert.deepEqual(parsed, { exportedAt: NOW.toISOString(), data: sampleData(), skipped: 0 });
        assert.deepEqual(replaceBackup(parsed.data), sampleData());
    });

    it('never exports a key or provider settings, wherever they are in the snapshot', () => {
        const secret = 'synthetic-secret';
        const data = sampleData();
        const text = JSON.stringify(buildBackup({
            ...data,
            perplexityAPIKey: secret,
            aiProvider: 'custom',
            providerConfigs: { custom: { apiKey: secret, baseURL: 'http://localhost:1/v1' } },
            favorites: [{ ...data.favorites[0], apiKey: secret }],
            collections: [{
                ...data.collections[0],
                token: secret,
                queries: [{ text: 'q', timestamp: day(1), apiKey: secret }]
            }],
            frequentlyVisited: [{ ...data.frequentlyVisited[0], apiKey: secret }],
            searchHistory: ['q', { apiKey: secret }],
            savedSummaries: [{ ...data.savedSummaries[0], providerConfigs: { apiKey: secret } }],
            searchMode: secret
        }, { now: NOW }));
        assert.doesNotMatch(text, /synthetic-secret|apiKey|perplexityAPIKey|providerConfigs|aiProvider|localhost/);
    });

    it('handles storage that is empty', () => {
        assert.deepEqual(buildBackup({}, { now: NOW }).data, {
            favorites: [], collections: [], frequentlyVisited: [], searchHistory: [], savedSummaries: []
        });
    });
});

describe('parseBackup', () => {
    it('explains why it rejects something that is not a backup', () => {
        for (const [text, message] of [
            ['', /Choose a backup file or paste/],
            ['   \n', /Choose a backup file or paste/],
            [undefined, /Choose a backup file or paste/],
            ['{"format":"nova-backup",', /can't read this backup/],
            ['null', /isn't a Nova backup/],
            ['[]', /isn't a Nova backup/],
            ['"nova-backup"', /isn't a Nova backup/],
            [backupText(sampleData(), { format: 'other-backup' }), /isn't a Nova backup/],
            [backupText(sampleData(), { version: 2 }), /newer version of Nova/],
            [backupText(sampleData(), { version: 0 }), /This version of Nova can't read/],
            [backupText(sampleData(), { version: undefined }), /This version of Nova can't read/],
            [backupText(null), /no Nova data/],
            [backupText([]), /no Nova data/],
            [backupText({ perplexityAPIKey: 'synthetic-secret' }), /no Nova data/],
            [' '.repeat(MAX_BACKUP_CHARACTERS) + '{}', /too large/]
        ]) {
            assert.throws(() => parseBackup(text), { name: 'Error', message });
        }
    });

    it('accepts a byte order mark and a missing date', () => {
        assert.deepEqual(parseBackup(`\uFEFF${backupText(sampleData())}`).data, sampleData());
        assert.equal(parseBackup(backupText(sampleData(), { exportedAt: 'soon' })).exportedAt, '');
    });

    it('drops favorites and visited sites that are not on the web, and counts them', () => {
        const urls = [
            'javascript:alert(1)',
            ' JavaScript:alert(1)',
            'java\nscript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'file:///etc/passwd',
            'not a url',
            '',
            null,
            { href: 'https://object.test' }
        ];
        const { data, skipped } = parseBackup(backupText({
            favorites: [...urls.map(url => ({ title: 'Bad', url })), { title: 'Good', url: 'http://good.test' }],
            frequentlyVisited: [...urls.map(url => ({ title: 'Bad', url })), { title: 'Good', url: 'https://good.test' }]
        }));
        assert.deepEqual(data.favorites.map(({ url }) => url), ['http://good.test']);
        assert.deepEqual(data.frequentlyVisited.map(({ url }) => url), ['https://good.test']);
        assert.equal(skipped, urls.length * 2);
    });

    it('keeps a summary whose address is unsafe, without the address', () => {
        const [summary] = parseData({
            savedSummaries: [{ id: 'a', url: 'javascript:alert(1)', title: 'A', summary: 'Text', createdAt: day(1) }]
        }).savedSummaries;
        assert.equal(summary.url, '');
        assert.equal(summary.summary, 'Text');
    });

    it('applies the limits Nova applies when it saves', () => {
        const data = parseData({
            savedSummaries: summaries(MAX_SUMMARIES + 5, 's'),
            frequentlyVisited: Array.from({ length: MAX_VISITED + 5 }, (_, index) =>
                ({ url: `https://site${index}.test`, title: 'Site', visits: index + 1 })),
            searchHistory: Array.from({ length: MAX_HISTORY + 5 }, (_, index) => `query ${index}`)
        });
        assert.equal(data.savedSummaries.length, MAX_SUMMARIES);
        assert.equal(data.frequentlyVisited.length, MAX_VISITED);
        assert.equal(data.frequentlyVisited[0].visits, MAX_VISITED + 5, 'the most visited sites stay');
        assert.equal(data.searchHistory.length, MAX_HISTORY);
        assert.equal(data.searchHistory[0], 'query 0', 'the most recent searches stay');
    });

    it('uses the same summary limit as background.js', () => {
        const [, limit] = readResource('background.js').match(/MAX_SAVED_SUMMARIES = (\d+)/);
        assert.equal(MAX_SUMMARIES, Number(limit));
    });

    it('shortens text that is too long, without splitting an emoji', () => {
        const [favorite] = parseData({
            favorites: [{ title: `${'a'.repeat(499)}🙂🙂`, url: 'https://example.com' }]
        }).favorites;
        assert.equal(favorite.title, 'a'.repeat(499));
    });

    it('drops an address that is too long, because a cut one leads somewhere else', () => {
        const url = `https://example.com/${'a'.repeat(9000)}`;
        assert.deepEqual(parseData({ favorites: [{ title: 'Long', url }] }).favorites, []);
    });

    it('repairs records with wrong or missing fields', () => {
        const data = parseData({
            favorites: [null, 'text', [], { url: 'https://example.com', title: { a: 1 }, icon: 5, addedAt: 'never' }],
            collections: [
                { name: 42, icon: null, count: 99, queries: [{ text: 'q', timestamp: 'never' }, { text: '' }, null] },
                { name: '', queries: [] },
                { queries: [{ text: 'kept', timestamp: day(1) }] }
            ],
            frequentlyVisited: [{ url: 'https://example.com', visits: -4 }],
            searchHistory: [' spaced ', 'spaced', '', null, {}, 7],
            savedSummaries: [{ summary: '  ' }, { summary: 'Text' }]
        });

        assert.deepEqual(data.favorites, [{ id: 1, title: 'example.com', url: 'https://example.com', icon: '5' }]);
        assert.deepEqual(data.collections, [
            { id: 1, name: '42', icon: '📁', count: 1, queries: [{ text: 'q', timestamp: NOW.toISOString() }] },
            { id: 2, name: 'Untitled', icon: '📁', count: 1, queries: [{ text: 'kept', timestamp: day(1) }] }
        ]);
        assert.deepEqual(data.frequentlyVisited, [{
            url: 'https://example.com',
            title: 'example.com',
            visits: 1,
            firstVisit: NOW.toISOString(),
            lastVisit: NOW.toISOString()
        }]);
        assert.deepEqual(data.searchHistory, ['spaced', '7']);
        assert.equal(data.savedSummaries.length, 1);
        assert.ok(data.savedSummaries[0].id);
        assert.equal(data.savedSummaries[0].title, 'Untitled');
        assert.equal(data.savedSummaries[0].createdAt, NOW.toISOString());
    });

    it('treats a list of the wrong type as empty', () => {
        const data = parseData({ favorites: 'text', collections: { length: 3 }, searchHistory: 5 });
        assert.deepEqual([data.favorites, data.collections, data.searchHistory], [[], [], []]);
    });

    it('gives each favorite and collection its own valid id', () => {
        const favorites = [7, 7, 'nine', -1, 1.5, Number.MAX_SAFE_INTEGER].map((id, index) =>
            ({ id, title: 'Site', url: `https://site${index}.test` }));
        const ids = parseData({ favorites }).favorites.map(({ id }) => id);
        assert.deepEqual(ids, [7, 8, 9, 10, 11, 12]);
    });

    it('accepts only the search modes Nova has', () => {
        for (const mode of ['smart', 'ai', 'web']) {
            assert.equal(parseData({ searchMode: mode }).searchMode, mode);
        }
        for (const mode of ['SMART', 'constructor', '', 1, null]) {
            assert.equal('searchMode' in parseData({ searchMode: mode }), false);
        }
    });

    it('ignores keys it does not know, and keys that reach a prototype', () => {
        // Written out as text: in an object literal, __proto__ would set the prototype instead
        const text = `{
            "format": "nova-backup",
            "version": 1,
            "__proto__": { "polluted": true },
            "data": {
                "__proto__": { "polluted": true, "searchHistory": ["from a prototype"] },
                "constructor": { "prototype": { "polluted": true } },
                "providerConfigs": { "openai": { "apiKey": "synthetic-secret" } },
                "favorites": [{
                    "__proto__": { "polluted": true },
                    "constructor": { "prototype": { "polluted": true } },
                    "title": "Example",
                    "url": "https://example.com"
                }],
                "collections": [{ "name": "__proto__", "queries": [{ "text": "constructor" }] }]
            }
        }`;
        const { data } = parseBackup(text);
        const merged = mergeBackup({}, data);

        for (const result of [data, merged]) {
            assert.equal(Object.keys(result).every(key => BACKUP_KEYS.includes(key)), true);
            assert.deepEqual(Object.keys(result.favorites[0]), ['id', 'title', 'url']);
            assert.deepEqual(result.searchHistory, []);
            assert.equal(result.collections[0].name, '__proto__');
            assert.equal(result.polluted, undefined);
            assert.equal(result.favorites[0].polluted, undefined);
        }
        assert.equal({}.polluted, undefined);
    });

    it('rejects a backup that has its data only on a prototype', () => {
        const text = '{"format":"nova-backup","version":1,"data":{"__proto__":{"favorites":[]}}}';
        assert.throws(() => parseBackup(text), /no Nova data/);
    });
});

describe('mergeBackup', () => {
    it('changes nothing when the same backup is merged again', () => {
        const once = mergeBackup(sampleData(), parseData(sampleData()));
        assert.deepEqual(once, sampleData());
        assert.deepEqual(mergeBackup(once, parseData(sampleData())), once);
    });

    it('adds favorites by address, and gives a new id to one whose id is taken', () => {
        const { favorites } = mergeBackup(
            { favorites: [{ id: 1, title: 'Mine', url: 'https://example.com' }, { id: 2, title: 'Two', url: 'https://two.test' }] },
            parseData({
                favorites: [
                    { id: 5, title: 'Theirs', url: 'https://EXAMPLE.com/' },
                    { id: 2, title: 'New', url: 'https://new.test' },
                    { id: 9, title: 'Nine', url: 'https://nine.test' }
                ]
            })
        );
        assert.deepEqual(favorites.map(({ id, title }) => [id, title]), [[1, 'Mine'], [2, 'Two'], [10, 'New'], [9, 'Nine']]);
    });

    it('merges collections by name, with each search once and the newest first', () => {
        const { collections } = mergeBackup(
            {
                collections: [{
                    id: 1,
                    name: 'Research',
                    icon: '🔬',
                    count: 50,
                    queries: [{ text: 'both', timestamp: day(2) }, { text: 'mine', timestamp: day(1) }]
                }]
            },
            parseData({
                collections: [
                    {
                        id: 4,
                        name: 'Research',
                        icon: '📚',
                        count: 0,
                        queries: [{ text: 'both', timestamp: day(5) }, { text: 'theirs', timestamp: day(3) }]
                    },
                    { id: 1, name: 'Trips', icon: '🏔️', count: 7, queries: [] }
                ]
            })
        );
        assert.deepEqual(collections, [
            {
                id: 1,
                name: 'Research',
                icon: '🔬',
                count: 3,
                queries: [
                    { text: 'both', timestamp: day(5) },
                    { text: 'theirs', timestamp: day(3) },
                    { text: 'mine', timestamp: day(1) }
                ]
            },
            { id: 2, name: 'Trips', icon: '🏔️', count: 0, queries: [] }
        ]);
    });

    it('does not change the data it was given', () => {
        const current = sampleData();
        const incoming = parseData({
            collections: [{ id: 1, name: 'Research', queries: [{ text: 'extra', timestamp: day(9) }] }]
        });
        const before = structuredClone(incoming);
        mergeBackup(current, incoming);
        assert.deepEqual(current, sampleData());
        assert.deepEqual(incoming, before);
    });

    it('combines visits to the same site without adding them up', () => {
        const { frequentlyVisited } = mergeBackup(
            { frequentlyVisited: [{ url: 'https://a.test', title: 'A', visits: 4, firstVisit: day(3), lastVisit: day(4) }] },
            parseData({
                frequentlyVisited: [
                    { url: 'https://a.test/', title: 'Old A', visits: 2, firstVisit: day(1), lastVisit: day(8) },
                    { url: 'https://b.test', title: 'B', visits: 9, firstVisit: day(1), lastVisit: day(2) }
                ]
            })
        );
        assert.deepEqual(frequentlyVisited, [
            { url: 'https://b.test', title: 'B', visits: 9, firstVisit: day(1), lastVisit: day(2) },
            { url: 'https://a.test', title: 'A', visits: 4, firstVisit: day(1), lastVisit: day(8) }
        ]);
    });

    it('merges summaries by id and keeps the copy that is here', () => {
        const summary = { id: 'a', url: '', title: 'Mine', summary: 'Mine', createdAt: day(1) };
        const { savedSummaries } = mergeBackup(
            { savedSummaries: [summary] },
            parseData({
                savedSummaries: [
                    { ...summary, title: 'Theirs', summary: 'Theirs' },
                    { ...summary, id: 'b', title: 'Newer', createdAt: day(2) }
                ]
            })
        );
        assert.deepEqual(savedSummaries.map(({ id, title }) => [id, title]), [['b', 'Newer'], ['a', 'Mine']]);
    });

    it('never pushes out a summary that is here to make space for one from the backup', () => {
        const mine = summaries(MAX_SUMMARIES - 2, 'mine');
        const { savedSummaries } = mergeBackup(
            { savedSummaries: mine },
            parseData({ savedSummaries: summaries(5, 'theirs', 200) })
        );
        assert.equal(savedSummaries.length, MAX_SUMMARIES);
        assert.equal(savedSummaries.filter(({ id }) => id.startsWith('mine-')).length, mine.length);
        assert.deepEqual(
            savedSummaries.filter(({ id }) => id.startsWith('theirs-')).map(({ id }) => id),
            ['theirs-4', 'theirs-3'],
            'the newest ones fill the space'
        );
    });

    it('puts recent searches from this device first, and limits them', () => {
        const { searchHistory } = mergeBackup(
            { searchHistory: ['mine', 'both'] },
            parseData({ searchHistory: ['both', ...Array.from({ length: 9 }, (_, index) => `theirs ${index}`)] })
        );
        assert.equal(searchHistory.length, MAX_HISTORY);
        assert.deepEqual(searchHistory.slice(0, 3), ['mine', 'both', 'theirs 0']);
    });

    it('keeps the search mode of this device if it has one', () => {
        assert.equal(mergeBackup({ searchMode: 'ai' }, parseData({ searchMode: 'web' })).searchMode, 'ai');
        assert.equal(mergeBackup({}, parseData({ searchMode: 'web' })).searchMode, 'web');
        assert.equal(mergeBackup({}, parseData({ favorites: [] })).searchMode, 'smart');
    });
});

describe('replaceBackup', () => {
    it('sets every key, so nothing from before is left behind', () => {
        const replaced = replaceBackup(parseData({ searchHistory: ['only this'] }));
        assert.deepEqual(Object.keys(replaced).sort(), [...BACKUP_KEYS].sort());
        assert.deepEqual(replaced, {
            favorites: [],
            collections: [],
            frequentlyVisited: [],
            searchHistory: ['only this'],
            savedSummaries: [],
            searchMode: 'smart'
        });
    });
});

describe('counts', () => {
    it('counts each category', () => {
        assert.deepEqual(countData(sampleData()), {
            favorites: 2,
            collections: 2,
            collectionSearches: 2,
            frequentlyVisited: 1,
            searchHistory: 2,
            savedSummaries: 1
        });
    });

    it('counts only what a merge would add', () => {
        const none = {
            favorites: 0, collections: 0, collectionSearches: 0, frequentlyVisited: 0, searchHistory: 0, savedSummaries: 0
        };
        assert.deepEqual(countAdded(sampleData(), parseData(sampleData())), none);
        assert.deepEqual(countAdded({}, parseData(sampleData())), countData(sampleData()));
        assert.deepEqual(countAdded(sampleData(), parseData({
            collections: [{ name: 'Research', queries: [{ text: 'newer' }, { text: 'extra' }] }],
            searchHistory: ['first', 'third']
        })), { ...none, collectionSearches: 1, searchHistory: 1 });
    });
});

describe('extension storage', () => {
    it('reads only the backup keys, and never session storage', async () => {
        const requests = [];
        const storage = {
            local: { get: async keys => { requests.push(keys); return { searchMode: 'ai' }; } },
            get session() { throw new Error('Session storage holds API keys'); }
        };
        assert.deepEqual(await readNovaData(storage), { searchMode: 'ai' });
        assert.deepEqual(requests, [[
            'favorites', 'collections', 'frequentlyVisited', 'searchHistory', 'savedSummaries', 'searchMode'
        ]]);
    });

    it('erases both local and session storage', async () => {
        const cleared = [];
        const area = name => ({ clear: async () => { cleared.push(name); } });
        await eraseNovaData({ local: area('local'), session: area('session') });
        assert.deepEqual(cleared.sort(), ['local', 'session']);
    });

    it('reports an erase that failed', async () => {
        await assert.rejects(eraseNovaData({
            local: { clear: async () => {} },
            session: { clear: async () => { throw new Error('Storage is not available'); } }
        }), /Storage is not available/);
    });

    it('has no other way to read storage, in the logic or in the page', () => {
        const logic = readResource('data-transfer.js');
        const page = readResource('options.js');
        for (const source of [logic, page]) {
            // API keys are in session storage: it may be cleared, and nothing else
            assert.doesNotMatch(source, /\.session\.(?!clear\(\))/);
            assert.doesNotMatch(source, /\.sync\./);
        }
        assert.deepEqual(logic.match(/\.local\.get\([^)]*\)/g), ['.local.get(BACKUP_KEYS)']);
        assert.doesNotMatch(page, /\.local\.get\b/);
    });
});

describe('Nova data page', () => {
    const html = readResource('options.html');
    const script = readResource('options.js');

    it('is the options page in the manifest', () => {
        const manifest = JSON.parse(readResource('manifest.json'));
        assert.deepEqual(manifest.options_ui, { page: 'options.html', open_in_tab: true });
        assert.match(html, /<title>Nova data<\/title>/);
    });

    it('allows no inline script or style, and has none', () => {
        const [, policy] = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
        assert.match(policy, /default-src 'self'/);
        assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|https?:|\*/);

        const scripts = html.match(/<script\b[^>]*>/g);
        assert.ok(scripts.length > 0);
        for (const tag of scripts) assert.match(tag, /\ssrc="/);
        assert.doesNotMatch(html, /<style\b|\sstyle=|\son[a-z]+=/i);
        assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|\.style\b/);
    });

    it('has every element its script looks up', () => {
        const ids = [...script.matchAll(/byId\('([^']+)'\)/g)].map(([, id]) => id);
        assert.ok(ids.length > 0);
        for (const id of ids) assert.ok(html.includes(`id="${id}"`), `options.html has #${id}`);
    });

    it('announces results and confirms in a native dialog', () => {
        assert.match(html, /id="status"[^>]*aria-live="polite"/);
        assert.match(html, /<dialog id="confirmDialog"/);
    });
});
