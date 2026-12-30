import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    AnswerInterruptedError,
    EventStreamParser,
    buildStreamingRequest,
    streamAISearch
} from '../Shared (Extension)/Resources/provider-stream.js';
import { normalizeProviderConfig } from '../Shared (Extension)/Resources/nova-shared.js';

const encoder = new TextEncoder();
const configFor = provider => ({
    provider,
    apiKey: 'secret-key',
    ...(provider === 'custom' ? { baseURL: 'http://localhost:11434/v1', model: 'llama' } : {})
});
const sse = events => events.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('');

/** A reply whose body arrives in the given pieces, then ends, breaks or stays open. */
function streamed(pieces, { ending = 'close', onCancel = () => {}, signal } = {}) {
    const queue = pieces.map(piece => typeof piece === 'string' ? encoder.encode(piece) : piece);
    const body = new ReadableStream({
        start(controller) {
            signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
        },
        pull(controller) {
            if (queue.length > 0) controller.enqueue(queue.shift());
            else if (ending === 'close') controller.close();
            else if (ending === 'break') controller.error(new TypeError('network connection was lost'));
            else return new Promise(() => {});
        },
        cancel: onCancel
    }, { highWaterMark: 0 });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

/** One answer, "Tides follow the **Moon** 🌕.", as each provider streams it. */
const TEXT = ['Tides follow ', 'the **Moon**', ' 🌕.'];
const ANSWER = TEXT.join('');
const SOURCE = 'https://example.com/tides';
const STREAMS = {
    perplexity: [
        { type: 'response.created', response: { status: 'in_progress' } },
        { type: 'response.reasoning.search_results', results: [{ url: SOURCE }, { url: 'javascript:alert(1)' }] },
        ...TEXT.map(delta => ({ type: 'response.output_text.delta', delta })),
        { type: 'response.completed', response: { status: 'completed' } }
    ],
    anthropic: [
        { type: 'message_start', message: { content: [] } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'ping' },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hidden' } },
        ...TEXT.map(text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' }
    ],
    google: [
        { candidates: [{ content: { parts: [{ text: 'hidden', thought: true }] } }] },
        ...TEXT.map(text => ({ candidates: [{ content: { parts: [{ text }] } }] })),
        {
            candidates: [{
                finishReason: 'STOP',
                groundingMetadata: { groundingChunks: [{ web: { uri: SOURCE } }, { web: { uri: 'data:,x' } }] }
            }]
        }
    ],
    custom: [
        { choices: [{ delta: { role: 'assistant', content: '' } }] },
        ...TEXT.map(content => ({ choices: [{ delta: { content } }] })),
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
        { choices: [], citations: [SOURCE] },
        '[DONE]'
    ]
};
STREAMS.openai = STREAMS.openrouter = STREAMS.custom;

describe('EventStreamParser', () => {
    it('gives the same events wherever the text is cut, for every line ending', () => {
        for (const lineEnd of ['\n', '\r\n', '\r']) {
            const text = [': keep-alive', 'event: note', 'data: one', 'data:two', '', 'id: 7', '', 'data: three', '', '']
                .join(lineEnd);
            for (let first = 0; first <= text.length; first += 1) {
                for (let second = first; second <= text.length; second += 1) {
                    const parser = new EventStreamParser();
                    const events = [text.slice(0, first), text.slice(first, second), text.slice(second)]
                        .flatMap(piece => parser.push(piece));
                    assert.deepEqual([...events, ...parser.end()], ['one\ntwo', 'three']);
                }
            }
        }
    });

    it('keeps a last event that has no blank line after it', () => {
        const parser = new EventStreamParser();
        assert.deepEqual(parser.push('data: last'), []);
        assert.deepEqual(parser.end(), ['last']);
    });

    it('strips a leading UTF-8 BOM per SSE spec even when split across chunks', () => {
        const parser = new EventStreamParser();
        assert.deepEqual(parser.push(''), []);
        assert.deepEqual(parser.push('\uFEFF'), []);
        assert.deepEqual(parser.push('data: hello\n\n'), ['hello']);
        assert.deepEqual(parser.end(), []);
    });
});

describe('buildStreamingRequest', () => {
    it('turns on streaming the way each provider expects and changes nothing else', () => {
        const google = buildStreamingRequest(normalizeProviderConfig(configFor('google')), 'tides?');
        assert.match(google.url, /\/models\/[^/:]+:streamGenerateContent\?alt=sse$/);
        assert.equal('stream' in JSON.parse(google.body), false);

        for (const provider of ['perplexity', 'anthropic', 'openai', 'openrouter', 'custom']) {
            const { url, body } = buildStreamingRequest(normalizeProviderConfig(configFor(provider)), 'tides?');
            assert.equal(JSON.parse(body).stream, true, provider);
            assert.doesNotMatch(url, /secret-key/);
        }
        assert.deepEqual(
            JSON.parse(buildStreamingRequest(normalizeProviderConfig(configFor('perplexity')), 'tides?').body),
            { effort: 'fast', input: 'tides?', stream: true }
        );
    });
});

describe('streamAISearch', () => {
    for (const [provider, events] of Object.entries(STREAMS)) {
        it(`${provider}: reports text as it arrives, even one byte at a time`, async t => {
            const bytes = encoder.encode(sse(events));
            t.mock.method(globalThis, 'fetch', async () => streamed([...bytes].map(byte => Uint8Array.of(byte))));

            const updates = [];
            const result = await streamAISearch(' tides? ', configFor(provider), {
                onUpdate: ({ answer }) => updates.push(answer)
            });
            assert.deepEqual(result, {
                answer: ANSWER,
                sources: provider === 'anthropic' ? [] : [SOURCE],
                truncated: false
            });
            assert.deepEqual(updates, TEXT.map((_, index) => TEXT.slice(0, index + 1).join('')));
        });

        it(`${provider}: an answer that ends early is an interruption that keeps its text`, async t => {
            const cut = sse(events.slice(0, events.findIndex(event => JSON.stringify(event).includes('Moon')) + 1));
            for (const ending of ['close', 'break']) {
                const mock = t.mock.method(globalThis, 'fetch', async () => streamed([cut], { ending }));
                await assert.rejects(streamAISearch('tides?', configFor(provider)), error => {
                    assert.ok(error instanceof AnswerInterruptedError);
                    assert.equal(error.partial.answer, 'Tides follow the **Moon**');
                    assert.doesNotMatch(error.message, /secret-key/);
                    return true;
                });
                mock.mock.restore();
            }
        });
    }

    it('says when the provider stopped at its length limit', async t => {
        const cases = {
            perplexity: [STREAMS.perplexity[2], { type: 'response.incomplete', response: {} }],
            anthropic: [STREAMS.anthropic[4], { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }],
            google: [{ candidates: [{ content: { parts: [{ text: 'Tides' }] }, finishReason: 'MAX_TOKENS' }] }],
            openai: [{ choices: [{ delta: { content: 'Tides' }, finish_reason: 'length' }] }, '[DONE]']
        };
        for (const [provider, events] of Object.entries(cases)) {
            const mock = t.mock.method(globalThis, 'fetch', async () => streamed([sse(events)]));
            assert.equal((await streamAISearch('tides?', configFor(provider))).truncated, true, provider);
            mock.mock.restore();
        }
    });

    it('reports a provider error in the stream without repeating its text', async t => {
        const cases = {
            perplexity: { type: 'response.failed', error: { message: 'bad secret-key' } },
            anthropic: { type: 'error', error: { type: 'overloaded_error', message: 'bad secret-key' } },
            google: { error: { code: 503, message: 'bad secret-key' } },
            openrouter: { error: { code: 502, message: 'bad secret-key' }, choices: [{ delta: {}, finish_reason: 'error' }] }
        };
        for (const [provider, event] of Object.entries(cases)) {
            const mock = t.mock.method(globalThis, 'fetch', async () => streamed([sse([event])]));
            await assert.rejects(streamAISearch('tides?', configFor(provider)), error => {
                assert.equal(error instanceof AnswerInterruptedError, false, 'nothing was shown, so nothing was interrupted');
                assert.match(error.message, /stopped before the answer was finished/);
                assert.doesNotMatch(error.message, /secret-key/);
                return true;
            });
            mock.mock.restore();
        }
    });

    it('prefers the whole reply in the closing event and adds its sources', async t => {
        const response = {
            output: [
                { type: 'search_results', results: [{ url: SOURCE }] },
                { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Settled answer' }] }
            ]
        };
        t.mock.method(globalThis, 'fetch', async () => streamed([
            sse([{ type: 'response.output_text.delta', delta: 'Settled ans' }, { type: 'response.completed', response }])
        ]));
        assert.deepEqual(await streamAISearch('tides?', configFor('perplexity')),
            { answer: 'Settled answer', sources: [SOURCE], truncated: false });
    });

    it('returns at the last event even if the server keeps the connection open', async t => {
        let cancelled = false;
        t.mock.method(globalThis, 'fetch', async () =>
            streamed([sse(STREAMS.openai)], { ending: 'open', onCancel: () => { cancelled = true; } }));
        assert.equal((await streamAISearch('tides?', configFor('openai'))).answer, ANSWER);
        assert.equal(cancelled, true);
    });

    it('treats an unreadable event as a failure instead of dropping words', async t => {
        t.mock.method(globalThis, 'fetch', async () =>
            streamed([sse([STREAMS.openai[1], '{"choices":[{"delta":', STREAMS.openai[3], '[DONE]'])]));
        await assert.rejects(streamAISearch('tides?', configFor('openai')),
            error => error instanceof AnswerInterruptedError && error.partial.answer === TEXT[0]);
    });

    it('accepts a server that ignores the request to stream', async t => {
        t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: 'Whole' } }] }));
        assert.deepEqual(await streamAISearch('tides?', configFor('custom')),
            { answer: 'Whole', sources: [], truncated: false });
    });

    it('asks once more without streaming when streaming is refused and cancels the refused body', async t => {
        let cancelled = false;
        const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
            if (JSON.parse(body).stream) {
                const refusedBody = new ReadableStream({
                    cancel() { cancelled = true; }
                });
                return new Response(refusedBody, { status: 400 });
            }
            return Response.json({ choices: [{ message: { content: 'Whole' } }] });
        });
        assert.equal((await streamAISearch('tides?', configFor('openai'))).answer, 'Whole');
        assert.equal(fetch.mock.callCount(), 2);
        assert.equal(cancelled, true);
    });

    it('isolates snapshot source arrays so caller mutations never corrupt stream state', async t => {
        t.mock.method(globalThis, 'fetch', async () => streamed([sse(STREAMS.perplexity)]));
        const seen = [];
        const result = await streamAISearch('tides?', configFor('perplexity'), {
            onUpdate: snapshot => {
                seen.push([...snapshot.sources]);
                snapshot.sources.push('https://mutated.invalid');
            }
        });
        assert.deepEqual(result.sources, [SOURCE]);
        assert.ok(seen.length >= 1 && seen.every(list => list.length === 1 && list[0] === SOURCE));
    });

    it('explains refused, failed and unreachable requests, retrying only busy providers', async t => {
        const cases = [
            [401, /Invalid or expired API key \(401\)/],
            [403, /Access denied \(403\)/],
            [429, /Rate limit exceeded/],
            [503, /OpenAI service unavailable \(503\)/],
            [404, /API request failed: 404/]
        ];
        for (const [status, message] of cases) {
            const { mock } = t.mock.method(globalThis, 'fetch', async () => new Response('no', { status }));
            await assert.rejects(streamAISearch('tides?', configFor('openai')), message);
            assert.equal(mock.callCount(), [429, 503].includes(status) ? 3 : 1, `calls for ${status}`);
            mock.restore();
        }
        t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Load failed'); });
        await assert.rejects(streamAISearch('tides?', configFor('openai')), /Can't reach OpenAI/);
    });

    it('answers once a busy provider is free again', async t => {
        let calls = 0;
        t.mock.method(globalThis, 'fetch', async () =>
            ++calls === 1 ? new Response('busy', { status: 503 }) : streamed([sse(STREAMS.openai)]));
        assert.equal((await streamAISearch('tides?', configFor('openai'))).answer, ANSWER);
        assert.equal(calls, 2);
    });

    it('sends nothing without a key or a question', async t => {
        const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected request'));
        await assert.rejects(streamAISearch('tides?', { provider: 'openai', apiKey: ' ' }), /API key required/);
        await assert.rejects(streamAISearch('  ', configFor('openai')), /query is required/);
        assert.equal(fetch.mock.callCount(), 0);
    });

    it('times out on silence, not on length', async t => {
        const pieces = STREAMS.openai.map(event => sse([event]));
        t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
            const response = streamed([], { ending: 'open', signal });
            const reader = streamed(pieces).body.getReader();
            const slow = new ReadableStream({
                async pull(controller) {
                    await new Promise(resolve => setTimeout(resolve, 60));
                    const { done, value } = await reader.read();
                    if (done) controller.close();
                    else controller.enqueue(value);
                }
            });
            return new Response(slow, { headers: response.headers });
        });
        const started = performance.now();
        const { answer } = await streamAISearch('tides?', configFor('openai'), { stallTimeoutMs: 250 });
        assert.equal(answer, ANSWER);
        assert.ok(performance.now() - started > 250, 'the whole answer took longer than the silence allowed');

        globalThis.fetch.mock.restore();
        t.mock.method(globalThis, 'fetch', async (_url, { signal }) =>
            streamed([sse([STREAMS.openai[1]])], { ending: 'open', signal }));
        await assert.rejects(streamAISearch('tides?', configFor('openai'), { stallTimeoutMs: 30 }),
            error => error instanceof AnswerInterruptedError && /timed out/.test(error.message));
    });

    it('stops when asked to, before or during the answer', async t => {
        t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
            signal.throwIfAborted();
            return streamed([sse([STREAMS.openai[1]])], { ending: 'open', signal });
        });
        const during = new AbortController();
        await assert.rejects(streamAISearch('tides?', configFor('openai'), {
            signal: during.signal,
            onUpdate: () => during.abort()
        }), { name: 'AbortError' });
        await assert.rejects(streamAISearch('tides?', configFor('openai'), { signal: AbortSignal.abort() }),
            { name: 'AbortError' });
    });
});
