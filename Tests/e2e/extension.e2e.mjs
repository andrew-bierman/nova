import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = dirname(fileURLToPath(import.meta.url));
const resourcesDir = resolve(__dirname, '../../Shared (Extension)/Resources');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

const TRANSPARENT_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

function startResourcesServer() {
    return new Promise((resolvePromise, reject) => {
        const server = http.createServer((req, res) => {
            const urlPath = new URL(req.url || '/', 'http://127.0.0.1').pathname;
            const relativePath = decodeURIComponent(urlPath === '/' ? 'newtab.html' : urlPath.replace(/^\/+/, ''));
            const filePath = resolve(resourcesDir, relativePath);

            if (filePath !== resourcesDir && !filePath.startsWith(resourcesDir + sep)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }

            if (!existsSync(filePath) || !statSync(filePath).isFile()) {
                res.writeHead(404);
                res.end('Not Found');
                return;
            }

            const ext = extname(filePath).toLowerCase();
            res.writeHead(200, {
                'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
                'Cache-Control': 'no-store'
            });
            createReadStream(filePath).pipe(res);
        });

        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolvePromise({
                server,
                baseUrl: `http://127.0.0.1:${addr.port}`
            });
        });
    });
}

function installBrowserShim(config) {
    const LOCAL_PREFIX = '__nova_e2e_local__:';
    const SESSION_PREFIX = '__nova_e2e_session__:';
    const SEEDED_FLAG = '__nova_e2e_seeded__';

    function readBucket(storage, prefix, keys) {
        const result = {};
        if (keys == null) {
            for (let i = 0; i < storage.length; i += 1) {
                const rawKey = storage.key(i);
                if (rawKey && rawKey.startsWith(prefix)) {
                    const key = rawKey.slice(prefix.length);
                    result[key] = JSON.parse(storage.getItem(rawKey));
                }
            }
            return result;
        }

        if (Array.isArray(keys)) {
            for (const key of keys) {
                const raw = storage.getItem(prefix + key);
                if (raw !== null) {
                    result[key] = JSON.parse(raw);
                }
            }
            return result;
        }

        if (typeof keys === 'string') {
            const raw = storage.getItem(prefix + keys);
            if (raw !== null) {
                result[keys] = JSON.parse(raw);
            }
            return result;
        }

        if (typeof keys === 'object') {
            for (const [key, fallback] of Object.entries(keys)) {
                const raw = storage.getItem(prefix + key);
                result[key] = raw !== null ? JSON.parse(raw) : fallback;
            }
        }
        return result;
    }

    function writeBucket(storage, prefix, items) {
        for (const [key, value] of Object.entries(items || {})) {
            if (value === undefined) {
                storage.removeItem(prefix + key);
            } else {
                storage.setItem(prefix + key, JSON.stringify(value));
            }
        }
    }

    function removeBucket(storage, prefix, keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const key of list) {
            storage.removeItem(prefix + key);
        }
    }

    if (!window.sessionStorage.getItem(SEEDED_FLAG)) {
        if (config.initialLocalStorage) {
            writeBucket(window.localStorage, LOCAL_PREFIX, config.initialLocalStorage);
        }
        if (config.initialSessionStorage) {
            writeBucket(window.sessionStorage, SESSION_PREFIX, config.initialSessionStorage);
        }
        window.sessionStorage.setItem(SEEDED_FLAG, '1');
    }

    const activeTab = config.activeTab === null
        ? null
        : (config.activeTab || {
            id: 7,
            active: true,
            title: 'Playwright Documentation',
            url: 'https://playwright.dev/docs/intro'
        });

    const pageContent = config.pageContent ?? 'Playwright enables reliable end-to-end testing for modern web apps.';

    window.__novaTestEvents = {
        tabsCreated: [],
        tabMessages: [],
        runtimeMessages: []
    };

    window.browser = {
        storage: {
            local: {
                async get(keys) {
                    return readBucket(window.localStorage, LOCAL_PREFIX, keys);
                },
                async set(items) {
                    writeBucket(window.localStorage, LOCAL_PREFIX, items);
                },
                async remove(keys) {
                    removeBucket(window.localStorage, LOCAL_PREFIX, keys);
                }
            },
            session: {
                async get(keys) {
                    return readBucket(window.sessionStorage, SESSION_PREFIX, keys);
                },
                async set(items) {
                    writeBucket(window.sessionStorage, SESSION_PREFIX, items);
                },
                async remove(keys) {
                    removeBucket(window.sessionStorage, SESSION_PREFIX, keys);
                }
            }
        },
        tabs: {
            async query() {
                return activeTab ? [activeTab] : [];
            },
            async sendMessage(_tabId, msg) {
                window.__novaTestEvents.tabMessages.push(msg);
                if (msg && msg.action === 'getPageContent') {
                    return {
                        content: pageContent,
                        title: activeTab?.title || '',
                        url: activeTab?.url || ''
                    };
                }
                return {};
            },
            async create(opts) {
                window.__novaTestEvents.tabsCreated.push(opts);
                return { id: 99, ...opts };
            }
        },
        runtime: {
            getManifest() {
                return { chrome_url_overrides: { newtab: 'newtab.html' } };
            },
            getURL(path) {
                return `${window.location.origin}/${path}`;
            },
            async sendMessage(msg) {
                window.__novaTestEvents.runtimeMessages.push(msg);

                if (msg.action === 'getAPIKey') {
                    const session = readBucket(window.sessionStorage, SESSION_PREFIX, ['perplexityAPIKey']);
                    return { apiKey: session.perplexityAPIKey };
                }

                if (msg.action === 'saveAPIKey') {
                    writeBucket(window.sessionStorage, SESSION_PREFIX, { perplexityAPIKey: msg.apiKey });
                    return { success: true };
                }

                if (msg.action === 'checkNewTabStatus') {
                    return { enabled: true, url: `${window.location.origin}/newtab.html` };
                }

                if (msg.action === 'askAI') {
                    if (config.askAIUndefined) {
                        return undefined;
                    }
                    if (config.askAIError) {
                        return { error: config.askAIError };
                    }
                    if (msg.query && msg.query.includes('What is the main topic?')) {
                        return { answer: config.questionAnswer || '**Topic**: Automated browser verification.' };
                    }
                    return {
                        answer: config.summaryAnswer || '## Summary\n\n- **Reliable** testing across Chromium.\n- Fast feedback loop.'
                    };
                }

                if (msg.action === 'getSummaries') {
                    const { savedSummaries } = readBucket(window.localStorage, LOCAL_PREFIX, ['savedSummaries']);
                    return { summaries: Array.isArray(savedSummaries) ? savedSummaries : [] };
                }

                if (msg.action === 'saveSummary') {
                    const { savedSummaries } = readBucket(window.localStorage, LOCAL_PREFIX, ['savedSummaries']);
                    const list = Array.isArray(savedSummaries) ? savedSummaries : [];
                    const record = { ...msg.summary };
                    const next = [record, ...list.filter((item) => item && item.id !== record.id)];
                    writeBucket(window.localStorage, LOCAL_PREFIX, { savedSummaries: next });
                    return { success: true, summary: record, summaries: next };
                }

                if (msg.action === 'deleteSummary') {
                    const { savedSummaries } = readBucket(window.localStorage, LOCAL_PREFIX, ['savedSummaries']);
                    const list = Array.isArray(savedSummaries) ? savedSummaries : [];
                    const next = list.filter((item) => item && item.id !== msg.id);
                    writeBucket(window.localStorage, LOCAL_PREFIX, { savedSummaries: next });
                    return { success: true, deleted: true, summaries: next };
                }

                return { success: true };
            }
        }
    };
}

