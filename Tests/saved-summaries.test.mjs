import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rendererPath = resolve(__dirname, '../Shared (Extension)/Resources/markdown-renderer.js');
const popupPath = resolve(__dirname, '../Shared (Extension)/Resources/popup.js');
const rendererSource = readFileSync(rendererPath, 'utf8');
const popupSource = readFileSync(popupPath, 'utf8');

let messageListener;
let sessionStore = {};
let localStore = {};

globalThis.browser = {
    runtime: {
        onMessage: { addListener: cb => { messageListener = cb; } },
        getManifest: () => ({ chrome_url_overrides: { newtab: 'newtab.html' } }),
        getURL: path => `safari-web-extension://test-id/${path}`
    },
    tabs: {
        query: async () => [{ id: 1, title: 'Test Page', url: 'https://example.com' }],
        sendMessage: async () => ({ content: 'Body text' })
    },
    storage: {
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
        },
        local: {
            get: async keys => {
                const out = {};
                for (const k of keys) {
                    if (k in localStore) {
                        out[k] = structuredClone(localStore[k]);
                    }
                }
                return out;
            },
            set: async values => {
                for (const [k, v] of Object.entries(values)) {
                    localStore[k] = structuredClone(v);
                }
            },
            remove: async keys => {
                for (const k of keys) {
                    delete localStore[k];
                }
            }
        }
    },
    action: {
        onClicked: { addListener: () => {} },
        openPopup: () => {}
    }
};

const {
    MAX_SAVED_SUMMARIES,
    normalizeSummaryRecord,
    upsertSavedSummary,
    removeSavedSummary,
    handleSaveSummary,
    handleGetSummaries,
    handleDeleteSummary,
    handleRestoreSummary
} = await import('../Shared (Extension)/Resources/background.js');

function dispatch(request) {
    return new Promise(resolve => {
        const keepOpen = messageListener(request, {}, resolve);
        assert.equal(keepOpen, true);
    });
}

function createDomNode(tagName, id = '') {
    const listeners = new Map();
    const classes = new Set();
    const childrenList = [];
    let textValue = '';

    return {
        tagName: tagName.toUpperCase(),
        id,
        type: '',
        value: '',
        get textContent() {
            return textValue;
        },
        set textContent(next) {
            textValue = String(next ?? '');
            childrenList.length = 0;
        },
        innerHTML: '',
        className: '',
        disabled: false,
        style: {},
        children: childrenList,
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            contains: c => classes.has(c)
        },
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        click() {
            const fn = listeners.get('click');
            if (fn) return fn({ target: this });
        },
        setAttribute(name, value) {
            this[name] = value;
        },
        appendChild(child) {
            childrenList.push(child);
            return child;
        },
        querySelector(selector) {
            if (selector === 'span' || selector === 'p') {
                return childrenList.find(c => c.tagName === selector.toUpperCase()) || null;
            }
            if (selector.startsWith('.')) {
                const cls = selector.slice(1);
                return childrenList.find(c => c.className.split(' ').includes(cls)) || null;
            }
            return null;
        }
    };
}

