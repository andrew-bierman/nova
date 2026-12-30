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
const popupHtml = readFileSync(popupHtmlPath, 'utf8');
const popupCss = readFileSync(popupCssPath, 'utf8');

function createNode(tag, id = '', overrides = {}) {
    const listeners = new Map();
    const classes = new Set();
    const children = [];
    const attrs = new Map();
    let textValue = '';

    const node = {
        tagName: tag.toUpperCase(),
        id,
        type: '',
        value: '',
        href: '',
        download: '',
        title: '',
        placeholder: '',
        checked: false,
        disabled: false,
        open: false,
        focused: false,
        clicked: false,
        removed: false,
        innerHTML: '',
        className: '',
        style: {},
        children,
        get textContent() {
            return textValue;
        },
        set textContent(next) {
            textValue = String(next ?? '');
            children.length = 0;
        },
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            contains: c => classes.has(c)
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatch(type, event = {}) {
            for (const fn of listeners.get(type) || []) {
                fn({ target: node, ...event });
            }
        },
        click() {
            node.clicked = true;
            node.dispatch('click');
        },
        close() {
            node.open = false;
            node.dispatch('close');
        },
        focus() {
            node.focused = true;
        },
        remove() {
            node.removed = true;
        },
        setAttribute(name, value) {
            attrs.set(name, String(value));
            node[name] = String(value);
        },
        getAttribute(name) {
            return attrs.has(name) ? attrs.get(name) : null;
        },
        appendChild(child) {
            children.push(child);
            return child;
        },
        querySelector(selector) {
            if (selector === 'span' || selector === 'p') {
                return children.find(c => c.tagName === selector.toUpperCase()) || null;
            }
            if (selector.startsWith('.')) {
                const cls = selector.slice(1);
                return children.find(c => c.className.split(' ').includes(cls)) || null;
            }
            return null;
        },
        ...overrides
    };
    return node;
}