async function createExtensionContext(browserInstance, config = {}) {
    const context = await browserInstance.newContext();
    await context.addInitScript(installBrowserShim, config);

    await context.route('https://www.google.com/s2/favicons**', async (route) => {
        const reqUrl = route.request().url();
        if (config.brokenFaviconDomain && reqUrl.includes(config.brokenFaviconDomain)) {
            await route.fulfill({ status: 404, body: 'Not Found' });
            return;
        }
        await route.fulfill({
            status: 200,
            contentType: 'image/png',
            body: TRANSPARENT_PNG
        });
    });

    await context.route('https://api.perplexity.ai/**', async (route) => {
        if (config.perplexityStatus && config.perplexityStatus !== 200) {
            await route.fulfill({
                status: config.perplexityStatus,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Mock provider error' })
            });
            return;
        }
        const answerText = config.perplexityAnswer || '**Playwright** automates Chromium, Firefox, and WebKit.';
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                output: [
                    {
                        type: 'message',
                        role: 'assistant',
                        content: [{ type: 'output_text', text: answerText }]
                    },
                    {
                        type: 'search_results',
                        results: [{ url: 'https://playwright.dev/docs/intro' }]
                    }
                ]
            })
        });
    });

    return context;
}

describe('Nova Safari extension Playwright E2E', () => {
    let server;
    let baseUrl;
    let browserInstance;

    before(async () => {
        const started = await startResourcesServer();
        server = started.server;
        baseUrl = started.baseUrl;
        browserInstance = await chromium.launch({ headless: true });
    });

    after(async () => {
        await browserInstance?.close();
        await new Promise((resolveClose) => server?.close(resolveClose));
    });

    it('newtab: welcome API-key setup -> Save & Start -> search input visible', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/newtab.html`);
        await page.waitForSelector('.api-key-prompt');
        await page.fill('#apiKeyInput', 'pplx-e2e-newtab-key');
        await Promise.all([
            page.waitForNavigation(),
            page.click('#saveApiKeyBtn')
        ]);

        await page.waitForSelector('#searchInput');
        assert.equal(await page.locator('.api-key-prompt').count(), 0);
        assert.equal(await page.locator('#searchInput').isVisible(), true);

        await context.close();
    });

    it('newtab: Web/AI/Smart mode switching persists across reload', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/newtab.html`);
        const toggle = page.locator('#searchModeToggle');
        const toggleLabel = page.locator('#searchModeToggle span');
        const searchInput = page.locator('#searchInput');

        assert.equal(await toggleLabel.textContent(), 'Smart');
        assert.equal(await searchInput.getAttribute('placeholder'), 'Search or enter website name');

        await toggle.click();
        assert.equal(await toggleLabel.textContent(), 'AI');
        assert.equal(await searchInput.getAttribute('placeholder'), 'Ask AI anything...');

        await page.reload();
        assert.equal(await toggleLabel.textContent(), 'AI');

        await toggle.click();
        assert.equal(await toggleLabel.textContent(), 'Web');
        assert.equal(await searchInput.getAttribute('placeholder'), 'Search the web...');

        await toggle.click();
        assert.equal(await toggleLabel.textContent(), 'Smart');

        await context.close();
    });

    it('newtab: Favorites and Collections add, open, and persist across reload', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();

        const promptReplies = [
            'https://playwright.dev',
            'Playwright',
            'QA Bookmarks',
            '🔬'
        ];
        page.on('dialog', async (dialog) => {
            const reply = promptReplies.shift() ?? '';
            await dialog.accept(reply);
        });

        await page.goto(`${baseUrl}/newtab.html`);

        await page.click('#addFavorite');
        await page.waitForSelector('.favorite-item[href="https://playwright.dev"]');
        assert.equal(
            await page.locator('.favorite-item[href="https://playwright.dev"] .favorite-title').textContent(),
            'Playwright'
        );

        await page.click('#addCollection');
        const researchCard = page.locator('.collection-card', { hasText: 'QA Bookmarks' });
        await researchCard.waitFor();

        await page.reload();
        assert.equal(await page.locator('.favorite-item[href="https://playwright.dev"]').count(), 1);
        await researchCard.click();

        const modal = page.locator('#collectionModal');
        assert.equal(await modal.isVisible(), true);
        assert.match(await page.locator('#collectionTitle').textContent(), /QA Bookmarks/);

        await page.click('#closeCollectionBtn');
        assert.equal(await modal.isVisible(), false);

        await context.close();
    });

    it('newtab + popup: Search History persists across reload and clears from Settings', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                searchMode: 'ai'
            },
            initialSessionStorage: {
                perplexityAPIKey: 'pplx-seeded'
            }
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/newtab.html`);
        await page.fill('#searchInput', 'How does Playwright work?');
        await page.press('#searchInput', 'Enter');

        await page.waitForSelector('#resultsSection .result-card');
        assert.match(await page.locator('#resultsSection').textContent(), /Playwright automates Chromium/);

        await page.reload();
        assert.equal(
            await page.locator('#quickActions .quick-action[data-query="How does Playwright work?"]').count(),
            1
        );

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#settingsBtn');
        await page.click('#clearHistory');
        assert.equal(await page.locator('#clearHistory').textContent(), 'Cleared!');

        await page.goto(`${baseUrl}/newtab.html`);
        assert.equal(
            await page.locator('#quickActions .quick-action[data-query="How does Playwright work?"]').count(),
            0
        );
        assert.equal(
            await page.locator('#quickActions .quick-action', { hasText: "What's the weather today?" }).count(),
            1
        );

        await context.close();
    });

    it('popup: Summarize Page and Ask Question render sanitized Markdown with XSS escaped', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            summaryAnswer:
                '## Key Points\n\n**Safe** summary.\n\n<script>window.xssExecuted = true;</script><img src="x" onerror="window.xssExecuted = true">[Bad](javascript:alert(1))',
            questionAnswer: '**Answer**: The main topic is browser testing.'
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        assert.equal(await page.locator('#pageTitle').textContent(), 'Playwright Documentation');
        assert.equal(await page.locator('#pageUrl').textContent(), 'playwright.dev');

        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });

        assert.equal(await page.locator('#summaryText h2').textContent(), 'Key Points');
        assert.equal(await page.locator('#summaryText strong').textContent(), 'Safe');
        assert.equal(await page.evaluate(() => window.xssExecuted), undefined);
        assert.equal(await page.locator('#summaryText script').count(), 0);
        assert.equal(await page.locator('#summaryText img').count(), 0);
        assert.equal(await page.locator('#summaryText a[href^="javascript:"]').count(), 0);

        await page.fill('#aiQuery', 'What is the main topic?');
        assert.equal(await page.locator('#buttonText').textContent(), 'Ask Question');
        await page.click('#summarizeBtn');
        await page.waitForFunction(() =>
            document.getElementById('summaryText')?.textContent?.includes('The main topic is browser testing.')
        );

        await context.close();
    });

    it('popup: Save Summary -> Saved Summaries list -> Reopen -> Delete persists across reload', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });

        await page.click('#saveSummaryBtn');
        assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Saved');
        assert.equal(await page.locator('#savedSummariesCount').textContent(), '1');
        assert.equal(await page.locator('#savedSummariesList .saved-summary-item').count(), 1);

        await page.reload();
        assert.equal(await page.locator('#summaryContainer').isVisible(), false);
        assert.equal(await page.locator('#savedSummariesCount').textContent(), '1');

        await page.click('.saved-summary-open');
        assert.equal(await page.locator('#summaryContainer').isVisible(), true);
        assert.match(await page.locator('#summaryText').textContent(), /Reliable testing across Chromium/);
        assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Saved');

        await page.click('.saved-summary-delete');
        assert.equal(await page.locator('#savedSummariesCount').textContent(), '0');
        assert.equal(await page.locator('#savedSummariesEmpty').isVisible(), true);
        assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Save Summary');

        await page.reload();
        assert.equal(await page.locator('#savedSummariesCount').textContent(), '0');
        assert.equal(await page.locator('#savedSummariesEmpty').isVisible(), true);

        await context.close();
    });

    it('popup: Settings modal opens, saves API key, and persists across reload', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#settingsBtn');
        assert.equal(await page.locator('#settingsModal').isVisible(), true);

        await page.fill('#apiKey', 'pplx-popup-key-999');
        await page.click('#saveApiKey');
        assert.equal(await page.locator('#saveApiKey').textContent(), 'Saved!');

        await page.click('#closeSettings');
        assert.equal(await page.locator('#settingsModal').isVisible(), false);

        await page.reload();
        await page.click('#settingsBtn');
        assert.equal(await page.locator('#apiKey').inputValue(), 'pplx-popup-key-999');

        await context.close();
    });

    it('content.js: extracts visible multi-article text in Chromium while skipping hidden elements and preserving block spacing', async () => {
        const context = await browserInstance.newContext();
        const page = await context.newPage();

        await page.setContent(`
            <!doctype html>
            <html>
                <head>
                    <title>Multi Article Feed</title>
                    <style>.is-hidden { display: none; }</style>
                </head>
                <body>
                    <nav>Site Navigation</nav>
                    <div style="display: none"><article><p>Hidden modal article</p></article></div>
                    <aside><article><p>Sidebar promo article</p></article></aside>
                    <article>
                        <h1>First Heading</h1><p>First paragraph.</p>
                        <ul><li>Alpha</li><li>Beta</li></ul>
                        <div class="is-hidden">Hidden CSS secret</div>
                        <div style="visibility: hidden">Invisible secret</div>
                        <div hidden>Hidden attr secret</div>
                        <noscript>NoScript fallback</noscript>
                        <template>Template secret</template>
                        <article><p>Nested reply once</p></article>
                    </article>
                    <article>
                        <h2>Second Article</h2><p>Second body.</p>
                    </article>
                </body>
            </html>
        `);

        await page.evaluate(() => {
            window.__contentListener = null;
            window.browser = {
                runtime: {
                    onMessage: {
                        addListener(fn) {
                            window.__contentListener = fn;
                        }
                    }
                }
            };
        });
        await page.addScriptTag({ path: resolve(resourcesDir, 'content.js') });

        const extracted = await page.evaluate(() => new Promise((resolvePromise) => {
            window.__contentListener({ action: 'getPageContent' }, {}, resolvePromise);
        }));

        assert.equal(extracted.title, 'Multi Article Feed');
        assert.match(extracted.content, /First Heading First paragraph\./);
        assert.match(extracted.content, /Alpha Beta/);
        assert.match(extracted.content, /Second Article Second body\./);
        assert.equal(extracted.content.split('Nested reply once').length - 1, 1);
        for (const leaked of ['Site Navigation', 'Hidden modal article', 'Sidebar promo article', 'Hidden CSS secret', 'Invisible secret', 'Hidden attr secret', 'NoScript fallback', 'Template secret']) {
            assert.equal(extracted.content.includes(leaked), false, `must exclude: ${leaked}`);
        }

        await context.close();
    });

    it('newtab: Favorites edit/delete to empty state and invalid URL rejection keep Add control usable', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                favorites: [{ id: 501, title: 'Docs', url: 'https://example.com/docs', icon: '📘' }]
            },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();

        const alerts = [];
        const promptReplies = ['javascript:alert(1)', 'https://nova.example', 'Nova Home'];
        page.on('dialog', async (dialog) => {
            if (dialog.type() === 'alert') {
                alerts.push(dialog.message());
                await dialog.accept();
            } else {
                await dialog.accept(promptReplies.shift() ?? '');
            }
        });

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`${baseUrl}/newtab.html`);
        await page.click('#addFavorite');
        assert.equal(alerts.length, 1);
        assert.match(alerts[0], /valid http:\/\/ or https:\/\//i);
        assert.equal(await page.locator('.favorite-item[data-id]').count(), 1);

        await page.click('#editFavorites');
        await page.click('.favorite-item[data-id="501"] .delete-favorite');
        await page.waitForFunction(() => document.querySelectorAll('.favorite-item[data-id]').length === 0);
        assert.equal(await page.locator('.favorite-item[data-id]').count(), 0);
        assert.equal(await page.locator('#addFavorite').isVisible(), true);

        await page.reload();
        assert.equal(await page.locator('.favorite-item[data-id]').count(), 0);
        assert.equal(await page.locator('#addFavorite').isVisible(), true);

        await page.click('#addFavorite');
        await page.waitForSelector('.favorite-item[href="https://nova.example"]');
        assert.equal(await page.locator('.favorite-item[href="https://nova.example"] .favorite-title').textContent(), 'Nova Home');

        await context.close();
    });

    it('newtab: Manage Collections stays open on delete to empty state and picker updates card count immediately', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                searchMode: 'ai',
                collections: [{ id: 701, name: 'Research', icon: '🔬', count: 0, queries: [] }]
            },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();

        const alerts = [];
        page.on('dialog', async (dialog) => {
            if (dialog.type() === 'prompt') {
                await dialog.accept('1');
            } else if (dialog.type() === 'confirm') {
                await dialog.accept();
            } else {
                alerts.push(dialog.message());
                await dialog.accept();
            }
        });

        await page.goto(`${baseUrl}/newtab.html`);
        assert.equal(await page.locator('#searchInput').getAttribute('placeholder'), 'Ask AI anything...');

        await page.fill('#searchInput', 'How does Swift concurrency work?');
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('#resultsSection .add-to-collection');

        await page.click('#resultsSection .add-to-collection');
        await page.waitForFunction(
            () => document.querySelector('.collection-card[data-collection-id="701"] .collection-count')?.textContent === '1 items'
        );
        assert.equal(
            await page.locator('.collection-card[data-collection-id="701"] .collection-count').textContent(),
            '1 items'
        );

        await page.click('.collection-card[data-collection-id="701"]');
        assert.equal(await page.locator('#collectionModal').isVisible(), true);
        assert.match(await page.locator('#collectionContent').textContent(), /How does Swift concurrency work\?/);
        await page.click('#closeCollectionBtn');

        await page.click('#manageCollections');
        assert.equal(await page.locator('#collectionModal').isVisible(), true);
        await page.locator('#collectionContent button', { hasText: 'Delete' }).click();

        await page.waitForFunction(() =>
            document.getElementById('collectionContent')?.textContent?.includes('No collections yet.')
        );
        assert.equal(await page.locator('#collectionModal').isVisible(), true);
        assert.match(await page.locator('#collectionContent').textContent(), /No collections yet\./);
        await page.click('#closeCollectionBtn');

        await page.reload();
        assert.equal(await page.locator('#addCollection').isVisible(), true);
        assert.equal(await page.locator('#manageCollections').isVisible(), true);

        await context.close();
    });

    it('newtab: URL-prefix queries with words search cleanly, Frequently Visited fallback only shows on broken favicon, and API 401 renders error card', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                searchMode: 'smart',
                frequentlyVisited: [
                    { url: 'https://working.example/home', title: 'Working', visits: 5 },
                    { url: 'https://broken.example/home', title: 'Broken', visits: 4 }
                ]
            },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            brokenFaviconDomain: 'broken.example',
            perplexityStatus: 401
        });
        const page = await context.newPage();

        let capturedGoogleUrl = null;
        await context.route('https://www.google.com/search**', async (route) => {
            capturedGoogleUrl = route.request().url();
            await route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Search OK</body></html>' });
        });

        await page.goto(`${baseUrl}/newtab.html`);

        // Working favicon hides fallback initial; broken favicon reveals it
        await page.waitForFunction(() => {
            const brokenImg = document.querySelector('.site-preview[data-url="https://broken.example/home"] img');
            return brokenImg && brokenImg.style.display === 'none';
        });
        assert.equal(
            await page.locator('.site-preview[data-url="https://working.example/home"] .site-preview-fallback').isVisible(),
            false
        );
        assert.equal(
            await page.locator('.site-preview[data-url="https://broken.example/home"] .site-preview-fallback').isVisible(),
            true
        );

        // Perplexity 401 renders actionable error card and hides spinner
        await page.fill('#searchInput', 'Why did my API key fail?');
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('#resultsSection .result-card');
        assert.match(await page.locator('#resultsSection').textContent(), /Invalid or expired API key \(401\)/);
        assert.equal(await page.locator('#loadingContainer').isVisible(), false);

        // Multi-word query starting with https:// routes to Google search instead of unsafe-URL error
        await page.fill('#searchInput', 'https://example.com is down');
        await Promise.all([
            page.waitForURL('https://www.google.com/search**'),
            page.press('#searchInput', 'Enter')
        ]);
        assert.equal(
            capturedGoogleUrl,
            'https://www.google.com/search?q=https%3A%2F%2Fexample.com%20is%20down'
        );

        await context.close();
    });

    it('popup: Q&A context boundary avoids tab leaks, Markdown preserves underscored URLs/multi-lists/bullets, and error paths surface cleanly', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            pageContent: 'CONFIDENTIAL_TAB_BODY',
            summaryAnswer:
                '## Pros\n- Fast\n\n## Cons\n* Use *italic* here\n\nSee [Wiki](https://en.wikipedia.org/wiki/Barack_Obama_presidency) and `my_func_name()`.'
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);

        // General question containing "here" inside "Where" must NOT read tab content
        await page.fill('#aiQuery', 'Where is Paris?');
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });

        const afterGeneral = await page.evaluate(() => ({
            tabMessages: window.__novaTestEvents.tabMessages,
            askMessages: window.__novaTestEvents.runtimeMessages.filter((m) => m.action === 'askAI')
        }));
        assert.equal(afterGeneral.tabMessages.length, 0);
        assert.equal(afterGeneral.askMessages[0].query, 'Where is Paris?');
        assert.equal(afterGeneral.askMessages[0].query.includes('CONFIDENTIAL_TAB_BODY'), false);

        // Markdown rendering assertions on the rendered summary
        assert.equal(
            await page.locator('#summaryText a').getAttribute('href'),
            'https://en.wikipedia.org/wiki/Barack_Obama_presidency'
        );
        assert.equal(await page.locator('#summaryText code').textContent(), 'my_func_name()');
        assert.equal(await page.locator('#summaryText ul').count(), 2);
        assert.equal(await page.locator('#summaryText ul h2').count(), 0);
        assert.equal(await page.locator('#summaryText li em').textContent(), 'italic');

        // Placeholder-style page question MUST attach page context
        await page.fill('#aiQuery', 'What are the key points?');
        await page.click('#summarizeBtn');
        await page.waitForFunction(() =>
            window.__novaTestEvents.runtimeMessages.filter((m) => m.action === 'askAI').length === 2
        );
        const afterPageQ = await page.evaluate(() => ({
            tabMessages: window.__novaTestEvents.tabMessages,
            askMessages: window.__novaTestEvents.runtimeMessages.filter((m) => m.action === 'askAI')
        }));
        assert.equal(afterPageQ.tabMessages.length, 1);
        assert.match(afterPageQ.askMessages[1].query, /CONFIDENTIAL_TAB_BODY/);

        await context.close();

        // Undefined askAI response surfaces clean error and re-enables button
        const errContext = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            askAIUndefined: true
        });
        const errPage = await errContext.newPage();
        await errPage.goto(`${baseUrl}/popup.html`);
        await errPage.click('#summarizeBtn');
        await errPage.waitForSelector('#errorContainer', { state: 'visible' });
        assert.equal(await errPage.locator('#errorMessage').textContent(), 'Could not get AI response');
        assert.equal(await errPage.locator('#summarizeBtn').isDisabled(), false);
        await errContext.close();
    });
});