function loadPopupWithPersistentStorage(backingStore) {
    const loadingP = createDomNode('p', 'loadingP');
    const loadingState = createDomNode('div', 'loadingState');
    loadingState.style.display = 'none';
    loadingState.appendChild(loadingP);

    const saveSpan = createDomNode('span', 'saveSpan');
    saveSpan.textContent = 'Save Summary';
    const saveSummaryBtn = createDomNode('button', 'saveSummaryBtn');
    saveSummaryBtn.appendChild(saveSpan);

    const copySpan = createDomNode('span', 'copySpan');
    copySpan.textContent = 'Copy';
    const copyBtn = createDomNode('button', 'copyBtn');
    copyBtn.appendChild(copySpan);

    const elements = new Map([
        ['summarizeBtn', createDomNode('button', 'summarizeBtn')],
        ['buttonText', createDomNode('span', 'buttonText')],
        ['aiQuery', createDomNode('textarea', 'aiQuery')],
        ['includePage', createDomNode('input', 'includePage')],
        ['includePageControl', createDomNode('label', 'includePageControl')],
        ['sharingNote', createDomNode('p', 'sharingNote')],
        ['loadingState', loadingState],
        ['summaryContainer', createDomNode('div', 'summaryContainer')],
        ['summaryMeta', createDomNode('p', 'summaryMeta')],
        ['summaryText', createDomNode('div', 'summaryText')],
        ['saveSummaryBtn', saveSummaryBtn],
        ['copyBtn', copyBtn],
        ['errorContainer', createDomNode('div', 'errorContainer')],
        ['errorMessage', createDomNode('p', 'errorMessage')],
        ['pageTitle', createDomNode('h2', 'pageTitle')],
        ['pageUrl', createDomNode('p', 'pageUrl')],
        ['settingsBtn', createDomNode('button', 'settingsBtn')],
        ['settingsModal', createDomNode('div', 'settingsModal')],
        ['closeSettings', createDomNode('button', 'closeSettings')],
        ['apiKey', createDomNode('input', 'apiKey')],
        ['saveApiKey', createDomNode('button', 'saveApiKey')],
        ['toggleApiKey', createDomNode('button', 'toggleApiKey')],
        ['clearHistory', createDomNode('button', 'clearHistory')],
        ['newTabStatus', createDomNode('span', 'newTabStatus')],
        ['enableNewTab', createDomNode('button', 'enableNewTab')],
        ['savedSummariesSection', createDomNode('section', 'savedSummariesSection')],
        ['savedSummariesCount', createDomNode('span', 'savedSummariesCount')],
        ['savedSummariesEmpty', createDomNode('p', 'savedSummariesEmpty')],
        ['savedSummariesList', createDomNode('ul', 'savedSummariesList')]
    ]);

    const browser = {
        tabs: {
            query: async () => [{ id: 11, title: '<img src=x onerror=alert(1)> Nova Article', url: 'https://example.com/article' }],
            sendMessage: async () => ({ content: 'Article content for summary.' }),
            create: async () => ({})
        },
        runtime: {
            sendMessage: async msg => {
                if (msg.action === 'askAI') return { answer: '## Key Points\n\n- Saved cleanly\n\n<script>alert(1)</script>' };
                if (msg.action === 'saveSummary') return handleSaveSummary(msg.summary);
                if (msg.action === 'getSummaries') return handleGetSummaries();
                if (msg.action === 'deleteSummary') return handleDeleteSummary(msg.id);
                if (msg.action === 'getAPIKey') return { apiKey: 'synthetic-key' };
                return {};
            }
        },
        storage: {
            local: {
                get: async keys => {
                    const out = {};
                    for (const k of keys) {
                        if (k in backingStore) out[k] = structuredClone(backingStore[k]);
                    }
                    return out;
                },
                set: async values => {
                    for (const [k, v] of Object.entries(values)) {
                        backingStore[k] = structuredClone(v);
                    }
                },
                remove: async keys => {
                    for (const k of keys) delete backingStore[k];
                }
            }
        }
    };

    const document = {
        addEventListener() {},
        getElementById: id => elements.get(id) || null,
        createElement: tag => createDomNode(tag)
    };

    const context = vm.createContext({
        document,
        browser,
        URL,
        console: { log() {}, error() {}, warn() {} },
        openDialog() {},
        showToast() {},
        setTimeout: fn => 1,
        navigator: { clipboard: { writeText: async () => {} } }
    });

    vm.runInContext(rendererSource, context, { filename: rendererPath });
    vm.runInContext(popupSource, context, { filename: popupPath });

    return { context, elements };
}

