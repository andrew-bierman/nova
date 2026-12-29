import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';

class FakeElement {
    constructor(tagName, id = '') {
        this.tagName = tagName.toUpperCase();
        this.id = id;
        this.className = '';
        this.textContent = '';
        this._innerHTML = '';
        this.value = '';
        this.placeholder = '';
        this.hidden = false;
        this.open = false;
        this.isConnected = true;
        this.isContentEditable = false;
        this.style = {};
        this.dataset = {};
        this.attributes = new Map();
        this.children = [];
        this.listeners = new Map();
        this.focused = false;
        this.selected = false;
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

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
        this[name] = String(value);
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : (this[name] ?? null);
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    dispatch(type, event = {}) {
        const evt = {
            currentTarget: this,
            target: this,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; },
            stopPropagation() {},
            ...event
        };
        for (const fn of this.listeners.get(type) || []) {
            fn(evt);
        }
        return evt;
    }

    focus() {
        this.focused = true;
        globalThis.document.activeElement = this;
    }

    select() {
        this.selected = true;
    }

    close() {
        this.open = false;
        this.dispatch('close');
    }

    contains(node) {
        if (node === this) return true;
        return this.children.some(child => typeof child.contains === 'function' && child.contains(node));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const matches = [];
        const walk = node => {
            for (const child of node.children || []) {
                if (matchesSelector(child, selector)) matches.push(child);
                walk(child);
            }
        };
        walk(this);
        return matches;
    }
}

function matchesSelector(el, selector) {
    if (!el || !el.tagName) return false;
    if (selector === 'span') return el.tagName === 'SPAN';
    if (selector === '.provider-badge-name') return el.className.split(/\s+/).includes('provider-badge-name');
    if (selector === '.provider-status-dot') return el.className.split(/\s+/).includes('provider-status-dot');
    if (selector === '.provider-option-state') return el.className.split(/\s+/).includes('provider-option-state');
    if (selector === '.provider-option[data-provider]') {
        return el.className.split(/\s+/).includes('provider-option') && Boolean(el.dataset.provider);
    }
    if (selector === '[role^="menuitem"]') {
        return String(el.getAttribute('role') || '').startsWith('menuitem');
    }
    return false;
}

function findElements(node, predicate, out = []) {
    if (!node) return out;
    if (predicate(node)) out.push(node);
    for (const child of node.children || []) {
        findElements(child, predicate, out);
    }
    return out;
}

function collectText(node) {
    if (!node) return '';
    let out = node.textContent || '';
    for (const child of node.children || []) {
        out += collectText(child);
    }
    return out;
}

