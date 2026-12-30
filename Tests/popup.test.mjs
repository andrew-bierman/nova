import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rendererPath = resolve(__dirname, '../Shared (Extension)/Resources/markdown-renderer.js');
const popupPath = resolve(__dirname, '../Shared (Extension)/Resources/popup.js');
const rendererSource = readFileSync(rendererPath, 'utf8');
const popupSource = readFileSync(popupPath, 'utf8');

function createFakeElement(id, overrides = {}) {
    const listeners = new Map();
    const classes = new Set();
    return {
        id,
        listeners,
        value: '',
        type: 'password',
        textContent: '',
        innerHTML: '',
        className: '',
        disabled: false,
        style: {},
        children: {},
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            contains: c => classes.has(c)
        },
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        focus() {},
        setAttribute(name, value) {
            this[name] = value;
        },
        querySelector(selector) {
            return this.children[selector] || null;
        },
        ...overrides
    };
}

function loadPopupHarness(options = {}) {
    const loadingP = createFakeElement('loadingP');
    const copySpan = createFakeElement('copySpan', { textContent: 'Copy' });
    const elements = new Map([
        ['summarizeBtn', createFakeElement('summarizeBtn')],
        ['buttonText', createFakeElement('buttonText', { textContent: 'Summarize Page' })],
        ['aiQuery', createFakeElement('aiQuery', { value: '' })],
        ['includePage', createFakeElement('includePage', { checked: false })],
        ['includePageControl', createFakeElement('includePageControl')],
        ['sharingNote', createFakeElement('sharingNote')],
        ['loadingState', createFakeElement('loadingState', { style: { display: 'none' }, children: { p: loadingP } })],
        ['summaryContainer', createFakeElement('summaryContainer', { style: { display: 'none' } })],
        ['summaryText', createFakeElement('summaryText')],
        ['errorContainer', createFakeElement('errorContainer', { style: { display: 'none' } })],
        ['errorMessage', createFakeElement('errorMessage')],
        ['pageTitle', createFakeElement('pageTitle')],
        ['pageUrl', createFakeElement('pageUrl')],
        ['settingsBtn', createFakeElement('settingsBtn')],
        ['settingsModal', createFakeElement('settingsModal', { style: { display: 'none' } })],
        ['closeSettings', createFakeElement('closeSettings')],
        ['apiKey', createFakeElement('apiKey', { value: '', type: 'password' })],
        ['saveApiKey', createFakeElement('saveApiKey', { textContent: 'Save Key' })],
        ['toggleApiKey', createFakeElement('toggleApiKey')],
        ['clearHistory', createFakeElement('clearHistory', { textContent: 'Clear Search History' })],
        ['copyBtn', createFakeElement('copyBtn', { children: { span: copySpan } })],
        ['newTabStatus', createFakeElement('newTabStatus')],
        ['enableNewTab', createFakeElement('enableNewTab')],
        ['settingsMessage', createFakeElement('settingsMessage')]
    ]);

    const timers = [];
    const clearedTimers = [];
    const runtimeMessages = [];
    const tabMessages = [];
    const removedStorageKeys = [];

    const browser = {
        tabs: {
            query: options.tabsQuery || (async () => [{ id: 7, title: 'Nova Docs', url: 'https://example.com/docs' }]),
            sendMessage: options.tabsSendMessage || (async (id, msg) => {
                tabMessages.push({ id, msg: { ...msg } });
                return { content: 'Page body content for testing.' };
            }),
            create: async () => ({})
        },
        runtime: {
            sendMessage: options.runtimeSendMessage || (async msg => {
                runtimeMessages.push({ ...msg });
                if (msg.action === 'getAPIKey') return { apiKey: options.storedApiKey };
                if (msg.action === 'saveAPIKey') return { success: true };
                if (msg.action === 'checkNewTabStatus') return { enabled: true };
                if (msg.action === 'askAI') return { answer: '**Key Point**: Hello world' };
                return {};
            })
        },
        storage: {
            local: {
                remove: async keys => {
                    removedStorageKeys.push(...keys);
                }
            }
        }
    };

    const document = {
        addEventListener() {},
        getElementById: id => elements.get(id) || null
    };

    const context = vm.createContext({
        document,
        browser,
        URL,
        console: { log() {}, error() {}, warn() {} },
        openDialog() {},
        showToast() {},
        askForm: async () => (options.declineForms ? null : {}),
        setTimeout: (fn, ms) => {
            timers.push({ fn, ms });
            return timers.length;
        },
        clearTimeout: id => {
            clearedTimers.push(id);
        },
        navigator: options.navigator || {
            clipboard: {
                writeText: async () => {}
            }
        }
    });

    vm.runInContext(rendererSource, context, { filename: rendererPath });
    vm.runInContext(popupSource, context, { filename: popupPath });

    return { context, elements, loadingP, timers, clearedTimers, runtimeMessages, tabMessages, removedStorageKeys };
}

