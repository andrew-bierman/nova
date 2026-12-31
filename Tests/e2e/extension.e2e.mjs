import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import axe from 'axe-core';
import { chromium } from 'playwright';
import { loadExtension } from './browser-shim.mjs';

let baseUrl;
/** Requests that left for a host the running test did not mock. */
let strayRequests = [];
/** Messages shown with alert(), prompt() or confirm(). Nova uses its own dialogs. */
let browserDialogs = [];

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

    context.on('dialog', async (dialog) => {
        browserDialogs.push(dialog.message());
        await dialog.dismiss();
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

/** Fills in and submits the open form dialog. */
async function submitForm(page, values, button) {
    const form = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: button, exact: true }) });
    for (const [label, value] of Object.entries(values)) await form.getByLabel(label).fill(value);
    await form.getByRole('button', { name: button, exact: true }).click();
}

/** Fails on any serious or critical accessibility problem in the current view, light and dark. */
async function assertAccessible(page, view) {
    for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.evaluate(axe.source);
        const { violations } = await page.evaluate(() => window.axe.run());
        const serious = violations
            .filter(({ impact }) => impact === 'serious' || impact === 'critical')
            .flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.target} ${node.failureSummary}`));
        assert.deepEqual(serious, [], `${view} in ${colorScheme}`);
    }
}

const focusedId = (page) => page.evaluate(() => document.activeElement.id);

const SUMMARY_ANSWER = '## Summary\n\n- **Reliable** testing across Chromium.\n- Fast feedback loop.';

// One entry per non-Perplexity provider: the URL, auth header and reply shape the
// shipped code in nova-shared.js expects. `entry` is what session storage holds.
const PROVIDER_CASES = [
    {
        id: 'openai',
        key: 'sk-openai-e2e-123456',
        url: 'https://api.openai.com/v1/chat/completions',
        entry: { apiKey: 'sk-openai-e2e-123456' },
        reply: { choices: [{ message: { role: 'assistant', content: 'OpenAI answer.' } }] },
        check(request) {
            assert.equal(request.headers.authorization, 'Bearer sk-openai-e2e-123456');
            assert.equal(request.body.model, 'gpt-4o-mini');
            assert.equal(request.body.messages.at(-1).role, 'user');
            assert.match(request.body.messages.at(-1).content, /Playwright enables reliable/);
        }
    },
    {
        id: 'anthropic',
        key: 'sk-ant-e2e-123456',
        url: 'https://api.anthropic.com/v1/messages',
        entry: { apiKey: 'sk-ant-e2e-123456' },
        reply: { content: [{ type: 'text', text: 'Anthropic answer.' }] },
        check(request) {
            assert.equal(request.headers['x-api-key'], 'sk-ant-e2e-123456');
            assert.equal(request.headers['anthropic-version'], '2023-06-01');
            assert.equal(request.body.model, 'claude-haiku-5-5');
            assert.equal(request.body.messages.at(-1).role, 'user');
            assert.match(request.body.messages.at(-1).content, /Playwright enables reliable/);
        }
    },
    {
        id: 'google',
        key: 'AIza-e2e-123456789012',
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        entry: { apiKey: 'AIza-e2e-123456789012' },
        reply: { candidates: [{ content: { parts: [{ text: 'Gemini answer.' }] }, finishReason: 'STOP' }] },
        check(request) {
            assert.equal(request.headers['x-goog-api-key'], 'AIza-e2e-123456789012');
            assert.equal(request.body.contents[0].parts[0].text.includes('Playwright enables reliable'), true);
        }
    },
    {
        id: 'openrouter',
        key: 'sk-or-e2e-123456',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        entry: { apiKey: 'sk-or-e2e-123456' },
        reply: { choices: [{ message: { role: 'assistant', content: 'OpenRouter answer.' } }] },
        check(request) {
            assert.equal(request.headers.authorization, 'Bearer sk-or-e2e-123456');
            assert.equal(request.headers['x-title'], 'Nova');
            assert.equal(request.body.model, 'openai/gpt-4o-mini');
            assert.match(request.body.messages.at(-1).content, /Playwright enables reliable/);
        }
    },
    {
        id: 'custom',
        key: 'custom-e2e-key-123456',
        url: 'https://custom.example/v1/chat/completions',
        entry: { apiKey: 'custom-e2e-key-123456', baseURL: 'https://custom.example/v1', model: 'llama3.2' },
        reply: { choices: [{ message: { role: 'assistant', content: 'Custom answer.' } }] },
        check(request) {
            assert.equal(request.headers.authorization, 'Bearer custom-e2e-key-123456');
            assert.equal(request.body.model, 'llama3.2');
            assert.match(request.body.messages.at(-1).content, /Playwright enables reliable/);
        }
    }
];

/** Seeds one provider in session storage and mocks only its endpoint. Returns captured requests. */
async function mockProvider(context, spec, { status = 200, reply } = {}) {
    const captured = [];
    await context.route((url) => url.toString() === spec.url, async (route) => {
        const request = route.request();
        captured.push({ url: request.url(), headers: request.headers(), body: request.postDataJSON() });
        await route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(reply ?? spec.reply)
        });
    });
    return captured;
}

function providerSession(spec) {
    return {
        aiProvider: spec.id,
        providerConfigs: { [spec.id]: spec.entry }
    };
}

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
        browserDialogs = [];
    });

    afterEach(() => {
        assert.deepEqual(strayRequests, []);
        assert.deepEqual(browserDialogs, []);
    });

    it('newtab: welcome API-key setup -> Save & Start -> search input visible', async () => {
        const context = await createExtensionContext(browserInstance);
        const page = await context.newPage();

        await page.goto(`${baseUrl}/newtab.html`);
        await page.waitForSelector('#apiKeyDialog[open]');
        await page.fill('#apiKeyInput', 'pplx-e2e-newtab-key');
        await Promise.all([
            page.waitForNavigation(),
            page.click('#saveApiKeyBtn')
        ]);

        await page.waitForSelector('#searchInput');
        await eventually(async () => assert.equal(await page.locator('#apiKeyDialog').isVisible(), false));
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

        await page.goto(`${baseUrl}/newtab.html`);

        await page.click('#addFavorite');
        await submitForm(page, { 'Website address': 'https://playwright.dev', Name: 'Playwright' }, 'Add');
        await page.waitForSelector('.favorite-item[href="https://playwright.dev"]');
        await eventually(async () => assert.equal(
            await page.locator('.favorite-item[href="https://playwright.dev"] .favorite-title').textContent(),
            'Playwright'
        ));

        await page.click('#addCollection');
        await submitForm(page, { Name: 'QA Bookmarks', 'Emoji icon': '🔬' }, 'Create');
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
        await submitForm(page, {}, 'Clear History');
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
        await submitForm(popup, {}, 'Clear History');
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

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`${baseUrl}/newtab.html`);
        await page.click('#addFavorite');
        await submitForm(page, { 'Website address': 'javascript:alert(1)' }, 'Add');
        await eventually(async () => assert.match(await page.getByRole('alert').textContent(), /starts with http:\/\/ or https:\/\//));
        await page.getByRole('button', { name: 'Cancel' }).click();
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 1));

        await page.click('#editFavorites');
        await page.getByRole('button', { name: 'Delete Docs' }).click();
        await page.waitForFunction(() => document.querySelectorAll('.favorite-item[data-id]').length === 0);
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#addFavorite').isVisible(), true));

        await page.reload();
        await eventually(async () => assert.equal(await page.locator('.favorite-item[data-id]').count(), 0));
        await eventually(async () => assert.equal(await page.locator('#addFavorite').isVisible(), true));

        await page.click('#addFavorite');
        await submitForm(page, { 'Website address': 'https://nova.example', Name: 'Nova Home' }, 'Add');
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

        await page.goto(`${baseUrl}/newtab.html`);
        await eventually(async () => assert.equal(await page.locator('#searchInput').getAttribute('placeholder'), 'Ask AI anything...'));

        await page.fill('#searchInput', 'How does Swift concurrency work?');
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('#resultsSection .add-to-collection');

        await page.click('#resultsSection .add-to-collection');
        await page.getByRole('dialog').getByRole('button', { name: 'Research' }).click();
        await page.waitForFunction(
            () => document.querySelector('.collection-card[data-collection-id="701"] .collection-count')?.textContent === '1 item'
        );
        await eventually(async () => assert.equal(
            await page.locator('.collection-card[data-collection-id="701"] .collection-count').textContent(),
            '1 item'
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

    const RESEARCH = { id: 801, name: 'Research', icon: '🔬', count: 0, queries: [] };
    const READING = { id: 802, name: 'Reading', icon: '📚', count: 1, queries: [{ text: 'tide tables', timestamp: '2026-01-02T00:00:00.000Z' }] };
    const collectionContext = () => createExtensionContext(browserInstance, {
        initialLocalStorage: { searchMode: 'ai', collections: [RESEARCH, READING] },
        initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
    });

    it('newtab: an active collection survives reopening its dialog and ends with a reload', async () => {
        const context = await collectionContext();
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        const chip = page.locator('.active-collection');

        await page.click('#collection-801');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        assert.match(await chip.textContent(), /Research/);

        await page.click('#collection-801');
        await page.click('#closeCollectionBtn');
        assert.match(await chip.textContent(), /Research/);

        await page.reload();
        await page.waitForSelector('#collection-801');
        assert.equal(await chip.count(), 0);
        await context.close();
    });

    it('newtab: the whole collection flow works with Tab, Enter and Escape only', async () => {
        const context = await collectionContext();
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        await page.waitForSelector('#collection-801');
        const tabTo = async (name) => {
            for (let i = 0; i < 60; i += 1) {
                const current = await page.evaluate(() => {
                    const el = document.activeElement;
                    return el.id || el.getAttribute('aria-label') || el.textContent.trim();
                });
                if (current.includes(name)) return;
                await page.keyboard.press('Tab');
            }
            assert.fail(`Could not reach ${name} with Tab`);
        };
        const press = async (name) => {
            await tabTo(name);
            await page.keyboard.press('Enter');
        };
        const search = async (query, count) => {
            await eventually(async () => assert.equal(await focusedId(page), 'searchInput'));
            await page.keyboard.press('ControlOrMeta+A');
            await page.keyboard.type(query);
            await page.keyboard.press('Enter');
            await eventually(() => assert.equal(context.providerRequests.length, count));
            assert.equal(context.providerRequests.at(-1).body.input, query);
            await page.locator('.result-card h2', { hasText: query }).waitFor();
        };

        // Create
        await press('addCollection');
        await page.keyboard.type('Boats');
        await page.keyboard.press('Enter');
        const card = page.locator('.collection-card', { hasText: 'Boats' });
        await card.waitFor();
        const cardId = await card.getAttribute('id');
        await eventually(async () => assert.equal(await focusedId(page), 'addCollection'));

        // Escape closes the dialog and goes back to the card
        await page.keyboard.press('Shift+Tab');
        await press(cardId);
        await page.locator('#collectionModal[open]').waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#collectionModal').isVisible(), false);
        assert.equal(await focusedId(page), cardId);

        // Activate, and search twice
        await page.keyboard.press('Enter');
        await press('Search into this collection');
        await search('sail shapes', 1);
        await search('knot types', 2);
        await eventually(async () => assert.match(await card.textContent(), /2 items/));

        // Rerun a saved search
        await press(cardId);
        assert.deepEqual(await page.locator('#collectionContent .query-text').allTextContents(), ['knot types', 'sail shapes']);
        await press('sail shapes');
        await eventually(() => assert.equal(context.providerRequests.length, 3));
        assert.equal(context.providerRequests[2].body.input, 'sail shapes');
        await page.locator('.result-card h2', { hasText: 'sail shapes' }).waitFor();
        await eventually(async () => assert.match(await card.textContent(), /2 items/));

        // Stop, and the next search is not saved
        await press('Stop saving searches to Boats');
        assert.equal(await page.locator('.active-collection').count(), 0);
        await search('harbor fees', 4);
        await page.reload();
        await card.waitFor();
        assert.match(await card.textContent(), /2 items/);
        await context.close();
    });

    it('newtab: a slow answer is saved to the collection that was active when it was asked for', async () => {
        const context = await collectionContext();
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await context.route('https://api.perplexity.ai/**', async route => {
            await held;
            await route.fallback();
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        const activate = async id => {
            await page.click(id);
            await page.getByRole('button', { name: 'Search into this collection' }).click();
        };

        await activate('#collection-801');
        await page.fill('#searchInput', 'spring tides');
        await page.press('#searchInput', 'Enter');
        await activate('#collection-802');
        release();
        await page.waitForSelector('.result-card');

        const saved = () => page.evaluate(async () => {
            const { collections } = await browser.storage.local.get(['collections']);
            return collections.map(({ queries }) => queries.some(({ text }) => text === 'spring tides'));
        });
        await eventually(async () => assert.deepEqual(await saved(), [true, false]));
        await context.close();
    });

    it('newtab: a message that arrives while Undo is offered waits for it', async () => {
        const context = await collectionContext();
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await context.route('https://api.perplexity.ai/**', async route => {
            await held;
            await route.fallback();
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        const stored = () => page.evaluate(async () => (await browser.storage.local.get(['collections'])).collections);

        await page.click('#collection-802');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        await page.fill('#searchInput', 'spring tides');
        await page.press('#searchInput', 'Enter');
        const before = await stored();
        await page.click('#manageCollections');
        await page.click('#delete-collection-802');
        const undo = page.getByRole('button', { name: 'Undo' });
        await undo.waitFor();
        release();
        // The answer stays hidden until the search has also been recorded
        await page.waitForSelector('.result-card');

        assert.equal(await undo.count(), 1);
        await undo.click();
        await eventually(async () => assert.deepEqual(await stored(), before));
        await page.locator('#delete-collection-802').waitFor();
        await page.locator('#toast', { hasText: 'That collection was deleted' }).waitFor();
        await context.close();
    });

    it('newtab: a message shown inside a form outlives the form', async () => {
        const context = await collectionContext();
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await context.route('https://api.perplexity.ai/**', async route => {
            await held;
            await route.fallback();
        });
        const [first, second] = [await context.newPage(), await context.newPage()];
        for (const page of [first, second]) {
            await page.goto(`${baseUrl}/newtab.html`);
            await page.waitForSelector('#collection-801');
        }
        await first.click('#collection-801');
        await first.getByRole('button', { name: 'Search into this collection' }).click();
        await first.fill('#searchInput', 'spring tides');
        await first.press('#searchInput', 'Enter');
        await second.click('#manageCollections');
        await second.click('#delete-collection-801');
        await eventually(async () => assert.equal(await second.evaluate(async () =>
            (await browser.storage.local.get(['collections'])).collections.length), 1));

        // The answer arrives while a form is open over another dialog
        await first.click('#manageCollections');
        await first.click('#newCollection');
        const notice = first.getByText('That collection was deleted, so this search was not saved to it.');
        release();
        await notice.waitFor();
        await first.keyboard.press('Escape');
        await first.locator('#newCollection').waitFor();
        await first.locator('#collectionModal[open] #toast').waitFor();
        await first.keyboard.press('Escape');
        await first.locator('body > #toast').waitFor();
        assert.equal(await notice.isVisible(), true);
        await context.close();
    });

    it('newtab: a waiting message appears once an Undo offer expires unused', async () => {
        const context = await collectionContext();
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await context.route('https://api.perplexity.ai/**', async route => {
            await held;
            await route.fallback();
        });
        const page = await context.newPage();
        await page.clock.install();
        await page.goto(`${baseUrl}/newtab.html`);
        const notice = page.getByText('That collection was deleted, so this search was not saved to it.');
        const undo = page.getByRole('button', { name: 'Undo' });

        await page.click('#collection-802');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        await page.fill('#searchInput', 'spring tides');
        await page.press('#searchInput', 'Enter');
        await page.click('#manageCollections');
        await page.click('#delete-collection-802');
        await undo.waitFor();
        release();
        await page.waitForSelector('.result-card');
        assert.equal(await notice.count(), 0);

        // A hovered or keyboard-focused Undo stays, so leave it alone
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.activeElement.blur());
        await page.clock.fastForward(9000);
        await notice.waitFor();
        assert.equal(await undo.count(), 0);
        assert.equal(await page.locator('#collection-802').count(), 0);
        await context.close();
    });

    it('newtab: Undo still works after Escape closes the dialog it appeared in', async () => {
        const context = await collectionContext();
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        const stored = () => page.evaluate(async () => (await browser.storage.local.get(['collections'])).collections);

        await page.click('#manageCollections');
        await page.click('#delete-collection-801');
        const undo = page.getByRole('button', { name: 'Undo' });
        await undo.waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#collectionModal').waitFor({ state: 'hidden' });
        await undo.click();
        await eventually(async () => assert.deepEqual(await stored(), [RESEARCH, READING]));
        await page.locator('#collection-801').waitFor();
        await context.close();
    });

    it('newtab: changes made in another tab are never lost or brought back', async () => {
        const context = await collectionContext();
        const [first, second] = [await context.newPage(), await context.newPage()];
        for (const page of [first, second]) {
            await page.goto(`${baseUrl}/newtab.html`);
            await page.waitForSelector('#collection-801');
        }
        const stored = key => second.evaluate(async name => (await browser.storage.local.get([name]))[name], key);
        const search = async (page, query) => {
            await page.fill('#searchInput', query);
            await page.press('#searchInput', 'Enter');
            await page.locator('.result-card h2', { hasText: query }).waitFor();
        };

        // Undo brings back what the other tab saved after this one opened
        await second.click('#collection-801');
        await second.getByRole('button', { name: 'Search into this collection' }).click();
        await search(second, 'neap tides');
        await eventually(async () => assert.equal((await stored('collections'))[0].queries[0]?.text, 'neap tides'));
        const before = await stored('collections');
        await first.click('#manageCollections');
        await first.click('#delete-collection-801');
        await first.getByRole('button', { name: 'Undo' }).click();
        await eventually(async () => assert.deepEqual(await stored('collections'), before));

        // The other tab is still searching into a collection that is now gone
        await first.click('#delete-collection-801');
        await eventually(async () => assert.equal((await stored('collections')).length, 1));
        await search(second, 'king tides');
        await second.getByText('That collection was deleted').first().waitFor();
        assert.equal(await second.locator('.active-collection').count(), 0);

        // A tab that was open when history was cleared does not write the old list back
        await first.evaluate(() => browser.storage.local.remove(['searchHistory']));
        await search(second, 'ebb tides');
        await eventually(async () => assert.deepEqual(await stored('searchHistory'), ['ebb tides']));
        await context.close();
    });

    it('newtab: picking a collection that another tab deleted says it was not saved', async () => {
        const context = await collectionContext();
        const [first, second] = [await context.newPage(), await context.newPage()];
        for (const page of [first, second]) {
            await page.goto(`${baseUrl}/newtab.html`);
            await page.waitForSelector('#collection-801');
        }
        await first.click('#collection-801');
        await first.getByRole('button', { name: 'Search into this collection' }).click();
        await first.fill('#searchInput', 'spring tides');
        await first.press('#searchInput', 'Enter');
        await first.click('#resultsSection .add-to-collection');
        const picked = first.getByRole('dialog').getByRole('button', { name: 'Research' });
        await picked.waitFor();

        await second.click('#manageCollections');
        await second.click('#delete-collection-801');
        const stored = () => second.evaluate(async () => (await browser.storage.local.get(['collections'])).collections);
        await eventually(async () => assert.deepEqual(await stored(), [READING]));
        await picked.click();

        await first.getByText('That collection was deleted, so this search was not saved to it.').waitFor();
        assert.equal(await first.getByText('Added to Research').count(), 0);
        assert.equal(await first.locator('#collection-801').count(), 0);
        assert.equal(await first.locator('.active-collection').count(), 0);
        assert.equal(await first.locator('dialog[open]').count(), 0);
        assert.deepEqual(await stored(), [READING]);
        await context.close();
    });

    it('newtab: a collection found deleted when an answer arrives leaves the open Manage list', async () => {
        const context = await collectionContext();
        let answer;
        const answered = new Promise((resolveAnswer) => { answer = resolveAnswer; });
        let reportAsked;
        const asked = new Promise((resolveAsked) => { reportAsked = resolveAsked; });
        await context.route('https://api.perplexity.ai/**', async (route) => {
            reportAsked();
            await answered;
            await route.fallback();
        });
        const [first, second] = [await context.newPage(), await context.newPage()];
        for (const page of [first, second]) {
            await page.goto(`${baseUrl}/newtab.html`);
            await page.waitForSelector('#collection-801');
        }

        await first.click('#collection-801');
        await first.getByRole('button', { name: 'Search into this collection' }).click();
        await first.fill('#searchInput', 'slack water');
        await first.press('#searchInput', 'Enter');
        await asked;
        await first.click('#manageCollections');
        await first.locator('#delete-collection-801').waitFor();

        await second.click('#manageCollections');
        await second.click('#delete-collection-801');
        await eventually(async () => assert.deepEqual(await second.evaluate(async () =>
            (await browser.storage.local.get(['collections'])).collections), [READING]));
        answer();

        await first.getByText('That collection was deleted, so this search was not saved to it.').waitFor();
        await eventually(async () => assert.equal(await first.locator('#delete-collection-801').count(), 0));
        assert.equal(await first.locator('#delete-collection-802').count(), 1);
        assert.equal(await first.locator('#collection-801').count(), 0);
        await context.close();
    });

    it('newtab: dragging a selection out of a field keeps its dialog open', async () => {
        const context = await collectionContext();
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        await page.click('#addCollection');
        await page.keyboard.type('Boats');
        const field = await page.locator('dialog[open] input').first().boundingBox();
        await page.mouse.move(field.x + 30, field.y + field.height / 2);
        await page.mouse.down();
        await page.mouse.move(5, 5);
        await page.mouse.up();
        assert.equal(await page.locator('dialog[open] input').first().inputValue(), 'Boats');

        await page.mouse.click(5, 5);
        assert.equal(await page.locator('dialog[open]').count(), 0);
        await context.close();
    });

    it('newtab: a web search saves to the active collection before leaving the page', async () => {
        const context = await collectionContext();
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
        await page.click('#searchModeToggle');
        await page.click('#collection-801');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        await page.keyboard.type('chart datum');
        await page.keyboard.press('Enter');
        assert.equal(await leaving, true, 'the page started leaving before the collection was saved');
        await page.waitForURL('https://www.google.com/search?q=chart%20datum');

        await page.goto(`${baseUrl}/newtab.html`);
        await page.click('#collection-801');
        assert.deepEqual(await page.locator('#collectionContent .query-text').allTextContents(), ['chart datum']);
        await context.close();
    });

    it('newtab: a web search still opens when the collection cannot be saved', async () => {
        const context = await collectionContext();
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
        await page.click('#searchModeToggle');
        await page.click('#collection-801');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        await page.keyboard.type('spring tides');
        await page.keyboard.press('Enter');
        await page.waitForURL('https://www.google.com/search?q=spring%20tides');
        await context.close();
    });

    it('newtab: a web search into a deleted collection says so once, on the next new tab', async () => {
        const context = await collectionContext();
        await context.route('https://www.google.com/search**', (route) => route.fulfill({ contentType: 'text/html', body: 'Results' }));
        const [searching, other] = [await context.newPage(), await context.newPage()];
        for (const page of [searching, other]) {
            await page.goto(`${baseUrl}/newtab.html`);
            await page.waitForSelector('#collection-801');
        }
        await searching.click('#searchModeToggle');
        await searching.click('#collection-801');
        await searching.getByRole('button', { name: 'Search into this collection' }).click();
        await other.click('#manageCollections');
        await other.click('#delete-collection-801');
        await eventually(async () => assert.equal(await other.evaluate(async () =>
            (await browser.storage.local.get(['collections'])).collections.length), 1));

        await searching.fill('#searchInput', 'spring tides');
        await searching.press('#searchInput', 'Enter');
        await searching.waitForURL('https://www.google.com/search?q=spring%20tides');

        const next = await context.newPage();
        await next.goto(`${baseUrl}/newtab.html`);
        await next.getByText('That collection was deleted, so this search was not saved to it.').waitFor();

        const later = await context.newPage();
        await later.goto(`${baseUrl}/newtab.html`);
        await later.waitForSelector('#searchInput');
        // Answers after the page's own look for a message, which it has asked for by now
        assert.deepEqual(await later.evaluate(() => browser.storage.session.get(['collectionNotSaved'])), {});
        assert.equal(await later.locator('#toast').count(), 0);
        await context.close();
    });

    it('newtab: Undo puts a favorite and a collection back where they were', async () => {
        const favorites = ['Ant', 'Bee', 'Cat'].map((title, i) => ({ id: 900 + i, title, url: `https://${title.toLowerCase()}.example` }));
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { favorites, collections: [RESEARCH, READING] },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        const page = await context.newPage();
        await page.clock.install();
        await page.goto(`${baseUrl}/newtab.html`);
        const titles = () => page.locator('.favorite-item[data-id] .favorite-title').allTextContents();
        const stored = (key) => page.evaluate(async (name) => (await browser.storage.local.get([name]))[name], key);
        const undo = page.getByRole('button', { name: 'Undo' });

        // Two quick deletes: Undo covers the latest only
        await page.click('#editFavorites');
        await page.getByRole('button', { name: 'Delete Ant' }).click();
        await page.getByRole('button', { name: 'Delete Bee' }).click();
        await eventually(async () => assert.deepEqual(await titles(), ['Cat']));
        assert.equal(await undo.count(), 1);
        await undo.click();
        await eventually(async () => assert.deepEqual(await titles(), ['Bee', 'Cat']));
        assert.deepEqual(await stored('favorites'), favorites.slice(1));
        assert.equal(await focusedId(page), 'favorite-901');

        // A toast that runs out leaves the deletion in place
        await page.getByRole('button', { name: 'Delete Cat' }).click();
        await undo.waitFor();
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.activeElement.blur());
        await page.clock.fastForward(9000);
        await undo.waitFor({ state: 'detached' });
        await page.reload();
        await eventually(async () => assert.deepEqual(await titles(), ['Bee']));

        // The toast stays usable over the dialog the delete happened in
        await page.click('#manageCollections');
        await page.getByRole('button', { name: 'Delete Research' }).click();
        await eventually(async () => assert.deepEqual((await stored('collections')).map((c) => c.id), [802]));
        await undo.click();
        await eventually(async () => assert.deepEqual(await stored('collections'), [RESEARCH, READING]));
        assert.equal(await focusedId(page), 'delete-collection-801');
        await context.close();
    });

    it('popup: Undo puts a summary back, and history is cleared only after a yes', async () => {
        const savedSummaries = ['One', 'Two', 'Three'].map((title, i) => ({
            id: `sum-${i}`, title, url: `https://${title.toLowerCase()}.example/`, summary: `${title} text`, createdAt: '2026-01-02T00:00:00.000Z'
        }));
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { savedSummaries, searchHistory: ['tides', 'knots'] }
        });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/popup.html`);
        const stored = (key) => page.evaluate(async (name) => (await browser.storage.local.get([name]))[name], key);

        await page.getByRole('button', { name: 'Delete Two' }).click();
        await eventually(async () => assert.equal(await page.locator('.saved-summary-item').count(), 2));
        await page.getByRole('button', { name: 'Undo' }).click();
        await eventually(async () => assert.deepEqual(await page.locator('.saved-summary-title').allTextContents(), ['One', 'Two', 'Three']));
        assert.deepEqual(await stored('savedSummaries'), savedSummaries);

        await page.click('#settingsBtn');
        await page.click('#clearHistory');
        await page.getByRole('button', { name: 'Cancel' }).click();
        await eventually(async () => assert.equal(await focusedId(page), 'clearHistory'));
        assert.deepEqual(await stored('searchHistory'), ['tides', 'knots']);

        await page.click('#clearHistory');
        await page.keyboard.press('Escape');
        await eventually(async () => assert.equal(await page.getByRole('dialog', { name: 'Clear search history?' }).count(), 0));
        assert.deepEqual(await stored('searchHistory'), ['tides', 'knots']);

        await page.click('#clearHistory');
        await submitForm(page, {}, 'Clear History');
        await eventually(async () => assert.equal(await stored('searchHistory'), undefined));
        await context.close();
    });

    it('newtab: key setup can be skipped, and AI search asks for a key again', async () => {
        const context = await createExtensionContext(browserInstance, { initialLocalStorage: { searchMode: 'ai' } });
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        const setup = page.getByRole('dialog', { name: 'Welcome to Nova' });
        await setup.waitFor();
        assert.equal(await focusedId(page), 'apiKeyInput');
        await page.keyboard.press('Enter');
        await eventually(async () => assert.match(await page.locator('#apiKeyProblem').textContent(), /Enter an API key/));
        await page.getByRole('button', { name: 'Not Now' }).click();
        await eventually(async () => assert.deepEqual(
            await page.evaluate(() => browser.storage.session.get(['apiKeyPromptDismissed'])),
            { apiKeyPromptDismissed: true }));

        await page.reload();
        await page.waitForSelector('#searchInput');
        await page.waitForTimeout(200);
        assert.equal(await setup.isVisible(), false);
        await page.fill('#searchInput', 'why is the sea salty');
        await page.press('#searchInput', 'Enter');
        await setup.waitFor();
        assert.equal(context.providerRequests.length, 0);
        const { searchHistory } = await page.evaluate(() => browser.storage.local.get(['searchHistory']));
        assert.equal(searchHistory, undefined, 'a search that never ran is not saved');
        await context.close();
    });

    it('newtab: every view is accessible in light and dark, and fits narrow and wide windows', async () => {
        const long = 'A-very-long-unbroken-title-'.repeat(8);
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: {
                searchMode: 'ai',
                favorites: [{ id: 1, title: long, url: `https://long.example/${long}` }, { id: 2, title: 'مرحبا بالعالم', url: 'https://rtl.example', icon: '🌍' }],
                collections: [{ ...RESEARCH, name: long }, READING],
                frequentlyVisited: [{ url: `https://long.example/${long}`, title: long, visits: 3 }]
            },
            perplexityAnswer: `**Answer** ${long}`
        });
        const page = await context.newPage();
        const assertFits = async (view) => {
            for (const width of [390, 1024, 1440]) {
                await page.setViewportSize({ width, height: 800 });
                const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
                assert.ok(overflow <= 0, `${view} is ${overflow}px too wide at ${width}`);
            }
        };
        await page.goto(`${baseUrl}/newtab.html`);
        await page.getByRole('dialog', { name: 'Welcome to Nova' }).waitFor();
        await assertAccessible(page, 'key setup');
        await page.fill('#apiKeyInput', 'pplx-synthetic');
        await page.click('#saveApiKeyBtn');
        await page.waitForFunction(() => !document.getElementById('apiKeyDialog').open && document.getElementById('collection-801'));

        await assertAccessible(page, 'new tab');
        await assertFits('new tab');
        await page.fill('#searchInput', long);
        await page.press('#searchInput', 'Enter');
        await page.waitForSelector('.result-card');
        await assertAccessible(page, 'answer');
        await assertFits('answer');

        await page.click('#editFavorites');
        await page.click('#collection-801');
        await page.getByRole('button', { name: 'Search into this collection' }).click();
        await assertAccessible(page, 'active collection and favorite editing');
        await assertFits('active collection');
        await page.click('#collection-802');
        await assertAccessible(page, 'collection dialog');
        await page.click('#closeCollectionBtn');
        await page.click('#manageCollections');
        await page.getByRole('button', { name: 'Delete Reading' }).click();
        await page.getByRole('button', { name: 'Undo' }).waitFor();
        await assertAccessible(page, 'manage collections with a toast');
        await page.getByRole('button', { name: 'New Collection' }).last().click();
        await assertAccessible(page, 'new collection form');
        await context.close();
    });

    /** An OpenAI-compatible server that writes an answer only as fast as the test tells it to. */
    async function startStreamingProvider() {
        const provider = { requests: 0, closed: 0, reply: null };
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
        const server = http.createServer((req, res) => {
            if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
            provider.requests += 1;
            res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
            res.flushHeaders();
            res.on('close', () => { provider.closed += 1; });
            provider.reply = res;
        });
        await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
        provider.origin = `http://127.0.0.1:${server.address().port}`;
        provider.write = async (content, finish_reason = null) => {
            await eventually(() => assert.ok(provider.reply));
            provider.reply.write(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`);
        };
        provider.stop = () => {
            server.closeAllConnections();
            return new Promise((stopped) => server.close(stopped));
        };
        return provider;
    }

    async function openWithProvider(provider) {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { searchMode: 'ai' },
            initialSessionStorage: {
                aiProvider: 'custom',
                providerConfigs: { custom: { apiKey: 'local', baseURL: provider.origin, model: 'local' } }
            }
        });
        await context.route((url) => url.origin === provider.origin, (route) => route.continue());
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        await page.waitForSelector('.favorite-item');
        await page.fill('#searchInput', 'Why are there tides?');
        await page.press('#searchInput', 'Enter');
        return { context, page };
    }

    it('newtab: an answer shows while it is being written, then settles into the full card', async () => {
        const provider = await startStreamingProvider();
        const { context, page } = await openWithProvider(provider);
        const results = page.locator('#resultsSection');
        const stop = page.getByRole('button', { name: 'Stop', exact: true });

        await stop.waitFor();
        assert.equal(await page.locator('#loadingContainer').isVisible(), true);

        await provider.write('The **Moon** pulls');
        await eventually(async () => assert.match(await results.textContent(), /The Moon pulls/));
        assert.equal(await page.locator('#loadingContainer').isVisible(), false);
        assert.equal(await results.getAttribute('aria-busy'), 'true');
        assert.equal(await results.locator('#copyAnswerBtn').count(), 0);
        await assertAccessible(page, 'an answer in progress');

        await provider.write(' the sea.\n\nThe <img src=x> Sun');
        await provider.write(' helps.', 'stop');
        provider.reply.end('data: [DONE]\n\n');
        await results.locator('#copyAnswerBtn').waitFor();
        assert.deepEqual(await results.locator('.result-content p').allTextContents(),
            ['The Moon pulls the sea.', 'The <img src=x> Sun helps.']);
        assert.equal(await results.locator('strong').textContent(), 'Moon');
        assert.equal(await results.getAttribute('aria-busy'), 'false');
        assert.equal(await stop.isVisible(), false);
        assert.equal(await results.locator('.result-notice').count(), 0);
        assert.equal(provider.requests, 1);

        await context.close();
        await provider.stop();
    });

    it('newtab: Escape and the Stop button end an answer, keep its text and close the connection', async () => {
        const provider = await startStreamingProvider();
        const { context, page } = await openWithProvider(provider);
        const results = page.locator('#resultsSection');
        const stop = page.getByRole('button', { name: 'Stop', exact: true });

        await provider.write('Because of the Moon');
        await eventually(async () => assert.match(await results.textContent(), /Because of the Moon/));
        await page.keyboard.press('Escape');
        await eventually(async () => assert.match(await results.locator('.result-notice').textContent(), /You stopped this answer/));
        assert.match(await results.locator('.result-content').textContent(), /Because of the Moon/);
        assert.equal(await page.inputValue('#searchInput'), 'Why are there tides?');
        await eventually(() => assert.equal(provider.closed, 1));
        await assertAccessible(page, 'a stopped answer');

        // Stopped before any text: the page goes back to how it was, and the box is ready
        await page.fill('#searchInput', 'And the Sun?');
        await page.press('#searchInput', 'Enter');
        await eventually(() => assert.equal(provider.requests, 2));
        await stop.click();
        await eventually(async () => assert.equal(await stop.isVisible(), false));
        await eventually(async () => assert.match(await results.textContent(), /Because of the Moon/));
        assert.equal(await focusedId(page), 'searchInput');
        assert.equal(await page.locator('.quick-action[data-query="And the Sun?"]').count(), 0);

        await context.close();
        await provider.stop();
    });

    it('newtab: an answer cut off by the provider keeps its text and says it is incomplete', async () => {
        const provider = await startStreamingProvider();
        const { context, page } = await openWithProvider(provider);

        await provider.write('Half of an');
        await eventually(async () => assert.match(await page.locator('#resultsSection').textContent(), /Half of an/));
        provider.reply.end();
        await eventually(async () => assert.match(
            await page.locator('.result-notice').textContent(), /This answer is incomplete/));
        assert.match(await page.locator('.result-content').textContent(), /Half of an/);

        await context.close();
        await provider.stop();
    });

    it('newtab: a failed search is announced as an error in plain words', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { searchMode: 'ai' },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }
        });
        await context.route('https://api.perplexity.ai/**', (route) => route.abort('internetdisconnected'));
        const page = await context.newPage();
        await page.goto(`${baseUrl}/newtab.html`);
        await page.waitForSelector('[role="status"] #loadingContainer', { state: 'attached' });
        await page.fill('#searchInput', 'tides');
        await page.press('#searchInput', 'Enter');
        await eventually(async () => assert.match(await page.locator('.result-error[role="alert"]').textContent(), /Can't reach Perplexity/));
        await assertAccessible(page, 'error');
        await context.close();
    });

    it('popup: every view is accessible in light and dark, and dialogs manage focus', async () => {
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { savedSummaries: [{ id: 'a', title: 'Saved', url: 'https://a.example/', summary: 'Text', createdAt: '2026-01-02T00:00:00.000Z' }] },
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' },
            perplexityAnswer: SUMMARY_ANSWER
        });
        const page = await context.newPage();
        await page.setViewportSize({ width: 350, height: 500 });
        await page.goto(`${baseUrl}/popup.html`);
        await page.waitForSelector('.saved-summary-item');
        await assertAccessible(page, 'popup');
        await page.fill('#aiQuery', 'What does this page say?');
        await page.click('#summarizeBtn');
        await page.waitForSelector('#summaryContainer', { state: 'visible' });
        await page.click('#saveSummaryBtn');
        await eventually(async () => assert.equal(await page.locator('#saveSummaryBtn').textContent().then((t) => t.trim()), 'Saved'));
        await assertAccessible(page, 'popup answer');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 350), true);

        // Settings takes focus, keeps it, closes on Escape and gives it back
        await page.focus('#settingsBtn');
        await page.keyboard.press('Enter');
        const settings = page.getByRole('dialog', { name: 'Settings' });
        await settings.waitFor();
        for (let i = 0; i < 15; i += 1) {
            assert.equal(await page.evaluate(() => {
                const el = document.activeElement;
                return el === document.body || document.getElementById('settingsModal').contains(el);
            }), true);
            await page.keyboard.press('Tab');
        }
        assert.equal(await page.getByRole('button', { name: 'Show API key' }).getAttribute('aria-pressed'), 'false');
        await page.locator('#newTabHelp summary').click();
        await assertAccessible(page, 'settings');
        await page.fill('#apiKey', '');
        await page.click('#saveApiKey');
        await eventually(async () => assert.equal(await page.locator('#settingsMessage').textContent(), 'Please enter an API key'));
        await assertAccessible(page, 'settings with a problem');
        await page.keyboard.press('Escape');
        assert.equal(await settings.isVisible(), false);
        assert.equal(await focusedId(page), 'settingsBtn');
        await context.close();

        const failing = await createExtensionContext(browserInstance, {
            initialSessionStorage: { perplexityAPIKey: 'pplx-seeded' }, perplexityStatus: 500
        });
        const errorPage = await failing.newPage();
        await errorPage.goto(`${baseUrl}/popup.html`);
        assert.equal(await errorPage.locator('[role="status"] #loadingState').count(), 1);
        await errorPage.click('#summarizeBtn');
        await eventually(async () => assert.match(await errorPage.locator('[role="alert"] #errorMessage').textContent(), /unavailable/));
        await assertAccessible(errorPage, 'popup error');
        await failing.close();
    });

    it('data page: back up, erase and restore, without the API key leaving', async () => {
        const favorite = { id: 1, title: 'Playwright', url: 'https://playwright.dev/' };
        const context = await createExtensionContext(browserInstance, {
            initialLocalStorage: { favorites: [favorite], searchHistory: ['how to test'] },
            initialSessionStorage: { perplexityAPIKey: 'pplx-secret-key' }
        });
        const page = await context.newPage();
        const stored = () => page.evaluate(async () => ({
            local: await browser.storage.local.get(null),
            session: await browser.storage.session.get(null)
        }));
        const status = page.locator('#status');

        await page.goto(`${baseUrl}/options.html`);
        await page.click('#copyBackup:not([disabled])');
        await eventually(async () => assert.match(await page.inputValue('#backupText'), /nova-backup/));
        const backup = await page.inputValue('#backupText');
        assert.doesNotMatch(backup, /pplx-secret-key|perplexityAPIKey/);
        assert.deepEqual(JSON.parse(backup).data.searchHistory, ['how to test']);
        await assertAccessible(page, 'data page');

        await page.click('#eraseData');
        await page.click('#confirmDialog button[value="cancel"]');
        assert.equal((await stored()).session.perplexityAPIKey, 'pplx-secret-key');
        await page.click('#eraseData');
        await page.click('#confirmAction');
        await eventually(async () => assert.match(await status.textContent(), /Nova data erased/));
        assert.deepEqual(await stored(), { local: {}, session: {} });

        await page.fill('#importText', backup);
        await page.click('#checkPasted');
        await assertAccessible(page, 'data page with a checked backup');
        await page.click('#replaceBackup');
        await page.click('#confirmAction');
        await eventually(async () => assert.match(await status.textContent(), /Backup restored/));
        const restored = (await stored()).local;
        assert.deepEqual(restored.favorites, [favorite]);
        assert.deepEqual(restored.searchHistory, ['how to test']);

        await page.setInputFiles('#importFile', {
            name: 'nova-backup.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({
                format: 'nova-backup', version: 1, data: { searchHistory: ['from a file'] }
            }))
        });
        await page.click('#mergeBackup');
        await eventually(async () => assert.match(await status.textContent(), /Backup merged/));
        const merged = (await stored()).local;
        assert.deepEqual(merged.searchHistory, ['how to test', 'from a file']);
        assert.deepEqual(merged.favorites, [favorite]);
        await context.close();
    });

    for (const spec of PROVIDER_CASES) {
        it(`popup: ${spec.id} summarize sends its own auth/model shape and renders the answer`, async () => {
            const context = await createExtensionContext(browserInstance, {
                initialSessionStorage: providerSession(spec)
            });
            const captured = await mockProvider(context, spec);
            const page = await context.newPage();
            await page.goto(`${baseUrl}/popup.html`);
            await page.click('#summarizeBtn');
            await page.waitForSelector('#summaryContainer', { state: 'visible' });
            await eventually(async () => assert.match(await page.locator('#summaryText').textContent(), /answer\./));
            await eventually(() => assert.equal(captured.length, 1));
            spec.check(captured[0]);
            // The key goes to the provider, not into the page
            assert.doesNotMatch(await page.locator('body').textContent(), new RegExp(spec.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
            await context.close();
        });
    }

    for (const [status, message, attempts] of [
        [401, 'Invalid or expired API key (401)', 1],
        [429, 'Rate limit exceeded. Please try again later (429)', 3],
        [500, 'OpenAI service unavailable (500)', 1]
    ]) {
        it(`popup: OpenAI ${status} shows its own error and never leaks the key`, async () => {
            const spec = PROVIDER_CASES[0];
            const context = await createExtensionContext(browserInstance, {
                initialSessionStorage: providerSession(spec)
            });
            // Even a provider error body echoing the key must not surface it
            const captured = await mockProvider(context, spec, {
                status,
                reply: { error: { message: `bad key ${spec.key}` } }
            });
            const page = await context.newPage();
            await page.goto(`${baseUrl}/popup.html`);
            await page.click('#summarizeBtn');
            await page.waitForSelector('#errorContainer', { state: 'visible' });
            await eventually(async () => assert.equal(await page.locator('#errorMessage').textContent(), message));
            await eventually(() => assert.equal(captured.length, attempts));
            assert.doesNotMatch(await page.locator('body').textContent(), /sk-openai-e2e-123456/);
            assert.equal(await page.locator('#summarizeBtn').isDisabled(), false);
            await context.close();
        });
    }
});