describe('New Tab UX polish (Issue #111)', () => {
    let elements;
    let localStore;
    let sessionStore;
    let toasts;
    let reloads;
    let clipboardWrites;
    let clipboardError;
    let documentListeners;
    let NovaApp;

    function buildProviderElements() {
        const switcher = new FakeElement('div', 'providerSwitcher');
        const btn = new FakeElement('button', 'providerSwitcherBtn');
        const dot = new FakeElement('span');
        dot.className = 'provider-status-dot configured';
        dot.classList.add('configured');
        const nameSpan = new FakeElement('span');
        nameSpan.className = 'provider-badge-name';
        nameSpan.textContent = 'Perplexity';
        btn.appendChild(dot);
        btn.appendChild(nameSpan);
        btn.setAttribute('aria-expanded', 'false');

        const menu = new FakeElement('div', 'providerSwitcherMenu');
        menu.hidden = true;
        menu.setAttribute('role', 'menu');
        for (const id of ['perplexity', 'openai', 'anthropic', 'google', 'openrouter', 'custom']) {
            const opt = new FakeElement('button');
            opt.className = 'provider-option';
            opt.dataset.provider = id;
            opt.setAttribute('role', 'menuitemradio');
            opt.setAttribute('aria-checked', id === 'perplexity' ? 'true' : 'false');
            const state = new FakeElement('span');
            state.className = 'provider-option-state';
            opt.appendChild(state);
            menu.appendChild(opt);
        }
        const configureBtn = new FakeElement('button', 'configureProviderBtn');
        configureBtn.setAttribute('role', 'menuitem');
        menu.appendChild(configureBtn);

        switcher.appendChild(btn);
        switcher.appendChild(menu);
        return { switcher, btn, dot, nameSpan, menu, configureBtn };
    }

    beforeEach(async () => {
        localStore = {};
        sessionStore = {
            aiProvider: 'perplexity',
            perplexityAPIKey: 'pplx-key',
            providerConfigs: {
                perplexity: { apiKey: 'pplx-key', baseURL: '', model: 'sonar' },
                openai: { apiKey: 'sk-openai-key', baseURL: '', model: 'gpt-4o-mini' }
            }
        };
        toasts = [];
        reloads = 0;
        clipboardWrites = [];
        clipboardError = null;
        documentListeners = new Map();

        const modeToggle = new FakeElement('button', 'searchModeToggle');
        const modeSpan = new FakeElement('span');
        modeSpan.textContent = 'Smart';
        modeToggle.appendChild(modeSpan);

        const providerDom = buildProviderElements();
        const body = new FakeElement('body');

        elements = new Map([
            ['nova-app', new FakeElement('main', 'nova-app')],
            ['searchInput', new FakeElement('input', 'searchInput')],
            ['searchModeToggle', modeToggle],
            ['quickActions', new FakeElement('div', 'quickActions')],
            ['historyFilterContainer', new FakeElement('div', 'historyFilterContainer')],
            ['historyFilterInput', new FakeElement('input', 'historyFilterInput')],
            ['collectionsFilterInput', new FakeElement('input', 'collectionsFilterInput')],
            ['collectionsGrid', new FakeElement('div', 'collectionsGrid')],
            ['resultsSection', new FakeElement('section', 'resultsSection')],
            ['loadingContainer', new FakeElement('div', 'loadingContainer')],
            ['siteSections', new FakeElement('div', 'siteSections')],
            ['activeCollection', new FakeElement('div', 'activeCollection')],
            ['collectionModal', new FakeElement('dialog', 'collectionModal')],
            ['collectionTitle', new FakeElement('h2', 'collectionTitle')],
            ['collectionContent', new FakeElement('div', 'collectionContent')],
            ['shortcutsDialog', new FakeElement('dialog', 'shortcutsDialog')],
            ['closeShortcutsBtn', new FakeElement('button', 'closeShortcutsBtn')],
            ['shortcutsHelpBtn', new FakeElement('button', 'shortcutsHelpBtn')],
            ['editFavorites', new FakeElement('button', 'editFavorites')],
            ['apiKeyDialog', new FakeElement('dialog', 'apiKeyDialog')],
            ['apiKeyForm', new FakeElement('form', 'apiKeyForm')],
            ['apiKeyInput', new FakeElement('input', 'apiKeyInput')],
            ['skipApiKeyBtn', new FakeElement('button', 'skipApiKeyBtn')],
            ['providerSwitcher', providerDom.switcher],
            ['providerSwitcherBtn', providerDom.btn],
            ['providerSwitcherMenu', providerDom.menu],
            ['configureProviderBtn', providerDom.configureBtn]
        ]);

        globalThis.document = {
            activeElement: body,
            body,
            addEventListener(type, fn) {
                if (!documentListeners.has(type)) documentListeners.set(type, []);
                documentListeners.get(type).push(fn);
            },
            createElement: tag => new FakeElement(tag),
            createTextNode: text => ({ textContent: String(text), children: [] }),
            getElementById: id => elements.get(id) || null,
            querySelector: () => null,
            querySelectorAll: selector => {
                if (selector === 'dialog[open]') {
                    return [...elements.values()].filter(el => el.tagName === 'DIALOG' && el.open);
                }
                if (selector === '.provider-option[data-provider]') {
                    return providerDom.menu.querySelectorAll('.provider-option[data-provider]');
                }
                return [];
            }
        };

        globalThis.location = { reload: () => { reloads += 1; } };
        globalThis.keepFocus = draw => draw();
        globalThis.openDialog = dialog => { dialog.open = true; };
        globalThis.showToast = (message, options) => toasts.push({ message, ...options });
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: {
                clipboard: {
                    writeText: async text => {
                        if (clipboardError) throw clipboardError;
                        clipboardWrites.push(text);
                    }
                }
            }
        });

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
                    set: async values => Object.assign(localStore, values)
                },
                session: {
                    get: async keys => {
                        const out = {};
                        for (const k of keys) {
                            if (k in sessionStore) out[k] = sessionStore[k];
                        }
                        return out;
                    },
                    set: async values => Object.assign(sessionStore, values)
                }
            }
        };

        ({ NovaApp } = await import('../Shared (Extension)/Resources/newtab.js'));
    });

    function createApp() {
        const app = Object.create(NovaApp.prototype);
        app.searchHistory = [];
        app.isLoading = false;
        app.searchMode = 'smart';
        app.collections = [];
        app.favorites = [];
        app.frequentlyVisited = [];
        app.activeCollectionId = null;
        app.editingFavorites = false;
        app.activeProvider = 'perplexity';
        app.providerConfigs = {
            perplexity: { apiKey: 'pplx-key', baseURL: '', model: 'sonar' },
            openai: { apiKey: 'sk-openai-key', baseURL: '', model: 'gpt-4o-mini' }
        };
        app.apiKey = 'pplx-key';
        app.providerMenuOpen = false;
        app.historyFilter = '';
        app.collectionsFilter = '';
        app.lastResult = null;
        app.lastFocusBeforeShortcuts = null;
        app._globalListenersAttached = false;
        return app;
    }

    function keyEvent(props) {
        return {
            key: '',
            code: '',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            target: globalThis.document.body,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; },
            ...props
        };
    }

    it('keyboard shortcuts: "/" and Cmd/Ctrl+K focus search, ignoring "/" inside editable inputs', () => {
        const app = createApp();
        const searchInput = elements.get('searchInput');

        // "/" from body focuses search
        const slash = keyEvent({ key: '/' });
        app.handleGlobalKeydown(slash);
        assert.equal(slash.defaultPrevented, true);
        assert.equal(document.activeElement, searchInput);

        // "/" inside an input does NOT hijack typing
        const otherInput = new FakeElement('input', 'other');
        otherInput.focus();
        const slashInInput = keyEvent({ key: '/', target: otherInput });
        app.handleGlobalKeydown(slashInInput);
        assert.equal(slashInInput.defaultPrevented, false);
        assert.equal(document.activeElement, otherInput);

        // Cmd+K focuses and selects search even from another input
        const cmdK = keyEvent({ key: 'k', metaKey: true, target: otherInput });
        app.handleGlobalKeydown(cmdK);
        assert.equal(cmdK.defaultPrevented, true);
        assert.equal(document.activeElement, searchInput);
        assert.equal(searchInput.selected, true);

        // Ctrl+K also focuses search and closes an open provider switcher
        app.openProviderSwitcher();
        assert.equal(app.providerMenuOpen, true);
        searchInput.selected = false;
        const ctrlK = keyEvent({ key: 'K', ctrlKey: true });
        app.handleGlobalKeydown(ctrlK);
        assert.equal(ctrlK.defaultPrevented, true);
        assert.equal(app.providerMenuOpen, false);
        assert.equal(document.activeElement, searchInput);
        assert.equal(searchInput.selected, true);
    });

    it('keyboard shortcuts: Alt+1/2/3 switch Smart/AI/Web modes (including macOS Option codes) while preserving query', () => {
        const app = createApp();
        const searchInput = elements.get('searchInput');
        const toggle = elements.get('searchModeToggle');
        searchInput.value = 'swift actors vs locks';

        // Alt+2 -> AI (also test macOS Option+2 producing ™ with Digit2)
        const alt2 = keyEvent({ key: '™', code: 'Digit2', altKey: true, target: searchInput });
        app.handleGlobalKeydown(alt2);
        assert.equal(alt2.defaultPrevented, true);
        assert.equal(app.searchMode, 'ai');
        assert.equal(localStore.searchMode, 'ai');
        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        assert.equal(toggle.getAttribute('aria-label'), 'Search mode: AI');
        assert.equal(toggle.querySelector('span').textContent, 'AI');
        assert.equal(searchInput.placeholder, 'Ask AI anything...');
        assert.equal(searchInput.value, 'swift actors vs locks');

        // Alt+3 -> Web
        const alt3 = keyEvent({ key: '3', code: 'Digit3', altKey: true });
        app.handleGlobalKeydown(alt3);
        assert.equal(app.searchMode, 'web');
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(toggle.querySelector('span').textContent, 'Web');
        assert.equal(searchInput.placeholder, 'Search the web...');
        assert.equal(searchInput.value, 'swift actors vs locks');

        // Alt+1 -> Smart
        const alt1 = keyEvent({ key: '1', code: 'Digit1', altKey: true });
        app.handleGlobalKeydown(alt1);
        assert.equal(app.searchMode, 'smart');
        assert.equal(toggle.querySelector('span').textContent, 'Smart');
        assert.equal(searchInput.value, 'swift actors vs locks');
    });

    it('keyboard shortcuts: "?" opens shortcuts help dialog and Escape dismisses and restores focus', () => {
        const app = createApp();
        const helpBtn = elements.get('shortcutsHelpBtn');
        const shortcutsDialog = elements.get('shortcutsDialog');
        const searchInput = elements.get('searchInput');

        // "?" while typing in an input does NOT open shortcuts dialog
        const qInInput = keyEvent({ key: '?', target: searchInput });
        app.handleGlobalKeydown(qInInput);
        assert.equal(shortcutsDialog.open, false);

        // "?" from a non-editable focused button opens shortcuts dialog and remembers focus
        helpBtn.focus();
        const q = keyEvent({ key: '?', target: helpBtn });
        app.handleGlobalKeydown(q);
        assert.equal(q.defaultPrevented, true);
        assert.equal(shortcutsDialog.open, true);

        // Other shortcuts are suppressed while shortcuts dialog is open
        const alt2WhileOpen = keyEvent({ key: '2', altKey: true });
        app.handleGlobalKeydown(alt2WhileOpen);
        assert.equal(app.searchMode, 'smart');

        // Escape closes shortcuts dialog and restores focus to opener
        const esc = keyEvent({ key: 'Escape' });
        app.handleGlobalKeydown(esc);
        assert.equal(esc.defaultPrevented, true);
        assert.equal(shortcutsDialog.open, false);
        assert.equal(document.activeElement, helpBtn);
    });

    it('Escape dismisses provider menu, edit-favorites mode, filter text, and restores focus', () => {
        const app = createApp();
        const switcherBtn = elements.get('providerSwitcherBtn');
        const menu = elements.get('providerSwitcherMenu');

        // Provider menu dismiss restores focus to switcher button
        app.openProviderSwitcher();
        assert.equal(app.providerMenuOpen, true);
        assert.equal(menu.hidden, false);
        assert.equal(switcherBtn.getAttribute('aria-expanded'), 'true');

        const escMenu = keyEvent({ key: 'Escape' });
        app.handleGlobalKeydown(escMenu);
        assert.equal(escMenu.defaultPrevented, true);
        assert.equal(app.providerMenuOpen, false);
        assert.equal(menu.hidden, true);
        assert.equal(switcherBtn.getAttribute('aria-expanded'), 'false');
        assert.equal(document.activeElement, switcherBtn);

        // Edit favorites dismiss restores focus to editFavorites button
        app.editingFavorites = true;
        app.favorites = [{ id: 1, title: 'Docs', url: 'https://example.com' }];
        const escEdit = keyEvent({ key: 'Escape' });
        app.handleGlobalKeydown(escEdit);
        assert.equal(escEdit.defaultPrevented, true);
        assert.equal(app.editingFavorites, false);
        assert.equal(document.activeElement, elements.get('editFavorites'));

        // Active history filter clears on Escape when focused
        app.searchHistory = ['alpha', 'beta'];
        app.setHistoryFilter('alp');
        const historyInput = elements.get('historyFilterInput');
        const escFilter = keyEvent({ key: 'Escape', target: historyInput });
        app.handleGlobalKeydown(escFilter);
        assert.equal(escFilter.defaultPrevented, true);
        assert.equal(app.historyFilter, '');
        assert.equal(historyInput.value, '');

        // Escape does not intercept when another modal dialog (e.g. collectionModal) is open
        elements.get('collectionModal').open = true;
        const escModal = keyEvent({ key: 'Escape' });
        app.handleGlobalKeydown(escModal);
        assert.equal(escModal.defaultPrevented, false);
    });

    it('provider quick-switcher switches active provider in-place, updates ARIA state, and preserves in-progress query', async () => {
        const app = createApp();
        const searchInput = elements.get('searchInput');
        const switcherBtn = elements.get('providerSwitcherBtn');
        const menu = elements.get('providerSwitcherMenu');

        searchInput.value = 'compare Rust and Swift concurrency';
        app.openProviderSwitcher();
        assert.equal(switcherBtn.getAttribute('aria-expanded'), 'true');

        const switched = await app.selectProvider('openai');
        assert.equal(switched, true);
        assert.equal(app.activeProvider, 'openai');
        assert.equal(sessionStore.aiProvider, 'openai');
        assert.equal(app.apiKey, 'sk-openai-key');
        assert.equal(reloads, 0, 'provider quick-switch must not reload the page');
        assert.equal(searchInput.value, 'compare Rust and Swift concurrency');
        assert.equal(document.activeElement, searchInput);
        assert.equal(switcherBtn.getAttribute('aria-expanded'), 'false');
        assert.equal(switcherBtn.querySelector('.provider-badge-name').textContent, 'OpenAI');
        assert.match(switcherBtn.getAttribute('aria-label'), /AI provider: OpenAI \(ready\)/);
        assert.equal(
            menu.querySelectorAll('.provider-option[data-provider]').find(o => o.dataset.provider === 'openai').getAttribute('aria-checked'),
            'true'
        );
        assert.equal(toasts.at(-1).message, 'Switched AI provider to OpenAI');

        // Switching to an unconfigured provider gives an actionable toast and still preserves the query
        await app.selectProvider('anthropic');
        assert.equal(app.activeProvider, 'anthropic');
        assert.equal(searchInput.value, 'compare Rust and Swift concurrency');
        assert.match(toasts.at(-1).message, /add an API key/);
        assert.match(switcherBtn.getAttribute('aria-label'), /Anthropic \(needs API key\)/);

        // Unknown provider IDs are rejected
        assert.equal(await app.selectProvider('unknown-provider'), false);
        assert.equal(app.activeProvider, 'anthropic');
    });

    it('provider quick-switcher supports keyboard arrow/Home/End menu navigation', () => {
        const app = createApp();
        const menu = elements.get('providerSwitcherMenu');
        const items = menu.querySelectorAll('[role^="menuitem"]');

        app.openProviderSwitcher({ focusIndex: 0 });
        assert.equal(document.activeElement, items[0]);

        app.handleProviderMenuKeydown(keyEvent({ key: 'ArrowDown' }));
        assert.equal(document.activeElement, items[1]);

        app.handleProviderMenuKeydown(keyEvent({ key: 'End' }));
        assert.equal(document.activeElement, items.at(-1));

        app.handleProviderMenuKeydown(keyEvent({ key: 'Home' }));
        assert.equal(document.activeElement, items[0]);

        app.handleProviderMenuKeydown(keyEvent({ key: 'ArrowUp' }));
        assert.equal(document.activeElement, items.at(-1));
    });

    it('copy-as-Markdown formats query, answer, and safe citations and handles clipboard success/failure', async t => {
        t.mock.method(console, 'error', () => {});
        const app = createApp();
        const markdown = app.formatAnswerAsMarkdown(
            'What is WebKit?',
            '**WebKit** is a browser engine.',
            [
                'https://webkit.org/blog/',
                { title: 'Apple Docs', url: 'https://developer.apple.com/safari/' },
                { title: 'Bad Link', url: 'javascript:alert(1)' }
            ]
        );
        assert.equal(
            markdown,
            '## What is WebKit?\n\n**WebKit** is a browser engine.\n\n### Sources\n1. [webkit.org](https://webkit.org/blog/)\n2. [Apple Docs](https://developer.apple.com/safari/)'
        );

        app.displayResults('What is WebKit?', '**WebKit** is a browser engine.', ['https://webkit.org/']);
        const resultsSection = elements.get('resultsSection');
        const copyBtn = findElements(resultsSection, el => el.id === 'copyAnswerBtn')[0];
        assert.ok(copyBtn, 'Copy Markdown button should be rendered in result header');
        // The accessible name must contain the visible text, so no overriding label
        assert.equal(copyBtn.textContent, 'Copy Markdown');
        assert.ok(!copyBtn.getAttribute('aria-label'));

        const ok = await app.copyAnswerAsMarkdown('What is WebKit?', '**WebKit** is a browser engine.', ['https://webkit.org/'], copyBtn);
        assert.equal(ok, true);
        assert.equal(clipboardWrites.length, 1);
        assert.match(clipboardWrites[0], /^## What is WebKit\?/);
        assert.equal(copyBtn.textContent, 'Copied');
        assert.equal(toasts.at(-1).message, 'Copied answer as Markdown');

        clipboardError = new Error('Permission denied');
        const failed = await app.copyAnswerAsMarkdown('Q', 'A', [], copyBtn);
        assert.equal(failed, false);
        assert.equal(toasts.at(-1).message, 'Could not copy answer');
    });

    it('history filtering searches all stored entries and handles empty matches cleanly', () => {
        const app = createApp();
        app.searchHistory = [
            'swift concurrency',
            'weather forecast',
            'rust borrowing',
            'safari extensions',
            'webkit reduced motion'
        ];

        // Without a filter, shows top 4
        assert.equal(app.getVisibleQuickActions().items.length, 4);

        // Filtering finds items beyond the first 4
        app.setHistoryFilter('webkit');
        assert.deepEqual(app.getVisibleQuickActions().items, ['webkit reduced motion']);
        assert.ok(elements.get('quickActions').innerHTML.includes('data-query="webkit reduced motion"'));

        // Empty filter match shows accessible status message
        app.setHistoryFilter('nonexistent-topic');
        assert.equal(app.getVisibleQuickActions().filteredEmpty, true);
        assert.ok(elements.get('quickActions').innerHTML.includes('No matching recent searches.'));

        // Clearing restores default top 4
        app.setHistoryFilter('');
        assert.equal(app.getVisibleQuickActions().items.length, 4);
    });

    it('collection filtering matches by collection name or saved query text and works inside openCollection', () => {
        const app = createApp();
        app.collections = [
            {
                id: 1,
                name: 'Research',
                icon: '🔬',
                count: 2,
                queries: [
                    { text: 'tide tables', timestamp: '2026-01-01T00:00:00Z' },
                    { text: 'sail shapes', timestamp: '2026-01-02T00:00:00Z' }
                ]
            },
            {
                id: 2,
                name: 'Recipes',
                icon: '🍳',
                count: 1,
                queries: [{ text: 'sourdough starter', timestamp: '2026-01-03T00:00:00Z' }]
            }
        ];

        app.setCollectionsFilter('sourdough');
        assert.deepEqual(app.getFilteredCollections().map(c => c.id), [2]);
        assert.ok(elements.get('collectionsGrid').innerHTML.includes('Recipes'));
        assert.equal(elements.get('collectionsGrid').innerHTML.includes('Research'), false);
        assert.ok(elements.get('collectionsGrid').innerHTML.includes('id="addCollection"'));

        app.setCollectionsFilter('does-not-exist');
        assert.deepEqual(app.getFilteredCollections(), []);
        assert.ok(elements.get('collectionsGrid').innerHTML.includes('No matching collections.'));

        // Filtering saved queries inside an open collection modal
        app.openCollection(1);
        const content = elements.get('collectionContent');
        const queryFilter = findElements(content, el => el.id === 'collectionQueryFilter')[0];
        assert.ok(queryFilter, 'collection modal with multiple queries should render a filter input');
        assert.ok(collectText(content).includes('tide tables'));
        assert.ok(collectText(content).includes('sail shapes'));

        queryFilter.value = 'sail';
        queryFilter.dispatch('input', { target: queryFilter });
        assert.equal(collectText(content).includes('tide tables'), false);
        assert.ok(collectText(content).includes('sail shapes'));
    });

    it('newtab markup and CSS provide ARIA landmarks, skip link, reduced-motion, and content-visibility polish', () => {
        const html = readFileSync(new URL('../Shared (Extension)/Resources/newtab.html', import.meta.url), 'utf8');
        const css = readFileSync(new URL('../Shared (Extension)/Resources/newtab.css', import.meta.url), 'utf8');

        assert.match(html, /class="skip-link"[^>]*href="#searchInput"|href="#searchInput"[^>]*class="skip-link"/);
        assert.match(html, /<main id="nova-app"/);
        assert.match(html, /<dialog id="shortcutsDialog"[^>]*aria-labelledby="shortcutsTitle"/);

        assert.match(css, /\.skip-link/);
        assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
        assert.match(css, /content-visibility:\s*auto/);
        assert.match(css, /contain-intrinsic-size:/);

        const app = createApp();
        app.favorites = [{ id: 1, title: 'Docs', url: 'https://example.com' }];
        app.frequentlyVisited = [{ title: 'Docs', url: 'https://example.com', visits: 3 }];
        app.collections = [{ id: 1, name: 'Work', icon: '💼', count: 0, queries: [] }];
        app.render();
        const rendered = elements.get('nova-app').innerHTML;

        assert.match(rendered, /<nav class="newtab-toolbar" aria-label="/);
        assert.match(rendered, /role="search"/);
        assert.match(rendered, /id="providerSwitcherBtn"[^>]*aria-expanded="false"/);
        assert.match(rendered, /id="searchModeToggle"[^>]*aria-pressed="false"/);
        assert.match(rendered, /id="resultsSection"[^>]*aria-live="polite"/);

        assert.match(app.renderFavorites(), /aria-labelledby="favoritesHeading"/);
        assert.match(app.renderFavorites(), /id="editFavorites"[^>]*aria-pressed="false"/);
        assert.match(app.renderFrequentlyVisited(), /aria-labelledby="frequentlyVisitedHeading"/);
        assert.match(app.renderCollections(), /aria-labelledby="collectionsHeading"/);
    });
});
