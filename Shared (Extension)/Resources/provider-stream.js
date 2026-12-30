// Streams AI answers, so text shows as the provider writes it instead of all at once.
// Requests and whole replies are still described in nova-shared.js; this file only adds
// each provider's streaming switch and how to read its events.

import {
    buildProviderRequest,
    fetchWithRetry,
    isSafeHttpUrl,
    normalizeProviderConfig,
    parseProviderResponse
} from './nova-shared.js';

/** How long the provider may stay silent. A long answer that keeps arriving never times out. */
const STALL_TIMEOUT_MS = 30_000;

/** The longest timer there is: the stall timer ends a request, not the retry helper's deadline. */
const NO_DEADLINE_MS = 2 ** 31 - 1;

/**
 * @typedef {Object} AnswerSoFar
 * @property {string} answer
 * @property {string[]} sources
 * @property {boolean} truncated - The provider stopped at its length limit
 */

/** An answer that began and then broke off. `partial` holds what had arrived. */
export class AnswerInterruptedError extends Error {
    /**
     * @param {string} message
     * @param {AnswerSoFar} partial
     */
    constructor(message, partial) {
        super(message);
        this.name = 'AnswerInterruptedError';
        this.partial = partial;
    }
}

/** Reads server-sent events from text that may be cut anywhere, even inside a line ending. */
export class EventStreamParser {
    constructor() {
        this.pending = '';
        this.data = [];
    }

    /**
     * @param {string} text - The next piece of the stream
     * @returns {string[]} The data of every event it completed
     */
    push(text) {
        this.pending += text;
        const events = [];
        // A final \r may be the first half of \r\n, so it waits for the next piece
        const lineEnd = /\r\n|\n|\r(?!$)/g;
        let start = 0;
        for (let match; (match = lineEnd.exec(this.pending)); start = lineEnd.lastIndex) {
            this.readLine(this.pending.slice(start, match.index), events);
        }
        this.pending = this.pending.slice(start);
        return events;
    }

    /** @returns {string[]} The last event, when the stream ended without a blank line after it */
    end() {
        const events = [];
        this.readLine(this.pending.replace(/\r$/, ''), events);
        this.readLine('', events);
        this.pending = '';
        return events;
    }

    readLine(line, events) {
        if (line === '') {
            if (this.data.length > 0) events.push(this.data.join('\n'));
            this.data = [];
        } else if (line.startsWith('data:')) {
            this.data.push(line.slice(line[5] === ' ' ? 6 : 5));
        }
        // Comments, which keep the connection open, and event names, which the data repeats
    }
}

/**
 * Collects one answer from a provider's events. Each reader below takes an event and
 * updates the state: `finished` means the answer is whole, `closed` that no more events
 * are worth waiting for, `failed` that the provider reported an error.
 */
const EVENT_READERS = {
    perplexity(event, state) {
        switch (event.type) {
            case 'response.output_text.delta':
                state.addText(event.delta);
                break;
            case 'response.reasoning.search_results':
                state.addSources(event.results);
                break;
            case 'response.output_item.done':
                if (event.item?.type === 'search_results') state.addSources(event.item.results);
                break;
            case 'response.incomplete':
            case 'response.completed':
                state.truncated = event.type === 'response.incomplete';
                state.finished = state.closed = true;
                state.addWholeReply(event.response);
                break;
            case 'response.failed':
            case 'response.cancelled':
                state.failed = true;
                break;
        }
    },

    anthropic(event, state) {
        switch (event.type) {
            case 'content_block_delta':
                if (event.delta?.type === 'text_delta') state.addText(event.delta.text);
                break;
            case 'message_delta':
                if (event.delta?.stop_reason === 'max_tokens') state.truncated = true;
                break;
            case 'message_stop':
                state.finished = state.closed = true;
                break;
            case 'error':
                state.failed = true;
                break;
        }
    },

    google(event, state) {
        if (event.error) state.failed = true;
        const candidate = event.candidates?.[0];
        for (const part of candidate?.content?.parts ?? []) {
            if (!part?.thought) state.addText(part?.text);
        }
        state.addSources(candidate?.groundingMetadata?.groundingChunks?.map(chunk => chunk?.web?.uri));
        if (candidate?.finishReason) {
            state.finished = true;
            state.truncated = candidate.finishReason === 'MAX_TOKENS';
        }
    },

    // OpenAI, OpenRouter and custom servers
    compatible(event, state) {
        if (event.error) state.failed = true;
        const choice = event.choices?.[0];
        state.addText(choice?.delta?.content);
        state.addSources(event.citations);
        if (choice?.finish_reason) {
            // Not closed: sources can come after the last piece of text
            state.finished = true;
            state.truncated = choice.finish_reason === 'length';
        }
    }
};

class AnswerState {
    constructor(provider) {
        this.provider = provider;
        this.read = EVENT_READERS[provider] ?? EVENT_READERS.compatible;
        this.answer = '';
        this.sources = new Set();
        this.truncated = this.finished = this.closed = this.failed = false;
    }

    addText(text) {
        if (typeof text === 'string') this.answer += text;
    }

    addSources(sources) {
        if (!Array.isArray(sources)) return;
        for (const source of sources) {
            const url = typeof source === 'string' ? source : source?.url;
            if (isSafeHttpUrl(url)) this.sources.add(url);
        }
    }

