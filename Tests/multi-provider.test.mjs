import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
    AI_PROVIDERS,
    NovaSearch,
    normalizeProviderConfig,
    requestAISearch
} from '../Shared (Extension)/Resources/nova-shared.js';

let listener;
let sessionStore = {};

globalThis.browser = {
    runtime: {
        onMessage: { addListener: callback => { listener = callback; } }
    },
    storage: {
        session: {
            get: async keys => {
                if (Array.isArray(keys)) {
                    const out = {};
                    for (const k of keys) {
                        if (k in sessionStore) out[k] = sessionStore[k];
                    }
                    return out;
                }
                return { ...sessionStore };
            },
            set: async values => {
                Object.assign(sessionStore, values);
            }
        }
    },
    action: { onClicked: { addListener() {} } }
};

await import('../Shared (Extension)/Resources/background.js');

function sendMessage(payload) {
    return new Promise(resolve => {
        const handled = listener(payload, {}, resolve);
        assert.equal(handled, true);
    });
}

describe('normalizeProviderConfig', () => {
    it('supports legacy string API key as Perplexity', () => {
        const config = normalizeProviderConfig('  pplx-test-key  ');
        assert.equal(config.provider, 'perplexity');
        assert.equal(config.apiKey, 'pplx-test-key');
        assert.equal(config.baseURL, 'https://api.perplexity.ai');
        assert.equal(config.model, 'sonar');
    });

    it('rejects unsupported providers with a clear error', () => {
        assert.throws(
            () => normalizeProviderConfig({ provider: 'unknown-llm', apiKey: 'key' }),
            /Unsupported AI provider "unknown-llm"/
        );
    });

    it('rejects missing or whitespace API keys', () => {
        assert.throws(
            () => normalizeProviderConfig({ provider: 'openai', apiKey: '   ' }),
            /API key required/
        );
    });

    it('validates custom provider base URL and model', () => {
        assert.throws(
            () => normalizeProviderConfig({ provider: 'custom', apiKey: 'k', model: 'llama3' }),
            /Base URL is required for custom provider/
        );
        assert.throws(
            () => normalizeProviderConfig({ provider: 'custom', apiKey: 'k', baseURL: 'javascript:alert(1)', model: 'llama3' }),
            /Invalid base URL/
        );
        assert.throws(
            () => normalizeProviderConfig({ provider: 'custom', apiKey: 'k', baseURL: 'http://localhost:11434/v1' }),
            /Model name is required for custom provider/
        );

        const valid = normalizeProviderConfig({
            provider: 'custom',
            apiKey: 'ollama',
            baseURL: 'http://localhost:11434/v1///',
            model: 'llama3.2'
        });
        assert.equal(valid.baseURL, 'http://localhost:11434/v1');
        assert.equal(valid.model, 'llama3.2');
    });
});

