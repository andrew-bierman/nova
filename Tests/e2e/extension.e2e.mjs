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

    const activeTab = config.activeTab || {
        id: 7,
        active: true,
        title: 'Playwright Documentation',
        url: 'https://playwright.dev/docs/intro'
    };

    const pageContent = config.pageContent || 'Playwright enables reliable end-to-end testing for modern web apps.';

    window.__novaTestEvents = {
        tabsCreated: [],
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
                return [activeTab];
            },
            async sendMessage(_tabId, msg) {
                if (msg && msg.action === 'getPageContent') {
                    return {
                        content: pageContent,
                        title: activeTab.title,
                        url: activeTab.url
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
                    const local = readBucket(window.localStorage, LOCAL_PREFIX, ['perplexityAPIKey']);
                    return { apiKey: session.perplexityAPIKey ?? local.perplexityAPIKey };
                }

                if (msg.action === 'saveAPIKey') {
                    writeBucket(window.sessionStorage, SESSION_PREFIX, { perplexityAPIKey: msg.apiKey });
                    writeBucket(window.localStorage, LOCAL_PREFIX, { perplexityAPIKey: msg.apiKey });
                    return { success: true };
                }

                if (msg.action === 'checkNewTabStatus') {
                    return { enabled: true, url: `${window.location.origin}/newtab.html` };
                }

                if (msg.action === 'askAI') {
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
        await route.fulfill({
            status: 200,
            contentType: 'image/png',
            body: TRANSPARENT_PNG
        });
    });

    await context.route('https://api.perplexity.ai/**', async (route) => {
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
            initialLocalStorage: { perplexityAPIKey: 'pplx-seeded' }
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
            initialLocalStorage: { perplexityAPIKey: 'pplx-seeded' }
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
                perplexityAPIKey: 'pplx-seeded',
                searchMode: 'ai'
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
            initialLocalStorage: { perplexityAPIKey: 'pplx-seeded' },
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
            initialLocalStorage: { perplexityAPIKey: 'pplx-seeded' }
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
});