function loadPopupUxHarness(options = {}) {
    const loadingP = createNode('p', 'loadingP');
    const loadingState = createNode('div', 'loadingState', { style: { display: 'none' } });
    loadingState.appendChild(loadingP);

    const copySpan = createNode('span', 'copySpan');
    copySpan.textContent = 'Copy';
    const copyBtn = createNode('button', 'copyBtn');
    copyBtn.appendChild(copySpan);

    const copyMdSpan = createNode('span', 'copyMdSpan');
    copyMdSpan.textContent = 'Copy MD';
    const copyMarkdownBtn = createNode('button', 'copyMarkdownBtn');
    copyMarkdownBtn.appendChild(copyMdSpan);

    const saveSpan = createNode('span', 'saveSpan');
    saveSpan.textContent = 'Save Summary';
    const saveSummaryBtn = createNode('button', 'saveSummaryBtn');
    saveSummaryBtn.appendChild(saveSpan);

    const providerBadgeText = createNode('span', 'providerBadgeText');
    providerBadgeText.textContent = 'Perplexity · sonar';
    const providerBadge = createNode('button', 'providerBadge');
    providerBadge.appendChild(providerBadgeText);

    const elements = new Map([
        ['popupStatus', createNode('div', 'popupStatus')],
        ['providerBadge', providerBadge],
        ['providerBadgeText', providerBadgeText],
        ['summarizeBtn', createNode('button', 'summarizeBtn')],
        ['buttonText', createNode('span', 'buttonText')],
        ['aiQuery', createNode('textarea', 'aiQuery')],
        ['includePage', createNode('input', 'includePage')],
        ['includePageControl', createNode('label', 'includePageControl')],
        ['sharingNote', createNode('p', 'sharingNote')],
        ['loadingState', loadingState],
        ['summaryContainer', createNode('div', 'summaryContainer', { style: { display: 'none' } })],
        ['summaryMeta', createNode('p', 'summaryMeta', { style: { display: 'none' } })],
        ['summaryText', createNode('div', 'summaryText')],
        ['saveSummaryBtn', saveSummaryBtn],
        ['copyBtn', copyBtn],
        ['copyMarkdownBtn', copyMarkdownBtn],
        ['exportMarkdownBtn', createNode('button', 'exportMarkdownBtn')],
        ['exportAllSummariesBtn', createNode('button', 'exportAllSummariesBtn', { style: { display: 'none' } })],
        ['errorContainer', createNode('div', 'errorContainer', { style: { display: 'none' } })],
        ['errorMessage', createNode('p', 'errorMessage')],
        ['pageTitle', createNode('h2', 'pageTitle')],
        ['pageUrl', createNode('p', 'pageUrl')],
        ['settingsBtn', createNode('button', 'settingsBtn')],
        ['settingsModal', createNode('dialog', 'settingsModal')],
        ['closeSettings', createNode('button', 'closeSettings')],
        ['aiProvider', createNode('select', 'aiProvider', { value: 'perplexity' })],
        ['apiKeyLabel', createNode('label', 'apiKeyLabel')],
        ['apiKey', createNode('input', 'apiKey', { type: 'password' })],
        ['customBaseUrlGroup', createNode('div', 'customBaseUrlGroup', { style: { display: 'none' } })],
        ['providerBaseURL', createNode('input', 'providerBaseURL')],
        ['providerModel', createNode('input', 'providerModel')],
        ['modelPresetsGroup', createNode('div', 'modelPresetsGroup')],
        ['providerHelpLink', createNode('a', 'providerHelpLink')],
        ['saveApiKey', createNode('button', 'saveApiKey')],
        ['testConnectionBtn', createNode('button', 'testConnectionBtn')],
        ['connectionStatus', createNode('p', 'connectionStatus')],
        ['settingsMessage', createNode('p', 'settingsMessage')],
        ['toggleApiKey', createNode('button', 'toggleApiKey')],
        ['clearHistory', createNode('button', 'clearHistory')],
        ['newTabStatus', createNode('span', 'newTabStatus')],
        ['enableNewTab', createNode('button', 'enableNewTab')],
        ['savedSummariesCount', createNode('span', 'savedSummariesCount')],
        ['savedSummariesFilterWrap', createNode('div', 'savedSummariesFilterWrap', { style: { display: 'none' } })],
        ['savedSummariesSearch', createNode('input', 'savedSummariesSearch')],
        ['savedSummariesEmpty', createNode('p', 'savedSummariesEmpty')],
        ['savedSummariesList', createNode('ul', 'savedSummariesList', { style: { display: 'none' } })]
    ]);
    elements.get('saveApiKey').textContent = 'Save Key';
    elements.get('testConnectionBtn').textContent = 'Test Connection';
    elements.get('buttonText').textContent = 'Summarize Page';

    const docListeners = new Map();
    const runtimeMessages = [];
    const clipboardWrites = [];
    const downloads = [];
    const timers = [];
    const createdNodes = [];
    const body = createNode('body', 'body');

    const document = {
        body,
        activeElement: elements.get('settingsBtn'),
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        dispatchKeydown(event) {
            for (const fn of docListeners.get('keydown') || []) {
                fn(event);
            }
        },
        getElementById: id => elements.get(id) || null,
        createElement: tag => {
            const node = createNode(tag);
            createdNodes.push(node);
            return node;
        },
        querySelectorAll: () => []
    };

    const FakeURL = class extends URL {};
    FakeURL.createObjectURL = blob => {
        downloads.push({ blob, url: `blob:nova-${downloads.length + 1}` });
        return `blob:nova-${downloads.length}`;
    };
    FakeURL.revokeObjectURL = () => {};

    const browser = {
        tabs: {
            query: async () => [{ id: 7, title: 'Nova Architecture', url: 'https://docs.example.com/nova' }],
            sendMessage: async () => ({ content: 'Detailed architecture text for summarization.' })
        },
        runtime: {
            sendMessage: options.runtimeSendMessage || (async msg => {
                runtimeMessages.push({ ...msg });
                if (msg.action === 'getProviderConfig') {
                    return options.providerConfig || {
                        provider: 'openai',
                        apiKey: 'sk-openai-12345',
                        baseURL: '',
                        model: 'gpt-4o',
                        providerConfigs: {
                            openai: { apiKey: 'sk-openai-12345', baseURL: '', model: 'gpt-4o' },
                            anthropic: { apiKey: 'sk-ant-99999', baseURL: '', model: 'claude-3-7-sonnet-latest' }
                        }
                    };
                }
                if (msg.action === 'saveAPIKey') return { success: true };
                if (msg.action === 'testProviderConnection') {
                    return options.connectionResponse || {
                        ok: true,
                        success: true,
                        provider: msg.provider,
                        model: msg.model || 'gpt-4o',
                        latencyMs: 42
                    };
                }
                if (msg.action === 'getSummaries') {
                    return { summaries: options.summaries || [] };
                }
                if (msg.action === 'askAI') {
                    return { answer: '## Overview\n\nNova supports **six** AI providers with caching and retries.' };
                }
                if (msg.action === 'checkNewTabStatus') return { enabled: true };
                return {};
            })
        },
        storage: { local: { remove: async () => {} } }
    };

    const context = vm.createContext({
        document,
        browser,
        URL: FakeURL,
        Blob: class FakeBlob {
            constructor(parts, opts) {
                this.parts = parts;
                this.type = opts?.type || '';
            }
        },
        console: { log() {}, error() {}, warn() {} },
        openDialog: dialog => { dialog.open = true; },
        showToast() {},
        askForm: async () => ({}),
        setTimeout: (fn, ms) => {
            timers.push({ fn, ms });
            return timers.length;
        },
        clearTimeout() {},
        navigator: {
            clipboard: {
                writeText: async text => {
                    clipboardWrites.push(text);
                }
            }
        }
    });

    vm.runInContext(rendererSource, context, { filename: rendererPath });
    vm.runInContext(popupSource, context, { filename: popupPath });

    return { context, elements, document, runtimeMessages, clipboardWrites, downloads, createdNodes, timers };
}

