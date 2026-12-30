import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

globalThis.document ??= { addEventListener() {} };

const { SuggestionList, buildSuggestionIndex, rankSuggestions } =
    await import('../Shared (Extension)/Resources/search-suggestions.js');
const { NovaApp } = await import('../Shared (Extension)/Resources/newtab.js');

const suggest = (data, query, limit) => rankSuggestions(buildSuggestionIndex(data), query, limit);
const titles = (data, query, limit) => suggest(data, query, limit).map(suggestion => suggestion.title);

describe('rankSuggestions', () => {
    it('finds searches, sites and summaries, and says where each is from', () => {
        const data = {
            searchHistory: ['swift concurrency'],
            collections: [{ id: 1, name: 'Work', queries: [{ text: 'swift actors' }] }],
            favorites: [{ url: 'https://www.swift.org', title: 'Swift' }],
            frequentlyVisited: [{ url: 'https://forums.swift.org/latest', title: 'Forums', visits: 3 }],
            savedSummaries: [{ id: 'a', url: 'https://example.com/post', title: 'Generics', summary: 'Why **Swift** has them' }]
        };
        const found = Object.fromEntries(suggest(data, 'swift').map(({ title, ...rest }) => [title, rest]));
        assert.deepEqual(found, {
            Swift: { type: 'site', detail: 'Favorite · swift.org', url: 'https://www.swift.org' },
            'swift concurrency': { type: 'search', detail: 'Recent search' },
            'swift actors': { type: 'search', detail: 'Saved in Work' },
            Forums: { type: 'site', detail: 'Visited · forums.swift.org', url: 'https://forums.swift.org/latest' },
            Generics: { type: 'site', detail: 'Saved summary · example.com', url: 'https://example.com/post' }
        });
        // Text inside a summary is the weakest evidence
        assert.equal(titles(data, 'swift').at(-1), 'Generics');
    });

    it('puts whole words before word starts, and those before word middles', () => {
        const collections = [{ name: 'A', queries: [{ text: 'best megaports' }, { text: 'best portland cafes' }, { text: 'best port wine' }] }];
        assert.deepEqual(titles({ collections }, 'port'), ['best port wine', 'best portland cafes', 'best megaports']);
    });

    it('breaks ties by recency and by visits', () => {
        assert.deepEqual(titles({ searchHistory: ['rust traits', 'rust macros'] }, 'rust'), ['rust traits', 'rust macros']);
        const frequentlyVisited = [
            { url: 'https://a.example', title: 'News A', visits: 1 },
            { url: 'https://b.example', title: 'News B', visits: 6 }
        ];
        assert.deepEqual(titles({ frequentlyVisited }, 'news'), ['News B', 'News A']);
    });

    it('needs every typed word, in any order', () => {
        const searchHistory = ['weather in paris', 'paris museums'];
        assert.deepEqual(titles({ searchHistory }, 'paris wea'), ['weather in paris']);
        assert.deepEqual(titles({ searchHistory }, 'paris tokyo'), []);
    });

    it('forgives one wrong, missing, extra or swapped letter', () => {
        const searchHistory = ['playwright tracing'];
        for (const typed of ['pleywright', 'plywright', 'plaaywright', 'palywright', 'playwrihg']) {
            assert.deepEqual(titles({ searchHistory }, typed), searchHistory, typed);
        }
        for (const typed of ['xlaywright', 'plwyright', 'plx']) {
            assert.deepEqual(titles({ searchHistory }, typed), [], typed);
        }
    });

    it('ignores near misses when something matches as typed', () => {
        assert.deepEqual(titles({ searchHistory: ['word counts', 'work hours'] }, 'work'), ['work hours']);
    });

    it('matches without regard to case, accents or punctuation, in any script', () => {
        assert.deepEqual(titles({ searchHistory: ['Café in São Paulo'] }, 'cafe sao'), ['Café in São Paulo']);
        assert.deepEqual(titles({ searchHistory: ['東京の天気予報'] }, '天気'), ['東京の天気予報']);
        assert.deepEqual(titles({ searchHistory: ['what is c++?'] }, 'IS (C'), ['what is c++?']);
    });

    it('lists a page or search once, however many places it is saved in', () => {
        const page = { url: 'https://example.com/', title: 'Example' };
        const data = {
            searchHistory: ['example search'],
            collections: [{ name: 'Work', queries: [{ text: 'Example Search' }] }],
            favorites: [page],
            frequentlyVisited: [{ ...page, url: 'https://example.com', visits: 9 }],
            savedSummaries: [{ ...page, url: 'https://example.com/#top', summary: 'kumquats' }]
        };
        assert.deepEqual(titles(data, 'example').sort(), ['Example', 'example search']);
        assert.deepEqual(titles(data, 'kumquat'), ['Example']);
    });

    it('leaves out the search already typed, unsafe addresses and damaged records', () => {
        assert.deepEqual(titles({ searchHistory: ['tides'] }, ' Tides '), []);
        const favorites = [{ url: 'javascript:alert(1)', title: 'Bad' }, { title: 'Bad' }, null, { url: 'https://bad.example' }];
        const data = { searchHistory: 'bad', collections: [null, { name: 'x' }, { queries: [null, { text: 5 }] }], favorites };
        assert.deepEqual(titles(data, 'bad'), ['bad.example']);
        assert.deepEqual(suggest(undefined, 'bad'), []);
    });

    it('suggests nothing for a blank box and stops at the limit', () => {
        const searchHistory = Array.from({ length: 10 }, (_, n) => `query ${n}`);
        assert.deepEqual(titles({ searchHistory }, '  '), []);
        assert.deepEqual(titles({ searchHistory }, '?!'), []);
        assert.equal(titles({ searchHistory }, 'query').length, 6);
        assert.deepEqual(titles({ searchHistory }, 'query', 2), ['query 0', 'query 1']);
    });
});

