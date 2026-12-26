import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

class FakeElement {
    constructor(tagName, id = '') {
        this.tagName = tagName.toUpperCase();
        this.id = id;
        this.className = '';
        this.textContent = '';
        this._innerHTML = '';
        this.href = '';
        this.target = '';
        this.rel = '';
        this.src = '';
        this.alt = '';
        this.value = '';
        this.style = {};
        this.dataset = {};
        this.children = [];
        this.listeners = new Map();
        this.classList = {
            _set: new Set(),
            add: c => this.classList._set.add(c),
            remove: c => this.classList._set.delete(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (this.classList._set.has(c)) {
                        this.classList._set.delete(c);
                        return false;
                    }
                    this.classList._set.add(c);
                    return true;
                }
                if (force) this.classList._set.add(c);
                else this.classList._set.delete(c);
                return force;
            },
            contains: c => this.classList._set.has(c)
        };
    }

    get innerHTML() {
        return this._innerHTML;
    }

    set innerHTML(val) {
        this._innerHTML = val;
        if (val === '') this.children = [];
    }

    get firstElementChild() {
        return this.children[0] || new FakeElement('div');
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    click() {
        for (const fn of this.listeners.get('click') || []) {
            fn({ currentTarget: this, target: this, preventDefault() {}, stopPropagation() {} });
        }
    }

    querySelector() {
        return null;
    }

    querySelectorAll() {
        return [];
    }
}

function collectText(node) {
    if (!node) return '';
    let out = node.textContent || '';
    for (const child of node.children || []) {
        out += collectText(child);
    }
    return out;
}

function findElements(node, predicate, out = []) {
    if (!node) return out;
    if (predicate(node)) out.push(node);
    for (const child of node.children || []) {
        findElements(child, predicate, out);
    }
    return out;
}

