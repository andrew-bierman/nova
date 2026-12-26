import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { loadExtension } from './browser-shim.mjs';

let baseUrl;
/** Requests that left for a host the running test did not mock. */
let strayRequests = [];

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

/**
 * Opens a browser context with the extension loaded and only the AI provider mocked.
 *
 * `perplexityAnswer` is the provider's reply, or a function from the prompt to a reply.
 * `perplexityHangs` leaves provider requests open. Requests sent to the provider are on
 * `context.providerRequests`.
 */
async function createExtensionContext(browserInstance, config = {}) {
    const context = await browserInstance.newContext();
    context.setDefaultTimeout(10_000);
    context.providerRequests = [];

    // Anything a test does not mock stays off the network and fails that test
    await context.route((url) => url.origin !== baseUrl, async (route) => {
        strayRequests.push(route.request().url());
        await route.abort();
    });

    await context.route('https://api.perplexity.ai/**', async (route) => {
        const request = route.request();
        const body = request.postDataJSON();
        context.providerRequests.push({ url: request.url(), headers: request.headers(), body });
        if (config.perplexityHangs) {
            return;
        }
        if (config.perplexityStatus && config.perplexityStatus !== 200) {
            await route.fulfill({
                status: config.perplexityStatus,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Mock provider error' })
            });
            return;
        }
        const prompt = body.input ?? body.messages.at(-1).content;
        const answerText = typeof config.perplexityAnswer === 'function'
            ? config.perplexityAnswer(prompt)
            : config.perplexityAnswer || '**Playwright** automates Chromium, Firefox, and WebKit.';
        const reply = request.url().endsWith('/chat/completions')
            ? { choices: [{ message: { role: 'assistant', content: answerText } }] }
            : {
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
            };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply) });
    });

    const { backgroundPage } = await loadExtension(context, { ...config, baseUrl, resourcesDir });
    context.backgroundPage = backgroundPage;
    return context;
}

/**
 * Retries an assertion until it holds. Messages and storage cross between pages, so the
 * result of a click or a load arrives a moment later.
 */
async function eventually(check, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        try {
            return await check();
        } catch (error) {
            if (Date.now() >= deadline) throw error;
            await new Promise((resolveWait) => setTimeout(resolveWait, 25));
        }
    }
}

const SUMMARY_ANSWER = '## Summary\n\n- **Reliable** testing across Chromium.\n- Fast feedback loop.';