describe('saved summaries persistence & UI flow', () => {
    beforeEach(() => {
        sessionStore = {};
        localStore = {};
    });

    it('normalizes, upserts/deduplicates by id, and removes records cleanly', () => {
        assert.equal(normalizeSummaryRecord(null), null);
        assert.equal(normalizeSummaryRecord({ title: 'Empty', summary: '   ' }), null);

        const first = upsertSavedSummary([], {
            id: 'sum-1',
            url: 'https://example.com/1',
            title: 'First Page',
            summary: 'Summary one',
            createdAt: '2026-12-19T10:00:00.000Z'
        });
        assert.equal(first.summaries.length, 1);
        assert.equal(first.summary.id, 'sum-1');

        const updated = upsertSavedSummary(first.summaries, {
            id: 'sum-1',
            url: 'https://example.com/1',
            title: 'First Page Updated',
            summary: 'Summary one revised'
        });
        assert.equal(updated.summaries.length, 1);
        assert.equal(updated.summaries[0].title, 'First Page Updated');
        assert.equal(updated.summaries[0].summary, 'Summary one revised');
        assert.equal(updated.summaries[0].createdAt, '2026-12-19T10:00:00.000Z');

        const removedMissing = removeSavedSummary([null, ...updated.summaries], 'does-not-exist');
        assert.equal(removedMissing.deleted, false);
        assert.equal(removedMissing.summaries.length, 1);

        const removed = removeSavedSummary(updated.summaries, 'sum-1');
        assert.equal(removed.deleted, true);
        assert.equal(removed.summaries.length, 0);
    });

    it('persists save, dedupe/update, and delete via background handlers across relaunch without log leaks', async t => {
        const loggedArgs = [];
        for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
            t.mock.method(console, method, (...args) => loggedArgs.push(args));
        }

        const saveRes = await dispatch({
            action: 'saveSummary',
            summary: {
                id: 'sum-relaunch-1',
                url: 'https://example.com/post',
                title: 'Relaunch Post',
                summary: 'Secret summary body that must never be logged'
            }
        });
        assert.equal(saveRes.success, true);
        assert.equal(saveRes.summaries.length, 1);

        const dedupeRes = await dispatch({
            action: 'saveSummary',
            summary: {
                id: 'sum-relaunch-1',
                url: 'https://example.com/post',
                title: 'Relaunch Post v2',
                summary: 'Updated secret summary body'
            }
        });
        assert.equal(dedupeRes.summaries.length, 1);
        assert.equal(dedupeRes.summaries[0].title, 'Relaunch Post v2');

        // Simulate relaunch: read back through getSummaries from persistent localStore
        const getRes = await dispatch({ action: 'getSummaries' });
        assert.equal(getRes.summaries.length, 1);
        assert.equal(getRes.summaries[0].id, 'sum-relaunch-1');
        assert.equal(getRes.summaries[0].summary, 'Updated secret summary body');

        const deleteRes = await dispatch({ action: 'deleteSummary', id: 'sum-relaunch-1' });
        assert.equal(deleteRes.success, true);
        assert.equal(deleteRes.deleted, true);
        assert.equal(deleteRes.summaries.length, 0);

        const afterDelete = await dispatch({ action: 'getSummaries' });
        assert.equal(afterDelete.summaries.length, 0);
        assert.equal(loggedArgs.length, 0);
    });

    it('restoreSummary puts a summary back in place and rejects bad input', async () => {
        for (const n of [1, 2, 3]) await handleSaveSummary({ id: `s${n}`, title: `T${n}`, summary: `Body ${n}`, createdAt: '2026-01-02T00:00:00.000Z' });
        const before = structuredClone(localStore.savedSummaries);
        await handleDeleteSummary('s2');
        const response = await dispatch({ action: 'restoreSummary', summary: before[1], index: 1 });
        assert.equal(response.success, true);
        assert.deepEqual(localStore.savedSummaries, before);

        for (const [summary, index] of [[null, 0], [before[0], -1], [before[0], '1']]) {
            assert.equal((await handleRestoreSummary(summary, index)).error, 'Could not restore summary');
        }
        assert.deepEqual(localStore.savedSummaries, before);
    });

    it('saves, reloads across popup relaunch, reopens safely, and deletes in popup UI', async () => {
        const sessionOne = loadPopupWithPersistentStorage(localStore);
        sessionOne.context.initializePopup();
        await sessionOne.context.loadCurrentPageInfo();
        await sessionOne.context.summarizePage();
        await sessionOne.elements.get('saveSummaryBtn').click();

        assert.equal(localStore.savedSummaries.length, 1);
        const savedId = localStore.savedSummaries[0].id;
        assert.equal(sessionOne.elements.get('savedSummariesCount').textContent, '1');
        assert.equal(sessionOne.elements.get('saveSummaryBtn').querySelector('span').textContent, 'Saved');

        // Verify XSS-safe DOM construction in saved list (textContent, no innerHTML)
        const listEl = sessionOne.elements.get('savedSummariesList');
        assert.equal(listEl.children.length, 1);
        const openBtn = listEl.children[0].querySelector('.saved-summary-open');
        const titleSpan = openBtn.querySelector('.saved-summary-title');
        assert.equal(titleSpan.textContent, '<img src=x onerror=alert(1)> Nova Article');
        assert.equal(listEl.innerHTML, '');

        // Simulate browser/extension relaunch with a fresh popup context reading localStore
        const sessionTwo = loadPopupWithPersistentStorage(localStore);
        sessionTwo.context.initializePopup();
        const loaded = await sessionTwo.context.loadSavedSummaries();
        assert.equal(loaded.length, 1);
        assert.equal(sessionTwo.elements.get('savedSummariesCount').textContent, '1');

        // Reopen the saved summary via the rendered Open button click handler
        const sessionTwoList = sessionTwo.elements.get('savedSummariesList');
        assert.equal(sessionTwoList.children.length, 1);
        await sessionTwoList.children[0].querySelector('.saved-summary-open').click();
        assert.equal(sessionTwo.elements.get('summaryContainer').style.display, 'block');
        assert.match(sessionTwo.elements.get('summaryText').innerHTML, /<h2>Key Points<\/h2>/);
        assert.doesNotMatch(sessionTwo.elements.get('summaryText').innerHTML, /<script>/);
        assert.equal(sessionTwo.elements.get('saveSummaryBtn').querySelector('span').textContent, 'Saved');

        // Delete the saved summary via the rendered Delete button click handler and verify DOM & persistence
        await sessionTwoList.children[0].querySelector('.saved-summary-delete').click();
        assert.equal(localStore.savedSummaries.length, 0);
        assert.equal(sessionTwoList.children.length, 0);
        assert.equal(sessionTwo.elements.get('savedSummariesCount').textContent, '0');
        assert.equal(sessionTwo.elements.get('savedSummariesEmpty').style.display, 'block');
        assert.equal(sessionTwo.elements.get('saveSummaryBtn').querySelector('span').textContent, 'Save Summary');

        const sessionThree = loadPopupWithPersistentStorage(localStore);
        const afterDelete = await sessionThree.context.loadSavedSummaries();
        assert.equal(afterDelete.length, 0);
    });

    it('serializes concurrent save and delete writes without lost updates', async () => {
        const saves = await Promise.all([
            dispatch({ action: 'saveSummary', summary: { id: 'c1', title: 'One', url: 'https://one.example', summary: 'Body 1' } }),
            dispatch({ action: 'saveSummary', summary: { id: 'c2', title: 'Two', url: 'https://two.example', summary: 'Body 2' } }),
            dispatch({ action: 'saveSummary', summary: { id: 'c3', title: 'Three', url: 'https://three.example', summary: 'Body 3' } })
        ]);
        assert.ok(saves.every(r => r.success));
        assert.equal((await dispatch({ action: 'getSummaries' })).summaries.length, 3);

        const deletes = await Promise.all([
            dispatch({ action: 'deleteSummary', id: 'c1' }),
            dispatch({ action: 'deleteSummary', id: 'c3' })
        ]);
        assert.ok(deletes.every(r => r.success && r.deleted));
        assert.deepEqual((await dispatch({ action: 'getSummaries' })).summaries.map(s => s.id), ['c2']);
    });

    it('surfaces storage/IPC errors in popup UI without faking success', async () => {
        const harness = loadPopupWithPersistentStorage(localStore);
        harness.context.displaySummary('Body text', { id: 'err-1', title: 'Err', url: 'https://err.example' });
        harness.context.browser.runtime.sendMessage = async () => undefined;

        await harness.context.saveCurrentSummary();
        assert.equal(harness.elements.get('errorContainer').style.display, 'flex');
        assert.equal(harness.elements.get('saveSummaryBtn').querySelector('span').textContent, 'Save Summary');

        await harness.context.loadSavedSummaries();
        assert.equal(harness.elements.get('errorMessage').textContent, 'Could not load saved summaries');
    });

    it('caps savedSummaries at MAX_SAVED_SUMMARIES by evicting oldest entries', () => {
        let summaries = [];
        for (let i = 0; i < MAX_SAVED_SUMMARIES + 5; i++) {
            const res = upsertSavedSummary(summaries, {
                id: `cap-${i}`,
                title: `Title ${i}`,
                url: `https://example.com/${i}`,
                summary: `Summary ${i}`
            });
            summaries = res.summaries;
        }

        assert.equal(summaries.length, MAX_SAVED_SUMMARIES);
        assert.equal(summaries[0].id, `cap-${MAX_SAVED_SUMMARIES + 4}`);
        assert.equal(summaries[MAX_SAVED_SUMMARIES - 1].id, 'cap-5');
    });
});