describe('NovaApp (newtab.js)', () => {
    let elements;
    let localStore;
    let sessionStore;
    let alerts;
    let prompts;
    let reloads;
    let navigatedTo;
    let NovaApp;

    beforeEach(async () => {
        localStore = {};
        sessionStore = { perplexityAPIKey: 'session-key' };
        alerts = [];
        prompts = [];
        reloads = 0;
        navigatedTo = null;

        elements = new Map([
            ['nova-app', new FakeElement('div', 'nova-app')],
            ['resultsSection', new FakeElement('div', 'resultsSection')],
            ['loadingContainer', new FakeElement('div', 'loadingContainer')],
            ['collectionModal', new FakeElement('div', 'collectionModal')],
            ['collectionTitle', new FakeElement('h2', 'collectionTitle')],
            ['collectionContent', new FakeElement('div', 'collectionContent')],
            ['searchInput', new FakeElement('input', 'searchInput')],
            ['searchModeToggle', new FakeElement('button', 'searchModeToggle')],
            ['apiKeyInput', new FakeElement('input', 'apiKeyInput')],
            ['saveApiKeyBtn', new FakeElement('button', 'saveApiKeyBtn')]
        ]);

        globalThis.document = {
            addEventListener() {},
            createElement: tag => new FakeElement(tag),
            createTextNode: text => ({ textContent: String(text), children: [] }),
            getElementById: id => elements.get(id) || null,
            querySelector: () => null,
            querySelectorAll: () => [],
            body: new FakeElement('body')
        };

        globalThis.window = {
            location: {
                get href() {
                    return navigatedTo;
                },
                set href(val) {
                    navigatedTo = val;
                }
            }
        };
        globalThis.location = {
            reload: () => { reloads += 1; }
        };
        globalThis.alert = msg => alerts.push(msg);
        globalThis.prompt = () => prompts.shift();
        globalThis.confirm = () => true;

        globalThis.browser = {
            storage: {
                local: {
                    get: async keys => {
                        const out = {};
                        for (const k of keys) {
                            if (k in localStore) out[k] = localStore[k];
                        }
                        return out;
                    },
                    set: async values => {
                        Object.assign(localStore, values);
                    }
                },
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
            }
        };

        ({ NovaApp } = await import('../Shared (Extension)/Resources/newtab.js'));
    });

    function createBareApp() {
        const app = Object.create(NovaApp.prototype);
        app.searchHistory = [];
        app.isLoading = false;
        app.searchMode = 'smart';
        app.collections = [];
        app.favorites = [];
        app.frequentlyVisited = [];
        app.currentCollection = null;
        return app;
    }

    it('escapes HTML and attribute payloads in renderFavorites, renderFrequentlyVisited, and renderCollections', () => {
        const app = createBareApp();
        app.favorites = [{
            id: '1" onclick="alert(1)',
            title: '<img src=x onerror=alert(1)>',
            url: 'javascript:alert(1)',
            icon: '<script>xss()</script>'
        }];
        app.frequentlyVisited = [{
            url: 'javascript:alert(2)',
            title: '<svg onload=alert(2)>',
            visits: 5
        }];
        app.collections = [{
            id: 42,
            name: '<b onmouseover=alert(3)>Work</b>',
            icon: '<img src=x onerror=alert(3)>',
            count: 3
        }];

        const favHtml = app.renderFavorites();
        assert.equal(favHtml.includes('javascript:alert(1)'), false);
        assert.equal(favHtml.includes('<script>'), false);
        assert.equal(favHtml.includes('onclick="alert(1)"'), false);
        assert.ok(favHtml.includes('href="#"'));
        assert.ok(favHtml.includes('&lt;script&gt;xss()&lt;/script&gt;'));

        const visitedHtml = app.renderFrequentlyVisited();
        assert.equal(visitedHtml.includes('javascript:alert(2)'), false);
        assert.equal(visitedHtml.includes('onerror='), false);
        assert.equal(visitedHtml.includes('<svg'), false);
        assert.ok(visitedHtml.includes('&lt;svg onload=alert(2)&gt;'));

        const collectionsHtml = app.renderCollections();
        assert.equal(collectionsHtml.includes('<img src=x'), false);
        assert.ok(collectionsHtml.includes('&lt;img src=x onerror=alert(3)&gt;'));
        assert.ok(collectionsHtml.includes('&lt;b onmouseover=alert(3)&gt;Work&lt;/b&gt;'));
    });

    it('createSourceCardElement rejects unsafe URLs and sets rel="noopener noreferrer"', () => {
        const app = createBareApp();

        const unsafeCard = app.createSourceCardElement({
            url: 'javascript:alert(1)',
            title: 'Evil'
        });
        assert.equal(unsafeCard.href, '#');
        assert.equal(unsafeCard.target, '_blank');
        assert.equal(unsafeCard.rel, 'noopener noreferrer');

        const safeCard = app.createSourceCardElement({
            url: 'https://example.com/article',
            title: 'Example'
        });
        assert.equal(safeCard.href, 'https://example.com/article');
        assert.equal(safeCard.rel, 'noopener noreferrer');
    });

    it('manageCollections and showError render safely without inline onclick handlers', () => {
        const app = createBareApp();
        app.collections = [{
            id: 7,
            name: 'Docs',
            icon: '<img src=x onerror=alert(1)>',
            count: 2
        }];
        app.manageCollections();

        const content = elements.get('collectionContent');
        assert.equal(content.innerHTML, '');
        const text = collectText(content);
        assert.ok(text.includes('<img src=x onerror=alert(1)>'));
        assert.ok(text.includes('Docs'));

        app.showError('<script>alert(1)</script>');
        const resultsSection = elements.get('resultsSection');
        assert.equal(resultsSection.innerHTML, '');
        assert.ok(collectText(resultsSection).includes('<script>alert(1)</script>'));
        const buttons = findElements(resultsSection, el => el.tagName === 'BUTTON');
        assert.equal(buttons.length, 1);
        buttons[0].click();
        assert.equal(reloads, 1);
    });

    it('addNewFavorite rejects non-http(s) URLs and accepts valid https URLs', async () => {
        const app = createBareApp();
        const added = [];
        app.storage = {
            addFavorite: async fav => added.push(fav),
            getFavorites: async () => added
        };
        app.render = () => {};
        app.attachEventListeners = () => {};

        prompts.push('javascript:alert(1)');
        await app.addNewFavorite();
        assert.equal(added.length, 0);
        assert.equal(alerts.length, 1);

        prompts.push('  https://example.com/docs  ', 'Example Docs');
        await app.addNewFavorite();
        assert.equal(added.length, 1);
        assert.deepEqual(added[0], {
            url: 'https://example.com/docs',
            title: 'Example Docs'
        });
    });

    it('performSearch blocks unsafe navigation URLs', async () => {
        const app = createBareApp();
        app.search = {
            performSearch: async () => ({ type: 'navigate', url: 'javascript:alert(1)' })
        };
        app.saveToHistory = () => {};

        await app.performSearch('evil');
        assert.equal(navigatedTo, null);
        assert.ok(collectText(elements.get('resultsSection')).includes('Blocked unsafe navigation URL'));
    });

    it('performSearch records trimmed, de-duplicated history and forwards the trimmed query', async () => {
        const app = createBareApp();
        const seen = [];
        app.search = {
            performSearch: async query => { seen.push(query); return { type: 'ai', query }; }
        };
        app.performAISearch = async () => true;
        const saved = [];
        app.saveToHistory = query => saved.push(query);

        await app.performSearch('  hello world \n');
        assert.deepEqual(seen, ['hello world']);
        assert.deepEqual(saved, ['hello world']);
    });

    it('performSearch does not record history when no AI request was sent', async () => {
        const app = createBareApp();
        app.search = { performSearch: async query => ({ type: 'ai', query }) };
        app.getAPIKey = async () => undefined;
        let prompted = 0;
        app.showAPIKeyPrompt = () => { prompted += 1; };
        const saved = [];
        app.saveToHistory = query => saved.push(query);

        await app.performSearch('what is swift?');
        assert.equal(prompted, 1);
        assert.deepEqual(saved, []);
    });

    it('performSearch keeps a displayed answer when a follow-up persistence step fails', async () => {
        const app = createBareApp();
        app.currentCollection = 7;
        app.search = { performSearch: async query => ({ type: 'ai', query }) };
        app.performAISearch = async () => true;
        app.saveToHistory = () => {};
        app.storage = { addToCollection: async () => { throw new Error('quota exceeded'); } };
        let errors = 0;
        app.showError = () => { errors += 1; };

        await app.performSearch('what is swift?');
        assert.equal(errors, 0, 'a collection write failure must not replace the answer with an error card');
    });

    it('reads and writes perplexityAPIKey in browser.storage.session instead of local storage', async () => {
        localStore.perplexityAPIKey = 'stale-local-key';
        sessionStore.perplexityAPIKey = 'active-session-key';

        const app = createBareApp();
        app.storage = {
            getCollections: async () => [],
            getFavorites: async () => [],
            getFrequentlyVisited: async () => []
        };

        await app.loadData();
        assert.equal(app.apiKey, 'active-session-key');
        assert.equal(await app.getAPIKey(), 'active-session-key');

        elements.get('apiKeyInput').value = '  new-session-key  ';
        app.showAPIKeyPrompt();
        elements.get('saveApiKeyBtn').click();
        await new Promise(resolve => setTimeout(resolve, 0));

        assert.equal(sessionStore.perplexityAPIKey, 'new-session-key');
        assert.equal(localStore.perplexityAPIKey, 'stale-local-key');
        assert.equal(reloads, 1);
    });

    it('keeps Add/Manage controls when Favorites or Collections are empty and preserves persisted placeholder', () => {
        const app = createBareApp();
        app.searchMode = 'ai';
        app.favorites = [];
        app.collections = [];

        const favHtml = app.renderFavorites();
        assert.ok(favHtml.includes('id="addFavorite"'));
        assert.equal(favHtml.includes('id="editFavorites"'), false);

        const colHtml = app.renderCollections();
        assert.ok(colHtml.includes('id="addCollection"'));
        assert.ok(colHtml.includes('id="manageCollections"'));

        app.render();
        assert.ok(elements.get('nova-app').innerHTML.includes('placeholder="Ask AI anything..."'));
    });

    it('deleteCollection re-renders before refreshing Manage Collections so the modal remains open', async () => {
        const app = createBareApp();
        app.collections = [{ id: 1, name: 'Work', icon: '💼', count: 0, queries: [] }];
        app.storage = {
            deleteCollection: async () => {
                app.collections = [];
                return [];
            },
            getCollections: async () => []
        };
        const callOrder = [];
        app.render = () => callOrder.push('render');
        app.attachEventListeners = () => callOrder.push('attachEventListeners');
        const origManage = app.manageCollections.bind(app);
        app.manageCollections = () => {
            callOrder.push('manageCollections');
            origManage();
        };

        await app.deleteCollection(1);
        assert.deepEqual(callOrder, ['render', 'attachEventListeners', 'manageCollections']);
        assert.equal(elements.get('collectionModal').style.display, 'flex');
        assert.ok(collectText(elements.get('collectionContent')).includes('No collections yet.'));
    });
});