describe('popup.js', () => {
    it('displaySummary renders sanitized markdown and reveals summary container', () => {
        const { context, elements } = loadPopupHarness();
        context.displaySummary('# Heading\n\n<script>alert(1)</script>');

        assert.equal(elements.get('summaryContainer').style.display, 'block');
        assert.match(elements.get('summaryText').innerHTML, /<h1>Heading<\/h1>/);
        assert.doesNotMatch(elements.get('summaryText').innerHTML, /<script>/);
    });

    it('summarizePage extracts page content and renders AI summary by default', async () => {
        const { context, elements, runtimeMessages, tabMessages } = loadPopupHarness();

        await context.summarizePage();

        assert.equal(tabMessages.length, 1);
        assert.deepEqual(tabMessages[0], { id: 7, msg: { action: 'getPageContent' } });
        assert.equal(runtimeMessages.length, 1);
        assert.equal(runtimeMessages[0].action, 'askAI');
        assert.equal(runtimeMessages[0].query, '');
        assert.deepEqual(structuredClone(runtimeMessages[0].page), {
            title: 'Nova Docs',
            url: 'https://example.com/docs',
            text: 'Page body content for testing.'
        });

        assert.equal(elements.get('summaryContainer').style.display, 'block');
        assert.equal(elements.get('summaryText').innerHTML, '<strong>Key Point</strong>: Hello world');
        assert.equal(elements.get('summarizeBtn').disabled, false);
        assert.equal(elements.get('loadingState').style.display, 'none');
    });

    it('summarizePage forwards the extracted metadata and headings with the page', async () => {
        const metadata = { author: 'Ada Lovelace' };
        const headings = [{ level: 1, text: 'Introduction' }];
        const { context, runtimeMessages } = loadPopupHarness({
            tabsSendMessage: async () => ({ content: 'Body', metadata, headings })
        });

        await context.summarizePage();

        assert.deepEqual(structuredClone(runtimeMessages[0].page.metadata), metadata);
        assert.deepEqual(structuredClone(runtimeMessages[0].page.headings), headings);
    });

    it('summarizePage includes page context for page-related questions and skips it for general questions', async () => {
        const pageQ = loadPopupHarness();
        pageQ.elements.get('aiQuery').value = 'What are the key points of this article?';
        await pageQ.context.summarizePage();
        assert.equal(pageQ.tabMessages.length, 1);
        assert.equal(pageQ.runtimeMessages[0].page.title, 'Nova Docs');

        const generalQ = loadPopupHarness();
        generalQ.elements.get('aiQuery').value = 'Explain quantum entanglement';
        await generalQ.context.summarizePage();
        assert.equal(generalQ.tabMessages.length, 0);
        assert.equal(generalQ.runtimeMessages[0].query, 'Explain quantum entanglement');
        assert.equal(generalQ.runtimeMessages[0].page, null);

        const placeholderQ = loadPopupHarness();
        placeholderQ.elements.get('aiQuery').value = 'What are the key points?';
        await placeholderQ.context.summarizePage();
        assert.equal(placeholderQ.tabMessages.length, 1);
        assert.equal(placeholderQ.runtimeMessages[0].page.title, 'Nova Docs');

        for (const nonPageQuery of ['Where is Paris?', 'How to build a website?', 'Is there water on Mars?']) {
            const h = loadPopupHarness();
            h.elements.get('aiQuery').value = nonPageQuery;
            await h.context.summarizePage();
            assert.equal(h.tabMessages.length, 0, `should not leak tab content for: ${nonPageQuery}`);
            assert.equal(h.runtimeMessages[0].query, nonPageQuery);
            assert.equal(h.runtimeMessages[0].page, null);
        }
    });

    it('the page control starts from the question and then keeps the choice made', () => {
        const { context, elements } = loadPopupHarness();
        const question = elements.get('aiQuery');
        const control = elements.get('includePage');
        const note = elements.get('sharingNote');
        context.initializePopup();

        assert.equal(elements.get('includePageControl').style.display, 'none');
        assert.match(note.textContent, /title, address and text/);

        const type = text => {
            question.value = text;
            question.listeners.get('input')({ target: question });
        };
        type('Where is Paris?');
        assert.equal(elements.get('includePageControl').style.display, 'flex');
        assert.equal(control.checked, false);
        assert.match(note.textContent, /only your question/);

        type('Summarize this page');
        assert.equal(control.checked, true);
        assert.match(note.textContent, /title, address and text/);

        control.checked = false;
        control.listeners.get('change')();
        type('Summarize this page please');
        assert.equal(control.checked, false);
        assert.match(note.textContent, /only your question/);

        // A new question starts from its own words again
        type('');
        type('Summarize this page');
        assert.equal(control.checked, true);
    });

    it('summarizePage says when a page cannot be read instead of dropping its text', async () => {
        const blocked = { tabsSendMessage: async () => { throw new Error('Receiving end does not exist'); } };

        const summary = loadPopupHarness(blocked);
        await summary.context.summarizePage();
        assert.match(summary.elements.get('errorMessage').textContent, /can't read this page/);
        assert.equal(summary.runtimeMessages.length, 0);

        const question = loadPopupHarness(blocked);
        question.elements.get('aiQuery').value = 'What does this page say?';
        await question.context.summarizePage();
        assert.match(question.elements.get('errorMessage').textContent, /Turn off "Include this page"/);
        assert.equal(question.runtimeMessages.length, 0);

        const empty = loadPopupHarness({ tabsSendMessage: async () => ({ content: '' }) });
        empty.elements.get('aiQuery').value = 'What does this page say?';
        await empty.context.summarizePage();
        assert.match(empty.elements.get('errorMessage').textContent, /found no text.*Turn off "Include this page"/);
        assert.equal(empty.runtimeMessages.length, 0);
    });

    it('summarizePage never sends an address shown as the title of an untitled page', async () => {
        const { context, runtimeMessages } = loadPopupHarness({
            tabsQuery: async () => [{
                id: 7,
                title: 'https://example.com/docs?token=synthetic',
                url: 'https://example.com/docs?token=synthetic'
            }],
            tabsSendMessage: async () => ({ title: '', content: 'Page text' })
        });

        await context.summarizePage();
        assert.equal(runtimeMessages[0].page.title, '');
    });

    it('summarizePage surfaces errors when tab, content, or AI response fails', async () => {
        const noTab = loadPopupHarness({ tabsQuery: async () => [] });
        await noTab.context.summarizePage();
        assert.equal(noTab.elements.get('errorMessage').textContent, 'No active tab found');
        assert.equal(noTab.elements.get('errorContainer').style.display, 'flex');
        assert.equal(noTab.elements.get('summarizeBtn').disabled, false);

        const noContent = loadPopupHarness({ tabsSendMessage: async () => ({ content: '' }) });
        await noContent.context.summarizePage();
        assert.equal(noContent.elements.get('errorMessage').textContent, 'Could not extract page content');

        const apiErr = loadPopupHarness({ runtimeSendMessage: async () => ({ error: 'API key not configured' }) });
        await apiErr.context.summarizePage();
        assert.equal(apiErr.elements.get('errorMessage').textContent, 'API key not configured');

        const undefinedResp = loadPopupHarness({ runtimeSendMessage: async () => undefined });
        await undefinedResp.context.summarizePage();
        assert.equal(undefinedResp.elements.get('errorMessage').textContent, 'Could not get AI response');
    });

    it('loadAPIKey populates the input field when a key is stored', async () => {
        const withKey = loadPopupHarness({ storedApiKey: 'synthetic-key' });
        await withKey.context.loadAPIKey();
        assert.equal(withKey.elements.get('apiKey').value, 'synthetic-key');

        const withoutKey = loadPopupHarness({ storedApiKey: undefined });
        await withoutKey.context.loadAPIKey();
        assert.equal(withoutKey.elements.get('apiKey').value, '');
    });

    it('saveAPIKey validates non-empty input, sends saveAPIKey, and restores button text', async () => {
        const empty = loadPopupHarness();
        await empty.context.saveAPIKey();
        assert.equal(empty.elements.get('settingsMessage').textContent, 'Please enter an API key');
        assert.equal(empty.runtimeMessages.length, 0);

        const valid = loadPopupHarness();
        valid.elements.get('apiKey').value = 'synthetic-key-2';
        await valid.context.saveAPIKey();
        assert.deepEqual(valid.runtimeMessages, [{ action: 'saveAPIKey', apiKey: 'synthetic-key-2' }]);
        assert.equal(valid.elements.get('saveApiKey').textContent, 'Saved!');
        valid.timers[0].fn();
        assert.equal(valid.elements.get('saveApiKey').textContent, 'Save Key');
    });

    it('clearSearchHistory removes searchHistory from local storage and updates button label', async () => {
        const declined = loadPopupHarness({ declineForms: true });
        await declined.context.clearSearchHistory();
        assert.deepEqual(declined.removedStorageKeys, []);

        const { context, elements, removedStorageKeys, timers } = loadPopupHarness();
        await context.clearSearchHistory();

        assert.deepEqual(removedStorageKeys, ['searchHistory']);
        assert.equal(elements.get('clearHistory').textContent, 'Cleared!');
        timers[0].fn();
        assert.equal(elements.get('clearHistory').textContent, 'Clear Search History');
    });

    it('checkNewTabPermission handles enabled, disabled, and rejected responses', async () => {
        const enabled = loadPopupHarness({ runtimeSendMessage: async () => ({ enabled: true }) });
        await enabled.context.checkNewTabPermission();
        await Promise.resolve();
        assert.equal(enabled.elements.get('newTabStatus').textContent, 'Enabled');
        assert.equal(enabled.elements.get('newTabStatus').className, 'permission-status enabled');
        assert.equal(enabled.elements.get('enableNewTab').style.display, 'none');

        const disabled = loadPopupHarness({ runtimeSendMessage: async () => ({ enabled: false }) });
        await disabled.context.checkNewTabPermission();
        await Promise.resolve();
        assert.equal(disabled.elements.get('newTabStatus').textContent, 'Not enabled');
        assert.equal(disabled.elements.get('newTabStatus').className, 'permission-status disabled');
        assert.equal(disabled.elements.get('enableNewTab').style.display, 'block');

        const rejected = loadPopupHarness({ runtimeSendMessage: async () => { throw new Error('boom'); } });
        await rejected.context.checkNewTabPermission();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(rejected.elements.get('newTabStatus').textContent, 'Not enabled');
        assert.equal(rejected.elements.get('enableNewTab').style.display, 'block');
    });

    it('copySummary restores label without HTML interpolation and handles clipboard failures', async () => {
        const xssHarness = loadPopupHarness();
        xssHarness.elements.get('summaryText').textContent = 'Summary body';
        xssHarness.elements.get('copyBtn').querySelector('span').textContent = '<img src=x onerror=alert(1)>';

        await xssHarness.context.copySummary();
        xssHarness.timers[0].fn();
        assert.doesNotMatch(xssHarness.elements.get('copyBtn').innerHTML, /<img/);
        assert.equal(xssHarness.elements.get('copyBtn').querySelector('span').textContent, '<img src=x onerror=alert(1)>');

        const rejectHarness = loadPopupHarness({
            navigator: {
                clipboard: {
                    writeText: async () => { throw new Error('Clipboard write denied'); }
                }
            }
        });
        rejectHarness.elements.get('summaryText').textContent = 'Summary body';
        await rejectHarness.context.copySummary();
        assert.equal(rejectHarness.elements.get('errorMessage').textContent, 'Clipboard write denied');
        assert.equal(rejectHarness.elements.get('errorContainer').style.display, 'flex');

        const noClipboard = loadPopupHarness({ navigator: {} });
        noClipboard.elements.get('summaryText').textContent = 'Summary body';
        await noClipboard.context.copySummary();
        assert.equal(noClipboard.elements.get('errorMessage').textContent, 'Clipboard is unavailable');
    });

    it('loadAPIKey and saveAPIKey guard undefined responses and trim whitespace', async () => {
        const undefinedLoad = loadPopupHarness({ runtimeSendMessage: async () => undefined });
        await undefinedLoad.context.loadAPIKey();
        assert.equal(undefinedLoad.elements.get('apiKey').value, '');

        const whitespaceSave = loadPopupHarness();
        whitespaceSave.elements.get('apiKey').value = '   ';
        await whitespaceSave.context.saveAPIKey();
        assert.equal(whitespaceSave.elements.get('settingsMessage').textContent, 'Please enter an API key');
        assert.equal(whitespaceSave.runtimeMessages.length, 0);

        const trimmedSave = loadPopupHarness();
        trimmedSave.elements.get('apiKey').value = '  sk-trimmed  ';
        await trimmedSave.context.saveAPIKey();
        assert.deepEqual(trimmedSave.runtimeMessages, [{ action: 'saveAPIKey', apiKey: 'sk-trimmed' }]);
        assert.equal(trimmedSave.elements.get('apiKey').value, 'sk-trimmed');

        const failedSave = loadPopupHarness({ runtimeSendMessage: async () => undefined });
        failedSave.elements.get('apiKey').value = 'sk-valid';
        await failedSave.context.saveAPIKey();
        assert.equal(failedSave.elements.get('settingsMessage').textContent, 'Could not save API key');
    });

    it('double-clicking copySummary, clearSearchHistory, or saveAPIKey cancels prior timers and restores original labels', async () => {
        const copyHarness = loadPopupHarness();
        copyHarness.elements.get('summaryText').textContent = 'Summary body';
        await copyHarness.context.copySummary();
        copyHarness.elements.get('copyBtn').querySelector('span').textContent = 'Copied!';
        await copyHarness.context.copySummary();
        assert.deepEqual(copyHarness.clearedTimers, [1]);
        copyHarness.timers.at(-1).fn();
        assert.equal(copyHarness.elements.get('copyBtn').querySelector('span').textContent, 'Copy');

        const clearHarness = loadPopupHarness();
        await clearHarness.context.clearSearchHistory();
        await clearHarness.context.clearSearchHistory();
        assert.deepEqual(clearHarness.clearedTimers, [1]);
        assert.equal(clearHarness.elements.get('clearHistory').textContent, 'Cleared!');
        clearHarness.timers.at(-1).fn();
        assert.equal(clearHarness.elements.get('clearHistory').textContent, 'Clear Search History');

        const saveHarness = loadPopupHarness();
        saveHarness.elements.get('apiKey').value = 'sk-key-1';
        await saveHarness.context.saveAPIKey();
        await saveHarness.context.saveAPIKey();
        assert.deepEqual(saveHarness.clearedTimers, [1]);
        assert.equal(saveHarness.elements.get('saveApiKey').textContent, 'Saved!');
        saveHarness.timers.at(-1).fn();
        assert.equal(saveHarness.elements.get('saveApiKey').textContent, 'Save Key');
    });
});