describe('popup UX: model presets, provider badge, connection check, search/export, and keyboard a11y', () => {
    it('renders curated model preset chips per provider and updates model input and header badge', async () => {
        const { context, elements } = loadPopupUxHarness();
        context.setupEventListeners();
        await context.loadAPIKey();

        // Active provider badge reflects loaded OpenAI gpt-4o config
        assert.equal(elements.get('providerBadgeText').textContent, 'OpenAI · gpt-4o');
        assert.equal(elements.get('providerBadge').getAttribute('aria-label'), 'Active AI provider: OpenAI · gpt-4o');
        assert.match(elements.get('sharingNote').textContent, /to OpenAI\./);

        // Curated presets rendered for OpenAI with gpt-4o active
        const presetsGroup = elements.get('modelPresetsGroup');
        assert.ok(presetsGroup.children.length >= 3);
        const gpt4oChip = presetsGroup.children.find(c => c.getAttribute('data-model-id') === 'gpt-4o');
        assert.equal(gpt4oChip.getAttribute('aria-pressed'), 'true');

        // Switching to every provider renders non-empty curated chips
        const providerSelect = elements.get('aiProvider');
        for (const providerId of ['perplexity', 'openai', 'anthropic', 'google', 'openrouter', 'custom']) {
            providerSelect.value = providerId;
            providerSelect.dispatch('change');
            assert.ok(presetsGroup.children.length >= 3, `expected presets for ${providerId}`);
        }

        // Clicking a preset chip populates #providerModel and announces selection
        providerSelect.value = 'anthropic';
        providerSelect.dispatch('change');
        const sonnetChip = presetsGroup.children.find(c => c.getAttribute('data-model-id') === 'claude-3-7-sonnet-latest');
        assert.ok(sonnetChip);
        sonnetChip.click();
        assert.equal(elements.get('providerModel').value, 'claude-3-7-sonnet-latest');
        assert.match(elements.get('popupStatus').textContent, /Claude 3\.7 Sonnet/);

        // Saving updates the active provider badge in the header
        elements.get('apiKey').value = 'sk-ant-saved-key';
        await context.saveAPIKey();
        assert.equal(elements.get('providerBadgeText').textContent, 'Anthropic · claude-3-7-sonnet-latest');
    });

    it('runs inline provider connection check with accessible status feedback on success and failure', async () => {
        const okHarness = loadPopupUxHarness();
        okHarness.context.setupEventListeners();
        await okHarness.context.loadAPIKey();

        // Missing API key shows validation error without calling background
        okHarness.elements.get('apiKey').value = '   ';
        await okHarness.context.testProviderConnection();
        assert.match(okHarness.elements.get('connectionStatus').textContent, /enter an API key/i);
        assert.equal(okHarness.elements.get('connectionStatus').className, 'connection-status error');
        assert.equal(okHarness.runtimeMessages.filter(m => m.action === 'testProviderConnection').length, 0);

        // Valid config calls testProviderConnection and reports latency + model
        okHarness.elements.get('apiKey').value = 'sk-openai-12345';
        await okHarness.context.testProviderConnection();
        assert.equal(okHarness.elements.get('connectionStatus').className, 'connection-status success');
        assert.equal(okHarness.elements.get('connectionStatus').textContent, 'Connected to OpenAI (gpt-4o) · 42ms');
        assert.equal(okHarness.elements.get('testConnectionBtn').disabled, false);
        assert.equal(okHarness.elements.get('testConnectionBtn').textContent, 'Test Connection');

        // Failure surfaces error status cleanly
        const failHarness = loadPopupUxHarness({
            connectionResponse: { ok: false, success: false, error: 'Invalid API key (401)' }
        });
        failHarness.elements.get('apiKey').value = 'sk-bad';
        await failHarness.context.testProviderConnection();
        assert.equal(failHarness.elements.get('connectionStatus').className, 'connection-status error');
        assert.equal(failHarness.elements.get('connectionStatus').textContent, 'Invalid API key (401)');
        assert.match(failHarness.elements.get('popupStatus').textContent, /Connection failed: Invalid API key \(401\)/);
    });

    it('filters saved summaries, computes reading-time metadata, and supports Markdown copy & export', async () => {
        const summaries = [
            {
                id: 's1',
                title: 'Swift Concurrency Deep Dive',
                url: 'https://swift.org/concurrency',
                summary: 'Actors isolate mutable state across tasks. '.repeat(25),
                createdAt: '2026-12-29T10:00:00.000Z'
            },
            {
                id: 's2',
                title: 'Safari Web Extensions Guide',
                url: 'https://developer.apple.com/safari',
                summary: 'Manifest V3 background scripts handle storage cleanly.',
                createdAt: '2026-12-29T11:00:00.000Z'
            }
        ];

        const { context, elements, clipboardWrites, downloads, createdNodes } = loadPopupUxHarness({ summaries });
        context.setupEventListeners();
        await context.loadSavedSummaries();

        assert.equal(elements.get('savedSummariesCount').textContent, '2');
        assert.equal(elements.get('savedSummariesFilterWrap').style.display, 'block');
        assert.equal(elements.get('exportAllSummariesBtn').style.display, 'inline-block');

        // Each rendered list item displays reading-time metadata
        const firstOpenBtn = elements.get('savedSummariesList').children[0].querySelector('.saved-summary-open');
        const readingSpan = firstOpenBtn.querySelector('.saved-summary-reading-time');
        assert.match(readingSpan.textContent, /150 words · 1 min read/);

        // Filter saved summaries by substring in body or title
        const searchInput = elements.get('savedSummariesSearch');
        searchInput.value = 'manifest';
        searchInput.dispatch('input');
        assert.equal(elements.get('savedSummariesList').children.length, 1);
        assert.equal(elements.get('savedSummariesCount').textContent, '1 / 2');

        // Unmatched filter shows helpful empty state
        searchInput.value = 'nonexistent-topic';
        searchInput.dispatch('input');
        assert.equal(elements.get('savedSummariesList').style.display, 'none');
        assert.match(elements.get('savedSummariesEmpty').textContent, /No saved summaries match "nonexistent-topic"/);

        // Clear filter and reopen summary to verify reading-time metadata, copy-as-Markdown, and export
        searchInput.value = '';
        searchInput.dispatch('input');
        await context.reopenSavedSummary('s2');
        assert.match(elements.get('summaryMeta').textContent, /Safari Web Extensions Guide · developer\.apple\.com · 7 words · 1 min read/);

        await context.copySummaryAsMarkdown();
        assert.equal(clipboardWrites.length, 1);
        assert.match(clipboardWrites[0], /^# Safari Web Extensions Guide/);
        assert.match(clipboardWrites[0], /\*\*Source:\*\* https:\/\/developer\.apple\.com\/safari/);
        assert.match(clipboardWrites[0], /Manifest V3 background scripts handle storage cleanly\./);
        assert.equal(elements.get('copyMarkdownBtn').querySelector('span').textContent, 'Copied MD!');

        assert.equal(context.exportSummaryMarkdown(), true);
        assert.equal(downloads.length, 1);
        assert.equal(downloads[0].blob.type, 'text/markdown;charset=utf-8');
        const downloadAnchor = createdNodes.filter(n => n.tagName === 'A').at(-1);
        assert.equal(downloadAnchor.download, 'safari-web-extensions-guide.md');
        assert.equal(downloadAnchor.clicked, true);

        assert.equal(context.exportAllSummariesMarkdown(), true);
        assert.equal(downloads.length, 2);
        assert.match(downloads[1].blob.parts[0], /^# Nova Saved Summaries/);
        assert.match(downloads[1].blob.parts[0], /Swift Concurrency Deep Dive/);
        assert.match(downloads[1].blob.parts[0], /Safari Web Extensions Guide/);
    });

    it('handles Cmd/Ctrl+Enter summarize shortcut and Escape close settings with focus restoration', async () => {
        const { context, elements, document, runtimeMessages } = loadPopupUxHarness();
        context.setupEventListeners();

        // Cmd+Enter triggers summarizePage
        let prevented = false;
        document.dispatchKeydown({ key: 'Enter', metaKey: true, ctrlKey: false, preventDefault: () => { prevented = true; } });
        assert.equal(prevented, true);
        // Wait for async summarizePage microtasks
        await new Promise(resolveWait => setTimeout(resolveWait, 10));
        assert.equal(runtimeMessages.some(m => m.action === 'askAI'), true);

        // Open settings from providerBadge, then press Escape to close and restore focus
        document.activeElement = elements.get('providerBadge');
        elements.get('providerBadge').focused = false;
        context.showSettings();
        assert.equal(elements.get('settingsModal').open, true);

        // Cmd+Enter while settings is open must NOT trigger summarizePage
        const askCountBefore = runtimeMessages.filter(m => m.action === 'askAI').length;
        document.dispatchKeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await new Promise(resolveWait => setTimeout(resolveWait, 10));
        assert.equal(runtimeMessages.filter(m => m.action === 'askAI').length, askCountBefore);

        // Escape closes settings modal and restores focus to opener
        let escPrevented = false;
        document.dispatchKeydown({ key: 'Escape', preventDefault: () => { escPrevented = true; } });
        assert.equal(escPrevented, true);
        assert.equal(elements.get('settingsModal').open, false);
        assert.equal(elements.get('providerBadge').focused, true);
    });

    it('includes aria-live regions in popup.html and prefers-reduced-motion compliance in popup.css', () => {
        assert.match(popupHtml, /id="popupStatus"[^>]*aria-live="polite"/);
        assert.match(popupHtml, /id="connectionStatus"[^>]*aria-live="polite"/);
        assert.match(popupHtml, /id="providerBadge"/);
        assert.match(popupHtml, /id="modelPresetsGroup"/);
        assert.match(popupHtml, /id="savedSummariesSearch"/);
        assert.match(popupCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    });
});
