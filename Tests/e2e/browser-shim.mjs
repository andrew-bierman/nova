// Runs the shipped extension scripts together in Chromium.
//
// This file only carries messages, storage and tabs between pages. It never answers an
// extension message itself: every answer comes from background.js or content.js.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKGROUND_PATH = '/__nova_e2e_background__.html';
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

const DEFAULT_TAB = {
    id: 7,
    active: true,
    title: 'Playwright Documentation',
    url: 'https://playwright.dev/docs/intro'
};

const DEFAULT_PAGE_CONTENT = 'Playwright enables reliable end-to-end testing for modern web apps.';

function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Installs `window.browser` in every page of the context. Runs inside the page. */
function installBrowserApi({ manifest, baseUrl }) {
    const listeners = [];
    const call = (operation, ...args) => window.__novaHost(operation, args);

    const storageArea = (area) => ({
        get: (keys) => call('storage.get', area, keys ?? null),
        set: (items) => call('storage.set', area, items),
        remove: (keys) => call('storage.remove', area, keys),
        clear: () => call('storage.clear', area)
    });

    window.__novaTestEvents = { tabsCreated: [], tabMessages: [], runtimeMessages: [] };

    // Follows the WebExtension contract: a listener answers by returning a promise, or by
    // calling sendResponse, keeping the channel open with `return true` if it does so later.
    window.__novaDispatch = async (message, sender) => {
        if (listeners.length === 0) {
            return { received: false };
        }
        for (const listener of listeners) {
            let answered = false;
            let respond;
            const response = new Promise((resolveResponse) => {
                respond = (value) => {
                    answered = true;
                    resolveResponse(value);
                };
            });
            const result = listener(message, sender, respond);
            if (result && typeof result.then === 'function') {
                return { received: true, response: await result };
            }
            if (answered || result === true) {
                return { received: true, response: await response };
            }
        }
        return { received: true, response: undefined };
    };

    window.browser = {
        storage: {
            local: storageArea('local'),
            session: storageArea('session'),
            onChanged: { addListener() {} }
        },
        tabs: {
            query: () => call('tabs.query'),
            sendMessage(tabId, message) {
                window.__novaTestEvents.tabMessages.push(message);
                return call('tabs.sendMessage', tabId, message);
            },
            async create(options) {
                window.__novaTestEvents.tabsCreated.push(options);
                return { id: 99, ...options };
            }
        },
        runtime: {
            getManifest: () => manifest,
            getURL: (path) => `${baseUrl}/${path}`,
            onMessage: { addListener: (listener) => listeners.push(listener) },
            sendMessage(message) {
                window.__novaTestEvents.runtimeMessages.push(message);
                return call('runtime.sendMessage', message);
            }
        },
        action: {
            onClicked: { addListener() {} },
            async openPopup() {}
        }
    };
}

function createStorage(initial) {
    const areas = {
        local: structuredClone(initial.local ?? {}),
        session: structuredClone(initial.session ?? {})
    };
    return {
        get(area, keys) {
            const bucket = areas[area];
            if (keys === null) return structuredClone(bucket);
            const defaults = typeof keys === 'object' && !Array.isArray(keys) ? keys : {};
            const names = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
            const result = structuredClone(defaults);
            for (const name of names) {
                if (name in bucket) result[name] = structuredClone(bucket[name]);
            }
            return result;
        },
        set(area, items) {
            for (const [name, value] of Object.entries(items ?? {})) {
                if (value !== undefined) areas[area][name] = value;
            }
        },
        remove(area, keys) {
            for (const name of [keys].flat()) delete areas[area][name];
        },
        clear(area) {
            areas[area] = {};
        }
    };
}

/**
 * Loads the extension into a browser context.
 *
 * @param {import('playwright').BrowserContext} context
 * @param {Object} options
 * @param {string} options.baseUrl - Server for the shipped Resources folder
 * @param {string} options.resourcesDir - Path to the shipped Resources folder
 * @param {Object} [options.initialLocalStorage]
 * @param {Object} [options.initialSessionStorage]
 * @param {Object|null} [options.activeTab] - The tab the popup opens over, or null for none
 * @param {string} [options.pageContent] - Article text of that tab
 * @param {string} [options.pageHtml] - Full HTML of that tab, instead of pageContent
 * @param {string[]} [options.unansweredActions] - Messages lost in transit, as when Safari
 *     stops the background page before it answers
 * @returns {Promise<{backgroundPage: import('playwright').Page}>}
 */
export async function loadExtension(context, options) {
    const { baseUrl, resourcesDir } = options;
    const manifest = JSON.parse(readFileSync(resolve(resourcesDir, 'manifest.json'), 'utf8'));
    const storage = createStorage({
        local: options.initialLocalStorage,
        session: options.initialSessionStorage
    });
    const activeTab = options.activeTab === undefined ? DEFAULT_TAB : options.activeTab;
    const unanswered = new Set(options.unansweredActions ?? []);
    let backgroundPage = null;
    let tabPage = null;

    async function deliver(page, message, sender) {
        const result = page
            ? await page.evaluate(([msg, from]) => window.__novaDispatch(msg, from), [message, sender])
            : { received: false };
        if (!result.received) throw new Error(NO_RECEIVER);
        return result.response;
    }

    const operations = {
        'storage.get': storage.get,
        'storage.set': storage.set,
        'storage.remove': storage.remove,
        'storage.clear': storage.clear,
        'tabs.query': () => (activeTab ? [activeTab] : []),
        'tabs.sendMessage': (tabId, message) =>
            deliver(tabId === activeTab?.id ? tabPage : null, message, { id: 'nova' }),
        'runtime.sendMessage': (message) =>
            unanswered.has(message?.action) ? undefined : deliver(backgroundPage, message, { id: 'nova' })
    };

    await context.exposeBinding('__novaHost', (_source, operation, args) => operations[operation](...args));
    await context.addInitScript(installBrowserApi, { manifest, baseUrl });

    if (activeTab && /^https?:/.test(activeTab.url)) {
        const { origin, pathname } = new URL(activeTab.url);
        const html = options.pageHtml ?? `<!doctype html><html><head><title>${escapeHtml(activeTab.title)}</title></head>
            <body><nav>Site navigation</nav><article><p>${escapeHtml(options.pageContent ?? DEFAULT_PAGE_CONTENT)}</p></article></body></html>`;
        await context.route(
            (url) => url.origin === origin && url.pathname === pathname,
            (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
        );
        tabPage = await context.newPage();
        await tabPage.goto(origin + pathname);
        for (const script of manifest.content_scripts.flatMap((entry) => entry.js)) {
            await tabPage.addScriptTag({ path: resolve(resourcesDir, script) });
        }
    }

    const { scripts, type } = manifest.background;
    const tags = scripts.map((script) => `<script${type === 'module' ? ' type="module"' : ''} src="/${script}"></script>`);
    await context.route(baseUrl + BACKGROUND_PATH, (route) =>
        route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html>${tags.join('')}` })
    );
    backgroundPage = await context.newPage();
    await backgroundPage.goto(baseUrl + BACKGROUND_PATH);

    return { backgroundPage };
}
