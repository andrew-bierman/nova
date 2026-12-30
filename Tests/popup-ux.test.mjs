import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rendererPath = resolve(__dirname, '../Shared (Extension)/Resources/markdown-renderer.js');
const popupPath = resolve(__dirname, '../Shared (Extension)/Resources/popup.js');
const popupHtmlPath = resolve(__dirname, '../Shared (Extension)/Resources/popup.html');
const popupCssPath = resolve(__dirname, '../Shared (Extension)/Resources/popup.css');

const rendererSource = readFileSync(rendererPath, 'utf8');
const popupSource = readFileSync(popupPath, 'utf8');
const popupHtmlSource = readFileSync(popupHtmlPath, 'utf8');
const popupCssSource = readFileSync(popupCssPath, 'utf8');

function createDomNode(tagName, id = '', overrides = {}) {
    const listeners = new Map();
    const classes = new Set();
    const attributes = new Map();
    const children = [];
    let textValue = '';

    const node = {
        tagName: tagName.toUpperCase(),
        id,
        type: '',
        value: '',
        title: '',
        href: '',
        placeholder: '',
        className: '',
        disabled: false,
        checked: false,
        open: false,
        focused: false,
        style: {},
        children,
        listeners,
        attributes,
        get textContent() {
            return textValue;
        },
        set textContent(next) {
            textValue = String(next ?? '');
            children.length = 0;
        },
        innerHTML: '',
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            contains: c => classes.has(c)
        },
        addEventListener(type, fn) {
            const list = listeners.get(type) ?? [];
            list.push(fn);
            listeners.set(type, list);
        },
        dispatch(type, event = {}) {
            const list = listeners.get(type) ?? [];
            const evt = { target: node, currentTarget: node, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
            for (const fn of list) fn(evt);
            return evt;
        },
        click() {
            return this.dispatch('click');
        },
        focus() {
            this.focused = true;
        },
        close() {
            this.open = false;
        },
        setAttribute(name, value) {
            attributes.set(name, String(value));
            this[name] = String(value);
        },
        getAttribute(name) {
            return attributes.has(name) ? attributes.get(name) : null;
        },
        appendChild(child) {
            if (child && child.isFragment) {
                for (const item of child.children) children.push(item);
            } else {
                children.push(child);
            }
            return child;
        },
        querySelector(selector) {
            if (selector === 'span' || selector === 'p') {
                return children.find(c => c.tagName === selector.toUpperCase()) || null;
            }
            if (selector.startsWith('.')) {
                const cls = selector.slice(1);
                return children.find(c => String(c.className).split(/\s+/).includes(cls)) || null;
            }
            return null;
        },
        ...overrides
    };
    return node;
}