    /** The closing event can repeat the whole reply, which then settles what was said. */
    addWholeReply(reply) {
        if (!Array.isArray(reply?.output)) return;
        try {
            const { answer, sources } = parseProviderResponse(this.provider, 'search', reply);
            this.answer = answer;
            this.addSources(sources);
        } catch {
            // It came without the text, so the pieces already collected stand
        }
    }

    /** @param {string} data */
    accept(data) {
        if (data.trim() === '[DONE]') {
            this.finished = this.closed = true;
            return;
        }
        if (!data.startsWith('{')) return;
        let event;
        try {
            event = JSON.parse(data);
        } catch {
            // Skipping it could drop words from the middle of the answer without a trace
            this.failed = true;
            return;
        }
        this.read(event, this);
    }

    /** @returns {AnswerSoFar} */
    snapshot() {
        return { answer: this.answer, sources: [...this.sources], truncated: this.truncated };
    }
}

/**
 * Builds the streaming form of a search request.
 * @param {ReturnType<typeof normalizeProviderConfig>} config
 * @param {string} userPrompt
 * @returns {{url: string, headers: Record<string, string>, body: string}}
 */
export function buildStreamingRequest(config, userPrompt) {
    const request = buildProviderRequest(config, { operation: 'search', userPrompt });
    if (config.provider === 'google') {
        return { ...request, url: request.url.replace(/:generateContent$/, ':streamGenerateContent?alt=sse') };
    }
    return { ...request, body: JSON.stringify({ ...JSON.parse(request.body), stream: true }) };
}

function statusError(status, name) {
    if (status === 401) return new Error('Invalid or expired API key (401)');
    if (status === 403) return new Error('Access denied (403)');
    if (status === 429) return new Error('Rate limit exceeded. Please try again later (429)');
    if (status >= 500) return new Error(`${name} service unavailable (${status})`);
    return new Error(`API request failed: ${status}`);
}

/**
 * Asks the AI provider a question and reports the answer as it arrives. A server that
 * answers with one JSON reply instead of a stream works too, without updates.
 * @param {string} query
 * @param {string|Object} apiKeyOrConfig - As for `requestAISearch`
 * @param {Object} [options]
 * @param {(soFar: AnswerSoFar) => void} [options.onUpdate] - Called when text was added
 * @param {AbortSignal} [options.signal] - Stops the request; the call then rejects with an AbortError
 * @param {number} [options.stallTimeoutMs]
 * @returns {Promise<AnswerSoFar>}
 * @throws {AnswerInterruptedError} When the answer broke off after some text had arrived
 */
export async function streamAISearch(query, apiKeyOrConfig, {
    onUpdate = () => {},
    signal,
    stallTimeoutMs = STALL_TIMEOUT_MS
} = {}) {
    const config = normalizeProviderConfig(apiKeyOrConfig);
    const prompt = typeof query === 'string' ? query.trim() : '';
    if (!prompt) throw new Error('Search query is required');
    const { name } = config.meta;

    const controller = new AbortController();
    const stop = () => controller.abort();
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });

    let stalled = false;
    let timer;
    const heard = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            stalled = true;
            controller.abort();
        }, stallTimeoutMs);
    };
    // Busy providers (429, 502, 503, 504) are asked again, as for a whole reply
    const releases = [];
    const send = async ({ url, headers, body }) => {
        heard();
        const { response, cleanup } = await fetchWithRetry(
            url,
            { method: 'POST', headers, body, signal: controller.signal },
            { timeoutMs: NO_DEADLINE_MS, secrets: [config.apiKey] }
        );
        releases.push(cleanup);
        return response;
    };

    const state = new AnswerState(config.provider);
    try {
        let response = await send(buildStreamingRequest(config, prompt));
        if (response.status === 400) {
            // Some models and servers take the same question only without streaming
            response = await send(buildProviderRequest(config, { operation: 'search', userPrompt: prompt }));
        }
        if (!response.ok) throw statusError(response.status, name);
        heard();

        if (!/^text\/event-stream\b/i.test(response.headers?.get('content-type') ?? '') || !response.body) {
            const reply = parseProviderResponse(config.provider, 'search', await response.json());
            return { ...reply, truncated: false };
        }

        await readEvents(response.body, state, { heard, onUpdate });
        if (state.failed || !state.finished) throw new Error(`${name} stopped before the answer was finished.`);
        if (!state.answer.trim()) throw new Error('Invalid API response format');
        return state.snapshot();
    } catch (error) {
        if (signal?.aborted) throw new DOMException('The search was stopped', 'AbortError');

        const problem = stalled ? new Error('AI search request timed out')
            : error instanceof TypeError
                ? new Error(`Can't reach ${name}. Check your internet connection and try again.`)
                : error;
        if (state.answer.trim()) throw new AnswerInterruptedError(problem.message, state.snapshot());
        throw problem;
    } finally {
        clearTimeout(timer);
        releases.forEach(release => release());
        signal?.removeEventListener('abort', stop);
    }
}

async function readEvents(body, state, { heard, onUpdate }) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const parser = new EventStreamParser();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            heard();
            const events = done
                ? [...parser.push(decoder.decode()), ...parser.end()]
                : parser.push(decoder.decode(value, { stream: true }));

            const before = state.answer;
            for (const data of events) {
                state.accept(data);
                if (state.closed || state.failed) break;
            }
            if (state.answer !== before) onUpdate(state.snapshot());
            if (done || state.closed || state.failed) return;
        }
    } finally {
        // The server may keep the connection open after its last event
        reader.cancel().catch(() => {});
    }
}