class FakeElement {
    constructor() {
        this.attributes = {};
        this.children = [];
        this.listeners = {};
        this.hidden = true;
        this.value = '';
    }
    set innerHTML(_) { this.children = []; }
    appendChild(child) { this.children.push(child); }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    fire(type, event = {}) {
        const fired = { prevented: false, stopped: false, ...event };
        fired.preventDefault = () => { fired.prevented = true; };
        fired.stopPropagation = () => { fired.stopped = true; };
        this.listeners[type](fired);
        return fired;
    }
}

describe('SuggestionList', () => {
    const two = [{ type: 'search', title: 'one', detail: '' }, { type: 'search', title: 'two', detail: '' }];
    let input, list, chosen, suggestions;
    const press = (key, more) => input.fire('keydown', { key, ...more });

    beforeEach(() => {
        globalThis.document.createElement = () => new FakeElement();
        input = new FakeElement();
        list = new FakeElement();
        chosen = [];
        suggestions = new SuggestionList(input, list, suggestion => chosen.push(suggestion.title));
        suggestions.show(two);
    });

    it('opens and closes with the suggestions', () => {
        assert.equal(list.hidden, false);
        assert.equal(input.attributes['aria-expanded'], 'true');
        assert.deepEqual(list.children.map(option => option.attributes['aria-selected']), ['false', 'false']);
        suggestions.show([]);
        assert.equal(list.hidden, true);
        assert.equal(input.attributes['aria-expanded'], 'false');
    });

    it('moves with the arrows, through the typed text, and chooses with Enter', () => {
        const active = () => input.attributes['aria-activedescendant'];
        assert.equal(press('ArrowDown').prevented, true);
        assert.equal(active(), list.children[0].id);
        press('ArrowDown');
        assert.equal(list.children[1].attributes['aria-selected'], 'true');
        press('ArrowDown');
        assert.equal(active(), undefined);
        press('ArrowUp');
        assert.equal(active(), list.children[1].id);
        assert.equal(press('Enter').prevented, true);
        assert.deepEqual(chosen, ['two']);
        assert.equal(list.hidden, true);
        assert.equal(active(), undefined);
    });

    it('leaves Enter alone until a suggestion is highlighted, and keys alone while composing', () => {
        assert.equal(press('Enter').prevented, false);
        assert.equal(press('ArrowDown', { isComposing: true }).prevented, false);
        assert.deepEqual(chosen, []);
    });

    it('takes the first Esc and leaves the next to the page', () => {
        assert.equal(press('Escape').stopped, true);
        assert.equal(list.hidden, true);
        assert.equal(press('Escape').stopped, false);
    });

    it('chooses on click without taking focus, and closes when focus leaves', () => {
        assert.equal(list.fire('mousedown').prevented, true);
        list.children[1].fire('click');
        assert.deepEqual(chosen, ['two']);
        suggestions.show(two);
        input.fire('blur');
        assert.equal(list.hidden, true);
    });
});

describe('new tab suggestions', () => {
    function createApp(stored) {
        const app = Object.create(NovaApp.prototype);
        app.favorites = [{ url: 'https://default.example', title: 'Default site' }];
        app.shown = null;
        app.suggestionList = { show: found => { app.shown = found.map(({ title }) => title); } };
        globalThis.browser = { storage: { local: { get: async () => stored } } };
        return app;
    }

    it('suggests from storage as it is now, with the default favorites until they change', async () => {
        const stored = { searchHistory: ['default gateway'] };
        const app = createApp(stored);
        await app.loadSuggestions();
        app.handleSearchInput('default');
        assert.deepEqual(app.shown.sort(), ['Default site', 'default gateway']);

        stored.searchHistory = [];
        stored.favorites = [];
        await app.loadSuggestions();
        app.handleSearchInput('default');
        assert.deepEqual(app.shown, []);
    });

    it('runs a suggested search, and records a visit before opening a suggested site', async () => {
        const app = createApp({});
        const events = [];
        const input = new FakeElement();
        globalThis.document.getElementById = () => input;
        globalThis.window = { location: { set href(url) { events.push(`open ${url}`); } } };
        app.performSearch = async query => { events.push(`search ${query}`); };
        app.storage = { trackVisit: async (url, title) => { events.push(`visit ${title}`); } };

        await app.openSuggestion({ type: 'search', title: 'tides' });
        assert.equal(input.value, 'tides');
        await app.openSuggestion({ type: 'site', title: 'Site', url: 'https://site.example' });
        await app.openSuggestion({ type: 'site', title: 'Bad', url: 'javascript:alert(1)' });
        assert.deepEqual(events, ['search tides', 'visit Site', 'open https://site.example']);
    });
});