function createPopupUxHarness(options = {}) {
    const loadingP = createDomNode('p', 'loadingP');
    const loadingState = createDomNode('div', 'loadingState', { style: { display: 'none' } });
    loadingState.appendChild(loadingP);

    const saveSpan = createDomNode('span', 'saveSpan');
    saveSpan.textContent = 'Save Summary';
    const saveSummaryBtn = createDomNode('button', 'saveSummaryBtn');
    saveSummaryBtn.appendChild(saveSpan);

    const copyMdSpan = createDomNode('span', 'copyMdSpan');
    copyMdSpan.textContent = 'Markdown';
    const copyMarkdownBtn = createDomNode('button', 'copyMarkdownBtn');
    copyMarkdownBtn.appendChild(copyMdSpan);

    const copySpan = createDomNode('span', 'copySpan');
    copySpan.textContent = 'Copy';
    const copyBtn = createDomNode('button', 'copyBtn');
    copyBtn.appendChild(copySpan);

    const exportSpan = createDomNode('span', 'exportSpan');
    exportSpan.textContent = 'Export';
    const exportSummariesBtn = createDomNode('button', 'exportSummariesBtn');
    exportSummariesBtn.appendChild(exportSpan);

    const elements = new Map([
        ['activeProviderBadge', createDomNode('button', 'activeProviderBadge')],
        ['summarizeBtn', createDomNode('button', 'summarizeBtn')],
        ['buttonText', createDomNode('span', 'buttonText')],
        ['aiQuery', createDomNode('textarea', 'aiQuery')],
        ['includePage', createDomNode('input', 'includePage')],
        ['includePageControl', createDomNode('label', 'includePageControl')],
        ['sharingNote', createDomNode('p', 'sharingNote')],
        ['loadingState', loadingState],
        ['summaryContainer', createDomNode('div', 'summaryContainer', { style: { display: 'none' } })],
        ['summaryMeta', createDomNode('p', 'summaryMeta')],
        ['summaryText', createDomNode('div', 'summaryText')],
        ['saveSummaryBtn', saveSummaryBtn],
        ['copyMarkdownBtn', copyMarkdownBtn],
        ['copyBtn', copyBtn],
        ['errorContainer', createDomNode('div', 'errorContainer', { style: { display: 'none' } })],
        ['errorMessage', createDomNode('p', 'errorMessage')],
        ['pageTitle', createDomNode('h2', 'pageTitle')],
        ['pageUrl', createDomNode('p', 'pageUrl')],
        ['settingsBtn', createDomNode('button', 'settingsBtn')],
        ['settingsModal', createDomNode('dialog', 'settingsModal')],
        ['closeSettings', createDomNode('button', 'closeSettings')],
        ['aiProvider', createDomNode('select', 'aiProvider', { value: 'perplexity' })],
        ['apiKeyLabel', createDomNode('label', 'apiKeyLabel')],
        ['apiKey', createDomNode('input', 'apiKey', { type: 'password' })],
        ['customBaseUrlGroup', createDomNode('div', 'customBaseUrlGroup')],
        ['providerBaseURL', createDomNode('input', 'providerBaseURL')],
        ['providerModel', createDomNode('input', 'providerModel')],
        ['modelPresets', createDomNode('div', 'modelPresets')],
        ['providerHelpLink', createDomNode('a', 'providerHelpLink')],
        ['settingsMessage', createDomNode('p', 'settingsMessage')],
        ['saveApiKey', createDomNode('button', 'saveApiKey')],
        ['testConnectionBtn', createDomNode('button', 'testConnectionBtn')],
        ['connectionStatus', createDomNode('p', 'connectionStatus')],
        ['toggleApiKey', createDomNode('button', 'toggleApiKey')],
        ['clearHistory', createDomNode('button', 'clearHistory')],
        ['newTabStatus', createDomNode('span', 'newTabStatus')],
        ['enableNewTab', createDomNode('button', 'enableNewTab')],
        ['savedSummariesCount', createDomNode('span', 'savedSummariesCount')],
        ['savedSummariesSearchWrap', createDomNode('div', 'savedSummariesSearchWrap')],
        ['savedSummariesFilter', createDomNode('input', 'savedSummariesFilter')],
        ['clearSummariesFilter', createDomNode('button', 'clearSummariesFilter')],
        ['exportSummariesBtn', exportSummariesBtn],
        ['savedSummariesEmpty', createDomNode('p', 'savedSummariesEmpty')],
        ['savedSummariesList', createDomNode('ul', 'savedSummariesList')],
        ['popupLiveStatus', createDomNode('div', 'popupLiveStatus')]
    ]);

    const runtimeMessages = [];
    const clipboardWrites = [];
    const timers = [];

    const browser = {
        tabs: {
            query: async () => [{ id: 1, title: 'Swift Concurrency', url: 'https://swift.org/concurrency' }],
            sendMessage: async () => ({ content: 'Swift actors isolate mutable state.' })
        },
        runtime: {
            sendMessage: options.sendMessage || (async msg => {
                runtimeMessages.push(structuredClone(msg));
                if (msg.action === 'getProviderConfig') {
                    return options.providerConfig || {
                        provider: 'anthropic',
                        apiKey: 'sk-ant-test',
                        baseURL: '',
                        model: 'claude-sonnet-5-6',
                        providerConfigs: {
                            anthropic: { apiKey: 'sk-ant-test', baseURL: '', model: 'claude-sonnet-5-6' },
                            openai: { apiKey: 'sk-openai-test', baseURL: '', model: 'gpt-4o' }
                        }
                    };
                }
                if (msg.action === 'testProviderConnection') {
                    return options.connectionResponse || {
                        ok: true,
                        success: true,
                        provider: msg.provider,
                        model: msg.model || 'claude-sonnet-5-6',
                        latencyMs: 142
                    };
                }
                if (msg.action === 'saveAPIKey') return { success: true };
                if (msg.action === 'getSummaries') return { summaries: options.summaries || [] };
                if (msg.action === 'askAI') return { answer: 'Actors prevent data races.' };
                if (msg.action === 'checkNewTabStatus') return { enabled: true };
                return {};
            })
        },
        storage: { local: { remove: async () => {} } }
    };

    const document = {
        addEventListener() {},
        getElementById: id => elements.get(id) || null,
        createElement: tag => createDomNode(tag),
        createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } })
    };

    const context = vm.createContext({
        document,
        browser,
        URL,
        console: { log() {}, error() {}, warn() {} },
        openDialog(dialog) { dialog.open = true; },
        showToast() {},
        askForm: async () => ({}),
        setTimeout: (fn, ms) => {
            timers.push({ fn, ms });
            return timers.length;
        },
        clearTimeout() {},
        navigator: {
            clipboard: {
                writeText: async text => { clipboardWrites.push(text); }
            }
        }
    });

    vm.runInContext(rendererSource, context, { filename: rendererPath });
    vm.runInContext(popupSource, context, { filename: popupPath });

    return { context, elements, runtimeMessages, clipboardWrites, timers };
}