describe('Nova Safari extension Playwright E2E', () => {
    let server;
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

    beforeEach(() => {
        strayRequests = [];
    });

    afterEach(() => {
        assert.deepEqual(strayRequests, []);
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
        await eventually(async () => assert.equal(await page.locator('.api-key-prompt').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#searchInput').isVisible(), true));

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

        await eventually(async () => assert.equal(await toggleLabel.textContent(), 'Smart'));
        await eventually(async () => assert.equal(await searchInput.getAttribute('placeholder'), 'Search or enter website name'));

        await toggle.click();
        await eventually(async () => assert.equal(await toggleLabel.textContent(), 'AI'));
        await eventually(async () => assert.equal(await searchInput.getAttribute('placeholder'), 'Ask AI anything...'));

        await page.reload();
        await eventually(async () => assert.equal(await toggleLabel.textContent(), 'AI'));

        await toggle.click();
        await eventually(async () => assert.equal(await toggleLabel.textContent(), 'Web'));
        await eventually(async () => assert.equal(await searchInput.getAttribute('placeholder'), 'Search the web...'));

        await toggle.click();
        await eventually(async () => assert.equal(await toggleLabel.textContent(), 'Smart'));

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
        await eventually(async () => assert.equal(
            await page.locator('.favorite-item[href="https://playwright.dev"] .favorite-title').textContent(),
            'Playwright'
        ));

        await page.click('#addCollection');
        const researchCard = page.locator('.collection-card', { hasText: 'QA Bookmarks' });
        await researchCard.waitFor();

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('.favorite-item[href="https://playwright.dev"]').count(), 1));
        await researchCard.click();

        const modal = page.locator('#collectionModal');
        await eventually(async () => assert.equal(await modal.isVisible(), true));
        await eventually(async () => assert.match(await page.locator('#collectionTitle').textContent(), /QA Bookmarks/));

        await page.click('#closeCollectionBtn');
        await eventually(async () => assert.equal(await modal.isVisible(), false));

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
        await eventually(async () => assert.match(await page.locator('#resultsSection').textContent(), /Playwright automates Chromium/));

        await page.reload();
        await eventually(async () => assert.equal(
            await page.locator('#quickActions .quick-action[data-query="How does Playwright work?"]').count(),
            1
        ));

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#settingsBtn');
        await page.click('#clearHistory');
        await eventually(async () => assert.equal(await page.locator('#clearHistory').textContent(), 'Cleared!'));

        await page.goto(`${baseUrl}/newtab.html`);
        await eventually(async () => assert.equal(
            await page.locator('#quickActions .quick-action[data-query="How does Playwright work?"]').count(),
            0
        ));
        await eventually(async () => assert.equal(
            await page.locator('#quickActions .quick-action', { hasText: "What's the weather today?" }).count(),
            1
        ));

        await context.close();
    });

    it('newtab: history cleared from Settings stays cleared after a search in an older tab', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { searchMode: 'web', searchHistory: ['old search'] },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        await context.route('https://www.google.com/search**', (route) => route.fulfill({ contentType: 'text/html', body: 'Results' }));
        const olderTab = await context.newPage();
        await olderTab.goto(`${baseUrl}/newtab.html`);
        await olderTab.waitForSelector('#quickActions .quick-action[data-query="old search"]');

        const popup = await context.newPage();
        await popup.goto(`${baseUrl}/popup.html`);
        await popup.click('#settingsBtn');
        await popup.click('#clearHistory');
        await eventually(async () => assert.equal(await popup.locator('#clearHistory').textContent(), 'Cleared!'));

        await olderTab.fill('#searchInput', 'chart datum');
        await olderTab.press('#searchInput', 'Enter');
        await olderTab.waitForURL('https://www.google.com/search?q=chart%20datum');
        await eventually(async () => assert.deepEqual(
            await popup.evaluate(() => browser.storage.local.get(['searchHistory'])),
            { searchHistory: ['chart datum'] }));
        await context.close();
    });

    it('popup: Summarize Page and Ask Question render sanitized Markdown with XSS escaped', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityAnswer: (prompt) => prompt.includes('What is the main topic?')
                ? '**Answer**: The main topic is browser testing.'
                : '## Key Points\n\n**Safe** summary.\n\n<script>window.xssExecuted = true;</script><img src="x" onerror="window.xssExecuted = true">[Bad](javascript:alert(1))'
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await eventually(async () => assert.equal(await page.locator('#pageTitle').textContent(), 'Playwright Documentation'));
        await eventually(async () => assert.equal(await page.locator('#pageUrl').textContent(), 'playwright.dev'));

        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });

        await eventually(async () => assert.equal(await page.locator('#summaryText h2').textContent(), 'Key Points'));
        await eventually(async () => assert.equal(await page.locator('#summaryText strong').textContent(), 'Safe'));
        await eventually(async () => assert.equal(await page.evaluate(() => window.xssExecuted), undefined));
        await eventually(async () => assert.equal(await page.locator('#summaryText script').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#summaryText img').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#summaryText a[href^="javascript:"]').count(), 0));

        await page.fill('#aiQuery', 'What is the main topic?');
        await eventually(async () => assert.equal(await page.locator('#buttonText').textContent(), 'Ask Question'));
        await page.click('#summarizeBtn');
        await page.waitForFunction(() =>
            document.getElementById('summaryText')?.textContent?.includes('The main topic is browser testing.')
        );

        await context.close();
    });

    it('popup: Save Summary -> Saved Summaries list -> Reopen -> Delete persists across reload', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityAnswer: SUMMARY_ANSWER
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });

        await page.click('#saveSummaryBtn');
        await eventually(async () => assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Saved'));
        await eventually(async () => assert.equal(await page.locator('#savedSummariesCount').textContent(), '1'));
        await eventually(async () => assert.equal(await page.locator('#savedSummariesList .saved-summary-item').count(), 1));

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('#summaryContainer').isVisible(), false));
        await eventually(async () => assert.equal(await page.locator('#savedSummariesCount').textContent(), '1'));

        await page.click('.saved-summary-open');
        await eventually(async () => assert.equal(await page.locator('#summaryContainer').isVisible(), true));
        await eventually(async () => assert.match(await page.locator('#summaryText').textContent(), /Reliable testing across Chromium/));
        await eventually(async () => assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Saved'));

        await page.click('.saved-summary-delete');
        await eventually(async () => assert.equal(await page.locator('#savedSummariesCount').textContent(), '0'));
        await eventually(async () => assert.equal(await page.locator('#savedSummariesEmpty').isVisible(), true));
        await eventually(async () => assert.equal(await page.locator('#saveSummaryBtn span').textContent(), 'Save Summary'));

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('#savedSummariesCount').textContent(), '0'));
        await eventually(async () => assert.equal(await page.locator('#savedSummariesEmpty').isVisible(), true));

        await context.close();
    });

    it('popup: Settings modal opens, saves API key, and persists across reload', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#settingsBtn');
        await eventually(async () => assert.equal(await page.locator('#settingsModal').isVisible(), true));

        await page.fill('#apiKey', 'pplx-popup-key-999');
        await page.click('#saveApiKey');
        await eventually(async () => assert.equal(await page.locator('#saveApiKey').textContent(), 'Saved!'));

        await page.click('#closeSettings');
        await eventually(async () => assert.equal(await page.locator('#settingsModal').isVisible(), false));

        await page.reload();
        await page.click('#settingsBtn');
        await eventually(async () => assert.equal(await page.locator('#apiKey').inputValue(), 'pplx-popup-key-999'));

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
        await eventually(() => assert.equal(alerts.length, 1));
        await eventually(() => assert.match(alerts[0], /valid http:\/\/ or https:\/\//i));
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 1));

        await page.click('#editFavorites');
        await page.click('.favorite-item[data-id="501"] .delete-favorite');
        await page.waitForFunction(() => document.querySelectorAll('.favorite-item[data-id]').length === 0);
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#addFavorite').isVisible(), true));

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#addFavorite').isVisible(), true));

        await page.click('#addFavorite');
        await page.waitForSelector('.favorite-item[href="https://nova.example"]');
        await eventually(async () => assert.equal(await page.locator('.favorite-item[href="https://nova.example"] .favorite-title').textContent(), 'Nova Home'));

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
        await eventually(async () => assert.equal(await page.locator('#searchInput').getAttribute('placeholder'), 'Ask AI anything...'));

        await page.fill('#searchInput', 'How does Swift concurrency work?');
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('#resultsSection .add-to-collection');

        await page.click('#resultsSection .add-to-collection');
        await page.waitForFunction(
            () => document.querySelector('.collection-card[data-collection-id="701"] .collection-count')?.textContent === '1 items'
        );
        await eventually(async () => assert.equal(
            await page.locator('.collection-card[data-collection-id="701"] .collection-count').textContent(),
            '1 items'
        ));

        await page.click('.collection-card[data-collection-id="701"]');
        await eventually(async () => assert.equal(await page.locator('#collectionModal').isVisible(), true));
        await eventually(async () => assert.match(await page.locator('#collectionContent').textContent(), /How does Swift concurrency work\?/));
        await page.click('#closeCollectionBtn');

        await page.click('#manageCollections');
        await eventually(async () => assert.equal(await page.locator('#collectionModal').isVisible(), true));
        await page.locator('#collectionContent button', { hasText: 'Delete' }).click();

        await page.waitForFunction(() =>
            document.getElementById('collectionContent')?.textContent?.includes('No collections yet.')
        );
        await eventually(async () => assert.equal(await page.locator('#collectionModal').isVisible(), true));
        await eventually(async () => assert.match(await page.locator('#collectionContent').textContent(), /No collections yet\./));
        await page.click('#closeCollectionBtn');

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('#addCollection').isVisible(), true));
        await eventually(async () => assert.equal(await page.locator('#manageCollections').isVisible(), true));

        await context.close();
    });

    const webSearchContext = () => createExtensionContext(browserInstance, {
        initialLocalStorage: {
            searchMode: 'web',
            collections: [{ id: 801, name: 'Research', icon: '🔬', count: 0, queries: [] }]
        },
        initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
    });

    // Opening a collection makes it active only while its dialog is up, so the keyboard
    // is the way from there to the search field
    const searchWithCollectionOpen = async (page, query) => {
        await page.click('.collection-card[data-collection-id="801"]');
        for (let step = 0; step < 30; step += 1) {
            await page.keyboard.press('Shift+Tab');
            if (await page.evaluate(() => document.activeElement?.id === 'searchInput')) break;
        }
        await page.keyboard.type(query);
        await page.keyboard.press('Enter');
    };

    it('newtab: a web search saves to the active collection before leaving the page', async () => {
        const context = await webSearchContext();
        await context.route('https://www.google.com/search**', (route) => route.fulfill({ contentType: 'text/html', body: 'Results' }));
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        let reportLeaving;
        const leaving = new Promise((resolveLeaving) => { reportLeaving = resolveLeaving; });
        await page.exposeFunction('reportLeaving', (saved) => reportLeaving(saved));
        await page.evaluate(() => {
            let saved = false;
            const set = browser.storage.local.set;
            browser.storage.local.set = async (items) => {
                await set(items);
                if ('collections' in items) saved = true;
            };
            // Fires as the page sets out, so it sees whether the write had finished by then
            navigation.addEventListener('navigate', () => window.reportLeaving(saved));
        });

        await searchWithCollectionOpen(page, 'chart datum');
        assert.equal(await leaving, true, 'the page started leaving before the collection was saved');
        await page.waitForURL('https://www.google.com/search?q=chart%20datum');

        await page.goto(`${baseUrl}/newtab.html`);
        await page.click('.collection-card[data-collection-id="801"]');
        assert.deepEqual(await page.locator('#collectionContent .query-text').allTextContents(), ['chart datum']);
        await context.close();
    });

    it('newtab: a web search still opens when the collection cannot be saved', async () => {
        const context = await webSearchContext();
        await context.route('https://www.google.com/search**', (route) => route.fulfill({ contentType: 'text/html', body: 'Results' }));
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        await page.evaluate(() => {
            const set = browser.storage.local.set;
            browser.storage.local.set = async (items) => {
                if ('collections' in items) throw new Error('Storage is full');
                return set(items);
            };
        });

        await searchWithCollectionOpen(page, 'spring tides');
        await page.waitForURL('https://www.google.com/search?q=spring%20tides');
        await context.close();
    });

    it('newtab: URL-prefix queries with words search cleanly, every site shows a local icon, and API 401 renders error card', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                searchMode: 'smart',
                favorites: [
                    { id: 1, title: 'Harbor', url: 'https://harbor.example', icon: '⚓' },
                    { id: 2, title: 'lighthouse', url: 'https://lighthouse.example' }
                ],
                frequentlyVisited: [
                    { url: 'https://working.example/home', title: 'Working', visits: 5 },
                    { url: 'https://broken.example/home', title: 'Broken', visits: 4 }
                ]
            },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityStatus: 401
        });
        const page = await context.newPage();

        let capturedGoogleUrl = null;
        await context.route('https://www.google.com/search**', async (route) => {
            capturedGoogleUrl = route.request().url();
            await route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Search OK</body></html>' });
        });

        await page.goto(`${baseUrl}/newtab.html`);

        // Icons come from the page itself: an emoji, or the first letter of the name
        const icon = (selector) => page.locator(selector).textContent().then((text) => text.trim());
        await eventually(async () => assert.equal(await icon('.favorite-item[data-id="1"] .favorite-icon'), '⚓'));
        assert.equal(await icon('.favorite-item[data-id="2"] .favorite-icon'), 'L');
        assert.equal(await icon('.site-preview[data-url="https://working.example/home"] .site-preview-image'), 'W');
        assert.equal(await page.locator('.site-preview .site-initial').first().isVisible(), true);

        // Perplexity 401 renders actionable error card and hides spinner
        await page.fill('#searchInput', 'Why did my API key fail?');
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('#resultsSection .result-card');
        await eventually(async () => assert.match(await page.locator('#resultsSection').textContent(), /Invalid or expired API key \(401\)/));
        await eventually(async () => assert.equal(await page.locator('#loadingContainer').isVisible(), false));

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
            perplexityAnswer:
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
        assert.equal(context.providerRequests[0].body.input, 'Where is Paris?');

        // Markdown rendering assertions on the rendered summary
        await eventually(async () => assert.equal(
            await page.locator('#summaryText a').getAttribute('href'),
            'https://en.wikipedia.org/wiki/Barack_Obama_presidency'
        ));
        await eventually(async () => assert.equal(await page.locator('#summaryText code').textContent(), 'my_func_name()'));
        await eventually(async () => assert.equal(await page.locator('#summaryText ul').count(), 2));
        await eventually(async () => assert.equal(await page.locator('#summaryText ul h2').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#summaryText li em').textContent(), 'italic'));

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
        await eventually(() => assert.equal(context.providerRequests.length, 2));
        assert.match(context.providerRequests[1].body.input, /CONFIDENTIAL_TAB_BODY/);

        await context.close();

        // Undefined askAI response surfaces clean error and re-enables button
        const errContext = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            unansweredActions: ['askAI']
        });
        const errPage = await errContext.newPage();
        await errPage.goto(`${baseUrl}/popup.html`);
        await errPage.click('#summarizeBtn');
        await errPage.waitForSelector('#errorContainer', { state: 'visible' });
        await eventually(async () => assert.equal(await errPage.locator('#errorMessage').textContent(), 'Could not get AI response'));
        await eventually(async () => assert.equal(await errPage.locator('#summarizeBtn').isDisabled(), false));
        await errContext.close();
    });

    it('popup: page text read by content.js reaches the provider and its answer renders', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            activeTab: { id: 12, active: true, title: 'Harbor Notes', url: 'https://harbor.example/notes' },
            pageHtml: `<!doctype html><html><head><title>Harbor Notes</title></head><body>
                <nav>Harbor navigation</nav>
                <article><h1>Tides</h1><p>High water is at noon.</p><p hidden>Hidden draft</p></article>
                </body></html>`,
            perplexityAnswer: '**High water** is at noon.'
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });
        assert.equal(await page.locator('#summaryText').textContent(), 'High water is at noon.');

        assert.equal(context.providerRequests.length, 1);
        const [request] = context.providerRequests;
        assert.equal(request.headers.authorization, 'Bearer pplx-seeded');
        assert.match(request.body.input, /Tides High water is at noon\./);
        assert.doesNotMatch(request.body.input, /Harbor navigation|Hidden draft/);

        await context.close();
    });

    it('popup: the provider sees a page address without credentials, query or fragment', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            activeTab: { id: 14, active: true, title: 'Site Doc', url: 'https://user:pw@site.test/doc?token=abc#x' },
            pageContent: 'Opening hours are nine to five.'
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/popup.html`);

        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });
        await page.fill('#aiQuery', 'What are the key points?');
        await page.click('#summarizeBtn');
        await eventually(() => assert.equal(context.providerRequests.length, 2));

        for (const request of context.providerRequests) {
            assert.match(request.body.input, /https:\/\/site\.test\/doc\n/);
            assert.match(request.body.input, /Opening hours are nine to five\./);
            assert.doesNotMatch(JSON.stringify(request), /pw|token|#x/);
        }

        await context.close();
    });

    it('popup: "Include this page" shows and decides what a question shares', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            activeTab: { id: 15, active: true, title: 'PRIVATE_TITLE', url: 'https://site.test/private-path' },
            pageContent: 'PRIVATE_BODY'
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/popup.html`);
        const includePage = page.getByRole('checkbox', { name: 'Include this page' });
        const note = page.locator('#sharingNote');
        const ask = async (count) => {
            await page.click('#summarizeBtn');
            await eventually(() => assert.equal(context.providerRequests.length, count));
            await page.waitForSelector('#summaryContainer', { state: 'visible' });
            return context.providerRequests.at(-1).body.input;
        };

        // A summary always uses the page, so there is nothing to turn off
        assert.equal(await includePage.isVisible(), false);
        assert.match(await note.textContent(), /page's title, address and text/);

        // A question about the page starts with it included, and the person can leave it out
        await page.fill('#aiQuery', 'What does this page say?');
        assert.equal(await includePage.isChecked(), true);
        await includePage.uncheck();
        assert.match(await note.textContent(), /only your question/);
        assert.equal(await ask(1), 'What does this page say?');

        // An unrelated question starts without the page, and the person can add it
        await page.fill('#aiQuery', '');
        await page.fill('#aiQuery', 'Where is Paris?');
        assert.equal(await includePage.isChecked(), false);
        await includePage.check();
        assert.match(await note.textContent(), /page's title, address and text/);
        assert.match(await ask(2), /^Where is Paris\?[^]*PRIVATE_TITLE[^]*private-path[^]*PRIVATE_BODY/);

        await context.close();
    });

    it('popup: a page that blocks content scripts gets a clear message and sends nothing', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            activeTab: { id: 16, active: true, title: 'Start Page', url: 'about:blank' }
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/popup.html`);

        await page.fill('#aiQuery', 'What does this page say?');
        await page.click('#summarizeBtn');
        await page.waitForSelector('#errorContainer', { state: 'visible' });
        assert.match(await page.locator('#errorMessage').textContent(), /can't read this page.*Include this page/);
        assert.equal(context.providerRequests.length, 0);

        // Following the message works
        await page.getByRole('checkbox', { name: 'Include this page' }).uncheck();
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });
        assert.equal(context.providerRequests[0].body.input, 'What does this page say?');

        await context.close();
    });

    it('popup: a missing API key shows the background message and sends nothing', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#summarizeBtn');
        await page.waitForSelector('#errorContainer', { state: 'visible' });
        assert.equal(await page.locator('#errorMessage').textContent(), 'API key not configured');
        assert.equal(context.providerRequests.length, 0);

        await context.close();
    });

    for (const [status, message] of [
        [401, 'Invalid or expired API key (401)'],
        [429, 'Rate limit exceeded. Please try again later (429)']
    ]) {
        it(`popup: provider ${status} shows its own error`, async () => {
            const context = await createExtensionContext(browserInstance, {
                initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
                perplexityStatus: status
            });
            const page = await context.newPage();

            await page.goto(`${baseUrl}/popup.html`);
            await page.click('#summarizeBtn');
            await page.waitForSelector('#errorContainer', { state: 'visible' });
            assert.equal(await page.locator('#errorMessage').textContent(), message);
            assert.equal(await page.locator('#summarizeBtn').isDisabled(), false);

            await context.close();
        });
    }

    it('popup: a provider that never answers times out with its own error', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityHangs: true
        });
        await context.clock.install();
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await Promise.all([
            context.waitForEvent('request', (request) => request.url().startsWith('https://api.perplexity.ai/')),
            page.click('#summarizeBtn')
        ]);
        assert.equal(await page.locator('#loadingState').isVisible(), true);

        await context.clock.fastForward(30_000);
        await page.waitForSelector('#errorContainer', { state: 'visible' });
        assert.equal(await page.locator('#errorMessage').textContent(), 'AI search request timed out');
        assert.equal(await page.locator('#loadingState').isVisible(), false);

        await context.close();
    });

    it('popup: Settings reports the new tab override declared in the manifest', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/popup.html`);
        await page.click('#settingsBtn');
        await page.locator('#newTabStatus.enabled').waitFor();
        assert.equal(await page.locator('#newTabStatus').textContent(), 'Enabled');
        assert.equal(await page.locator('#enableNewTab').isVisible(), false);

        await context.close();
    });

    it('background: messages no shipped page sends today still answer through the real scripts', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            pageContent: 'Relayed page text.',
            perplexityAnswer: 'Provider reply.'
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/popup.html`);
        const send = (message) => page.evaluate((msg) => window.browser.runtime.sendMessage(msg), message);

        const content = await send({ action: 'getPageContent' });
        assert.deepEqual(content, {
            title: 'Playwright Documentation',
            url: 'https://playwright.dev/docs/intro',
            content: 'Relayed page text.'
        });

        const summary = await send({ action: 'summarize', data: content });
        assert.equal(summary.summary, 'Provider reply.');
        assert.match(context.providerRequests[0].body.messages.at(-1).content, /Relayed page text\./);

        const search = await send({ action: 'search', query: 'tide times' });
        assert.equal(search.answer, 'Provider reply.');
        assert.equal(context.providerRequests[1].body.input, 'tide times');

        assert.equal(await send({ action: 'unknownAction' }), undefined);

        await context.close();
    });

    it('newtab: Smart opens a typed address, while AI and Web modes keep dotted terms as terms', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityAnswer: 'A JavaScript runtime.'
        });
        const opened = [];
        await context.route(/^https?:\/\/(example\.com|github\.com|localhost:3999|www\.google\.com\/search)/, async (route) => {
            opened.push(route.request().url());
            await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Opened</title>' });
        });
        const page = await context.newPage();
        const search = async (term, mode) => {
            await page.goto(`${baseUrl}/newtab.html`);
            const label = page.locator('#searchModeToggle span');
            while (await label.textContent() !== mode) await page.click('#searchModeToggle');
            await page.fill('#searchInput', term);
            await page.press('#searchInput', 'Enter');
        };

        for (const [term, url] of [
            ['example.com', 'https://example.com/'],
            ['github.com/user?tab=repositories', 'https://github.com/user?tab=repositories'],
            ['localhost:3999', 'http://localhost:3999/']
        ]) {
            await search(term, 'Smart');
            await page.waitForURL(url);
        }

        await search('Node.js', 'AI');
        await page.waitForSelector('#resultsSection .result-card');
        assert.equal(context.providerRequests.at(-1).body.input, 'Node.js');
        assert.equal(context.providerRequests.length, 1);
        assert.equal(await page.locator('.source-card .source-icon').textContent(), 'P');
        assert.equal(await page.locator('.source-card .source-icon').isVisible(), true);

        await search('Node.js', 'Web');
        await page.waitForURL('https://www.google.com/search?q=Node.js');
        assert.equal(context.providerRequests.length, 1);
        assert.equal(opened.length, 4);

        await context.close();
    });
});
