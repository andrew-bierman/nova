import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contentPath = resolve(__dirname, '../Shared (Extension)/Resources/content.js');
const contentSource = readFileSync(contentPath, 'utf8');

function createFakeElement({ text = '', removedSelectors = [] } = {}) {
    const removed = [];
    const matchedRemovals = removedSelectors.map(selector => ({
        selector,
        remove: () => removed.push(selector)
    }));

    return {
        innerText: text,
        textContent: text,
        removed,
        cloneNode() {
            return {
                innerText: text,
                textContent: text,
                querySelectorAll: () => matchedRemovals
            };
        }
    };
}

function loadContentHarness({ selectors = {}, body = null, title = 'Test Title', href = 'https://example.com/page' } = {}) {
    let messageListener;
    const context = vm.createContext({
        document: {
            title,
            body,
            querySelector: selector => selectors[selector] || null
        },
        window: {
            location: { href }
        },
        browser: {
            runtime: {
                onMessage: {
                    addListener: cb => {
                        messageListener = cb;
                    }
                }
            }
        },
        console: { log() {}, error() {}, warn() {} }
    });

    vm.runInContext(contentSource, context, { filename: contentPath });
    return { context, messageListener };
}

describe('content.js', () => {
    it('extracts and cleans content from preferred article selector', () => {
        const article = createFakeElement({
            text: '  Hello\n\n   world   from   article  ',
            removedSelectors: ['script', 'nav']
        });
        const body = createFakeElement({ text: 'Fallback body text' });
        const { context } = loadContentHarness({
            selectors: { article },
            body,
            title: 'Article Title',
            href: 'https://example.com/post'
        });

        const result = structuredClone(context.getPageContent());
        assert.deepEqual(result, {
            title: 'Article Title',
            url: 'https://example.com/post',
            content: 'Hello world from article'
        });
        assert.deepEqual(article.removed, ['script', 'nav']);
    });

    it('truncates extracted content to 8000 characters', () => {
        const longText = 'a'.repeat(9500);
        const { context } = loadContentHarness({
            body: createFakeElement({ text: longText })
        });

        const result = context.getPageContent();
        assert.equal(result.content.length, 8000);
    });

    it('returns empty content without throwing when document.body is null (XML/SVG)', () => {
        const { context } = loadContentHarness({
            selectors: {},
            body: null,
            title: '',
            href: 'https://example.com/feed.xml'
        });

        const result = structuredClone(context.getPageContent());
        assert.deepEqual(result, {
            title: '',
            url: 'https://example.com/feed.xml',
            content: ''
        });
    });

    it('handles getPageContent and getContent messages and returns true', () => {
        const { messageListener } = loadContentHarness({
            body: createFakeElement({ text: 'Body text' }),
            title: 'Doc',
            href: 'https://example.com'
        });

        const responses = [];
        assert.equal(
            messageListener({ action: 'getPageContent' }, {}, res => responses.push(res)),
            true
        );
        assert.equal(
            messageListener({ message: 'getContent' }, {}, res => responses.push(res)),
            true
        );
        assert.deepEqual(structuredClone(responses), [
            { title: 'Doc', url: 'https://example.com', content: 'Body text' },
            { title: 'Doc', url: 'https://example.com', content: 'Body text' }
        ]);
    });

    it('guards null, undefined, non-object, and unhandled messages by returning false', () => {
        const { messageListener } = loadContentHarness({
            body: createFakeElement({ text: 'Body text' })
        });

        const responses = [];
        const sendResponse = res => responses.push(res);

        assert.equal(messageListener(null, {}, sendResponse), false);
        assert.equal(messageListener(undefined, {}, sendResponse), false);
        assert.equal(messageListener('getPageContent', {}, sendResponse), false);
        assert.equal(messageListener(['getPageContent'], {}, sendResponse), false);
        assert.equal(messageListener({ action: 'unknownAction' }, {}, sendResponse), false);
        assert.equal(responses.length, 0);
    });

    it('collects multiple top-level articles without duplicating nested articles', () => {
        const nested = createFakeElement({ text: 'Nested comment' });
        const first = {
            ...createFakeElement({ text: 'First article with Nested comment' }),
            contains: el => el === nested
        };
        const second = {
            ...createFakeElement({ text: 'Second article' }),
            contains: () => false
        };
        nested.contains = () => false;

        let messageListener;
        const context = vm.createContext({
            document: {
                title: 'Feed',
                body: createFakeElement({ text: 'Body' }),
                querySelector: () => first,
                querySelectorAll: sel => (sel === 'article' ? [first, nested, second] : [])
            },
            window: { location: { href: 'https://example.com/feed' } },
            browser: { runtime: { onMessage: { addListener: cb => { messageListener = cb; } } } },
            console: { log() {}, error() {}, warn() {} }
        });
        vm.runInContext(contentSource, context, { filename: contentPath });

        const result = structuredClone(context.getPageContent());
        assert.equal(result.content, 'First article with Nested comment Second article');
        assert.equal(typeof messageListener, 'function');
    });
});
