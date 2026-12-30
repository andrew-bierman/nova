import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { NovaSearch } from '../Shared (Extension)/Resources/nova-shared.js';

let listener;
let key;
globalThis.browser = {
    runtime: { onMessage: { addListener: callback => { listener = callback; } } },
    storage: { session: {
        get: async () => ({ perplexityAPIKey: key }),
        set: async values => { if ('perplexityAPIKey' in values) key = values.perplexityAPIKey; }
    } },
    action: { onClicked: { addListener() {} } }
};
const { clearBackgroundAICache } = await import('../Shared (Extension)/Resources/background.js');

const search = new NovaSearch();
const query = 'What is synthetic search?';
const fixture = {
    output: [
        { type: 'search_results', results: [{ id: 1, url: 'https://one.example/a' }] },
        { type: 'message', role: 'assistant', content: [
            { type: 'output_text', text: 'Synthetic answer [1]' },
            { type: 'ignored', text: 'Ignore me' }
        ] },
        { type: 'reasoning', text: 'Ignore me' },
        { type: 'search_results', results: [{ id: 2, url: 'https://two.example/b' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: ' [2]' }] }
    ]
};

function message(action, data = {}) {
    return new Promise(resolve => {
        assert.equal(listener({ action, query, ...data }, {}, resolve), true);
    });
}

beforeEach(() => {
    clearBackgroundAICache();
});

test('AI search sends Agent requests, caches identical follow-up hits, and reads interleaved typed output', async t => {
    key = 'synthetic-key';
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(fixture));
    const expected = { answer: 'Synthetic answer [1] [2]', sources: [
        'https://one.example/a', 'https://two.example/b'
    ] };
    assert.deepEqual(await search.performAISearch(query, key), expected);
    assert.deepEqual(await message('search'), expected);
    // Repeated identical query through background hits the LRU TTL cache
    assert.deepEqual(await message('askAI'), expected);
    assert.equal(fetch.mock.callCount(), 2);

    // Distinct askAI query still sends a fresh Agent request
    const followUp = 'What is synthetic askAI?';
    assert.deepEqual(await message('askAI', { query: followUp }), expected);
    assert.equal(fetch.mock.callCount(), 3);

    const expectedInputs = [query, query, followUp];
    fetch.mock.calls.forEach(({ arguments: [url, request] }, index) => {
        assert.equal(url, 'https://api.perplexity.ai/v1/agent');
        assert.equal(request.method, 'POST');
        assert.equal(request.headers.Authorization, 'Bearer synthetic-key');
        assert.equal(request.headers['Content-Type'], 'application/json');
        assert.deepEqual(JSON.parse(request.body), { effort: 'fast', input: expectedInputs[index] });
    });
});

test('AI search rejects malformed and non-success responses', async t => {
    key = 'synthetic-key';
    for (const [makeResponse, error] of [
        [() => Response.json({ output: [{ type: 'reasoning' }] }), /Invalid API response format/],
        [() => new Response('{'), /JSON|position|property/i],
        [() => new Response('Unavailable', { status: 503 }), /503/]
    ]) {
        const fetch = t.mock.method(globalThis, 'fetch', async () => makeResponse());
        await assert.rejects(search.performAISearch(query, key), error);
        assert.match((await message('search')).error, error);
        fetch.mock.restore();
    }
});

test('missing key, navigation and web routing send no request', async t => {
    key = undefined;
    const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected request'));
    await assert.rejects(search.performAISearch(query, key), /API key required/);
    assert.deepEqual(await message('askAI'), { error: 'API key not configured' });
    assert.deepEqual(await search.performSearch('https://example.com', 'smart'), {
        type: 'navigate', url: 'https://example.com'
    });
    assert.deepEqual(await search.performSearch('weather', 'web'), {
        type: 'search', url: 'https://www.google.com/search?q=weather'
    });
    assert.equal(fetch.mock.callCount(), 0);
});

test('page summarization still sends its own Sonar request', async t => {
    key = 'synthetic-key';
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [{ message: { content: 'Page summary' } }]
    }));
    const data = { title: 'Fixture', url: 'https://example.com', content: 'Synthetic page.' };
    assert.deepEqual(await message('summarize', { data }), {
        title: data.title, url: data.url, summary: 'Page summary'
    });
    const [url, request] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://api.perplexity.ai/chat/completions');
    assert.equal(JSON.parse(request.body).model, 'sonar');
});

test('toolbar key changes take effect without exposing messages in logs', async t => {
    const logs = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
        t.mock.method(console, method, (...args) => logs.push(JSON.stringify(args)));
    }
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(fixture));
    for (const apiKey of ['first-dummy-key', 'replacement-dummy-key']) {
        assert.deepEqual(await message('saveAPIKey', { apiKey }), { success: true });
        assert.deepEqual(await message('getAPIKey'), { apiKey });
        assert.equal((await message('askAI')).answer, 'Synthetic answer [1] [2]');
        assert.equal(fetch.mock.calls.at(-1).arguments[1].headers.Authorization, 'Bearer ' + apiKey);
    }
    assert.ok(logs.every(line => !line.includes('dummy-key') && !line.includes(query)));
});