describe('popup.js multi-provider presets, connection check, search/export, and keyboard a11y', () => {
    it('loads active provider badge, dynamic sharing note, and clickable model preset chips', async () => {
        const { context, elements } = createPopupUxHarness();
        context.setupEventListeners();
        await context.loadAPIKey();

        assert.equal(elements.get('activeProviderBadge').textContent, 'Anthropic · claude-sonnet-5-6');
        assert.match(elements.get('sharingNote').textContent, /Anthropic/);

        const presetChips = elements.get('modelPresets').children;
        assert.ok(presetChips.length >= 3);
        const sonnetChip = presetChips.find(chip => chip.textContent === 'Claude Sonnet 5.6');
        assert.equal(sonnetChip.getAttribute('aria-pressed'), 'true');

        const haikuChip = presetChips.find(chip => chip.textContent === 'Claude Haiku 5.5');
        haikuChip.click();
        assert.equal(elements.get('providerModel').value, 'claude-haiku-5-5');
        const updatedHaiku = elements.get('modelPresets').children.find(chip => chip.textContent === 'Claude Haiku 5.5');
        assert.equal(updatedHaiku.getAttribute('aria-pressed'), 'true');

        // Switching provider to OpenAI renders OpenAI presets and hydrates cached values
        elements.get('aiProvider').value = 'openai';
        context.updateProviderUI('openai', true);
        assert.equal(elements.get('providerModel').value, 'gpt-4o');
        assert.ok(elements.get('modelPresets').children.some(chip => chip.textContent === 'GPT-4o'));
    });

    it('runs inline provider connection check with accessible ok and error feedback', async () => {
        const okHarness = createPopupUxHarness();
        okHarness.context.setupEventListeners();
        await okHarness.context.loadAPIKey();

        await okHarness.context.testProviderConnection();
        const statusEl = okHarness.elements.get('connectionStatus');
        assert.match(statusEl.textContent, /Connected to Anthropic \(claude-sonnet-5-6\) in 142ms/);
        assert.equal(statusEl.classList.contains('status-ok'), true);
        assert.equal(okHarness.elements.get('testConnectionBtn').disabled, false);

        const failHarness = createPopupUxHarness({
            connectionResponse: { ok: false, error: 'Invalid or expired API key (401)' }
        });
        failHarness.context.setupEventListeners();
        await failHarness.context.loadAPIKey();
        await failHarness.context.testProviderConnection();
        assert.equal(failHarness.elements.get('connectionStatus').textContent, 'Invalid or expired API key (401)');
        assert.equal(failHarness.elements.get('connectionStatus').classList.contains('status-error'), true);
    });

    it('filters saved summaries live, shows reading-time metadata, and exports/copies Markdown', async () => {
        const summaries = [
            {
                id: 'sum-1',
                title: 'Swift Actors Guide',
                url: 'https://swift.org/actors',
                summary: 'Actors isolate state cleanly.',
                createdAt: '2026-12-29T10:00:00.000Z'
            },
            {
                id: 'sum-2',
                title: 'WebKit CSS Guide',
                url: 'https://webkit.org/css',
                summary: 'Forced colors and high contrast tokens.',
                createdAt: '2026-12-29T11:00:00.000Z'
            }
        ];
        const { context, elements, clipboardWrites } = createPopupUxHarness({ summaries });
        context.setupEventListeners();
        await context.loadSavedSummaries();

        assert.equal(elements.get('savedSummariesCount').textContent, '2');
        assert.equal(elements.get('savedSummariesList').children.length, 2);
        assert.match(
            elements.get('savedSummariesList').children[0].querySelector('.saved-summary-open').querySelector('.saved-summary-url').textContent,
            /swift\.org · 1 min read/
        );

        // Filter to WebKit only
        const filterInput = elements.get('savedSummariesFilter');
        filterInput.value = 'webkit';
        filterInput.dispatch('input');
        assert.equal(elements.get('savedSummariesCount').textContent, '1 / 2');
        assert.equal(elements.get('savedSummariesList').children.length, 1);

        // Export filtered summaries copies Markdown
        await context.exportSavedSummaries();
        assert.equal(clipboardWrites.length, 1);
        assert.match(clipboardWrites[0], /^# WebKit CSS Guide/);
        assert.doesNotMatch(clipboardWrites[0], /Swift Actors Guide/);

        // No match shows empty-filter message
        filterInput.value = 'nonexistent';
        filterInput.dispatch('input');
        assert.equal(elements.get('savedSummariesEmpty').textContent, 'No matching summaries.');
        assert.equal(elements.get('savedSummariesEmpty').style.display, 'block');

        // Reopen summary and copy as Markdown
        await context.reopenSavedSummary('sum-1');
        assert.match(elements.get('summaryMeta').textContent, /Swift Actors Guide · swift\.org · 1 min read/);
        await context.copySummaryAsMarkdown();
        assert.equal(clipboardWrites.length, 2);
        assert.match(clipboardWrites[1], /^# Swift Actors Guide/);
        assert.match(clipboardWrites[1], /Actors isolate state cleanly\./);
    });

    it('supports Cmd/Ctrl+Enter submission and Escape closing Settings with focus return', async () => {
        const { context, elements, runtimeMessages } = createPopupUxHarness();
        context.setupEventListeners();

        const queryEl = elements.get('aiQuery');
        queryEl.value = 'Explain this page';
        const evt = queryEl.dispatch('keydown', { key: 'Enter', metaKey: true });
        assert.equal(evt.defaultPrevented, true);
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(runtimeMessages.some(m => m.action === 'askAI'));

        context.showSettings();
        assert.equal(elements.get('settingsModal').open, true);
        const escEvt = elements.get('settingsModal').dispatch('keydown', { key: 'Escape' });
        assert.equal(escEvt.defaultPrevented, true);
        assert.equal(elements.get('settingsModal').open, false);
        assert.equal(elements.get('settingsBtn').focused, true);
    });

    it('popup.html and popup.css include aria-live regions and prefers-reduced-motion compliance', () => {
        assert.match(popupHtmlSource, /id="activeProviderBadge"/);
        assert.match(popupHtmlSource, /id="modelPresets"/);
        assert.match(popupHtmlSource, /id="testConnectionBtn"/);
        assert.match(popupHtmlSource, /id="connectionStatus"[^>]*aria-live="polite"/);
        assert.match(popupHtmlSource, /id="popupLiveStatus"[^>]*aria-live="polite"/);
        assert.match(popupCssSource, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    });
});