describe('multi-provider requestAISearch', () => {
    it('sends OpenAI chat completions requests and parses response', async t => {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                choices: [{ message: { content: 'OpenAI answer' } }]
            })
        );

        const search = new NovaSearch();
        const result = await search.performAISearch('Explain closures', {
            provider: 'openai',
            apiKey: 'sk-openai-test'
        });

        assert.deepEqual(result, { answer: 'OpenAI answer', sources: [] });
        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(url, 'https://api.openai.com/v1/chat/completions');
        assert.equal(req.headers.Authorization, 'Bearer sk-openai-test');
        assert.equal(JSON.parse(req.body).model, AI_PROVIDERS.openai.defaultModel);
    });

    it('sends Anthropic messages requests with x-api-key and anthropic-version', async t => {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                content: [
                    { type: 'text', text: 'Part 1 ' },
                    { type: 'tool_use', id: 'ignored' },
                    { type: 'text', text: 'Part 2' }
                ]
            })
        );

        const result = await requestAISearch('What is Rust?', {
            provider: 'anthropic',
            apiKey: 'sk-ant-test',
            model: 'claude-3-5-sonnet-latest'
        });

        assert.deepEqual(result, { answer: 'Part 1 Part 2', sources: [] });
        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(url, 'https://api.anthropic.com/v1/messages');
        assert.equal(req.headers['x-api-key'], 'sk-ant-test');
        assert.equal(req.headers['anthropic-version'], '2023-06-01');
        assert.equal(JSON.parse(req.body).model, 'claude-3-5-sonnet-latest');
    });

    it('sends Google Gemini requests using x-goog-api-key header and filters grounding sources', async t => {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                candidates: [{
                    content: { parts: [{ text: 'Gemini answer' }] },
                    groundingMetadata: {
                        groundingChunks: [
                            { web: { uri: 'https://developer.mozilla.org/en-US/' } },
                            { web: { uri: 'javascript:alert(1)' } }
                        ]
                    }
                }]
            })
        );

        const result = await requestAISearch('What is WebGPU?', {
            provider: 'google',
            apiKey: 'AIza-test-key'
        });

        assert.deepEqual(result, {
            answer: 'Gemini answer',
            sources: ['https://developer.mozilla.org/en-US/']
        });
        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(
            url,
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
        );
        assert.equal(req.headers['x-goog-api-key'], 'AIza-test-key');
    });

    it('skips Gemini 2.5 internal thought parts in non-streaming responses and rejects thought-only replies', async t => {
        t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                candidates: [{
                    content: {
                        parts: [
                            { text: 'internal chain of thought', thought: true },
                            { text: 'Visible ' },
                            { text: 'more hidden reasoning', thought: true },
                            { text: 'answer' }
                        ]
                    }
                }]
            })
        );

        const result = await requestAISearch('What is WebGPU?', {
            provider: 'google',
            apiKey: 'AIza-test-key'
        });
        assert.deepEqual(result, { answer: 'Visible answer', sources: [] });

        t.mock.restoreAll();
        t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                candidates: [{
                    content: {
                        parts: [{ text: 'only thinking, no reply', thought: true }]
                    }
                }]
            })
        );

        await assert.rejects(
            requestAISearch('What is WebGPU?', { provider: 'google', apiKey: 'AIza-test-key' }),
            /Invalid API response format/
        );
    });

    it('sends OpenRouter requests with X-Title header and filters citations', async t => {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                choices: [{ message: { content: 'OpenRouter answer' } }],
                citations: ['https://example.com/ref', 'file:///etc/passwd']
            })
        );

        const result = await requestAISearch('Compare SQLite and Postgres', {
            provider: 'openrouter',
            apiKey: 'sk-or-test'
        });

        assert.deepEqual(result, {
            answer: 'OpenRouter answer',
            sources: ['https://example.com/ref']
        });
        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
        assert.equal(req.headers['X-Title'], 'Nova');
    });

    it('sends Custom OpenAI-compatible requests and surfaces provider-specific 5xx errors', async t => {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            new Response('Upstream down', { status: 502 })
        );

        await assert.rejects(
            requestAISearch('Hello', {
                provider: 'custom',
                apiKey: 'ollama',
                baseURL: 'http://localhost:11434/v1/',
                model: 'llama3.2'
            }),
            /Custom \(OpenAI-compatible\) service unavailable \(502\)/
        );

        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(url, 'http://localhost:11434/v1/chat/completions');
        assert.equal(JSON.parse(req.body).model, 'llama3.2');
    });
});

describe('background.js multi-provider config and summarization', () => {
    beforeEach(() => {
        sessionStore = {};
    });

    it('saves, switches, and retrieves per-provider configs without clobbering keys', async () => {
        assert.deepEqual(
            await sendMessage({ action: 'saveProviderConfig', provider: 'perplexity', apiKey: 'pplx-1' }),
            { success: true }
        );
        assert.deepEqual(
            await sendMessage({ action: 'saveProviderConfig', provider: 'openai', apiKey: '  sk-openai-1  ', model: 'gpt-4o' }),
            { success: true }
        );

        const config = await sendMessage({ action: 'getProviderConfig' });
        assert.equal(config.provider, 'openai');
        assert.equal(config.apiKey, 'sk-openai-1');
        assert.equal(config.model, 'gpt-4o');
        assert.equal(config.providerConfigs.perplexity.apiKey, 'pplx-1');
        assert.equal(sessionStore.perplexityAPIKey, 'pplx-1');
    });

    it('rejects invalid provider configurations cleanly', async () => {
        const badProvider = await sendMessage({
            action: 'saveProviderConfig',
            provider: 'bogus',
            apiKey: 'key'
        });
        assert.match(badProvider.error, /Unsupported AI provider/);

        const badCustom = await sendMessage({
            action: 'saveProviderConfig',
            provider: 'custom',
            apiKey: 'key',
            baseURL: 'not-a-url',
            model: 'm'
        });
        assert.match(badCustom.error, /Invalid base URL/);
        assert.equal(sessionStore.aiProvider, undefined);
    });

    it('summarizes pages using the active non-Perplexity provider', async t => {
        await sendMessage({
            action: 'saveProviderConfig',
            provider: 'anthropic',
            apiKey: 'sk-ant-summary'
        });

        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                content: [{ type: 'text', text: 'Concise Anthropic summary' }]
            })
        );

        const response = await sendMessage({
            action: 'summarize',
            data: {
                title: 'Test Page',
                url: 'https://example.com',
                content: 'Lots of page text here.'
            }
        });

        assert.deepEqual(response, {
            title: 'Test Page',
            url: 'https://example.com',
            summary: 'Concise Anthropic summary'
        });
        const [url, req] = fetchMock.mock.calls[0].arguments;
        assert.equal(url, 'https://api.anthropic.com/v1/messages');
        assert.equal(req.headers['x-api-key'], 'sk-ant-summary');
    });
});
