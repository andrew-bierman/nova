import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contentPath = resolve(__dirname, '../Shared (Extension)/Resources/content.js');
const contentSource = readFileSync(contentPath, 'utf8');

/** Builds a small DOM: `el('p', { class: 'ads' }, 'text', child)`. Counts the nodes read. */
function createDom() {
    const stats = { visited: 0 };

    function link(parent, nodes) {
        nodes.forEach((node, index) => {
            node.parentElement = parent;
            node.nextSibling = nodes[index + 1] ?? null;
        });
    }

    function text(value) {
        return {
            nodeType: 3,
            get nodeValue() {
                stats.visited += 1;
                return value;
            }
        };
    }

    function el(tag, attributes = {}, ...children) {
        const nodes = children.map(child => (typeof child === 'string' ? text(child) : child));
        const classes = (attributes.class ?? '').split(' ');
        const element = {
            nodeType: 1,
            tagName: tag.toUpperCase(),
            nodes,
            parentElement: null,
            nextSibling: null,
            firstChild: nodes[0] ?? null,
            hidden: 'hidden' in attributes,
            style: { display: attributes.display ?? 'block', visibility: attributes.visibility ?? 'visible' },
            matches(selector) {
                stats.visited += 1;
                return selector.split(',').map(part => part.trim()).some(part => {
                    if (part.startsWith('.')) return classes.includes(part.slice(1));
                    const attribute = part.match(/^\[([a-z-]+)(?:="(.*)")?\]$/);
                    if (attribute) {
                        const value = attributes[attribute[1]];
                        return attribute[2] === undefined ? value !== undefined : value === attribute[2];
                    }
                    return part === tag;
                });
            },
            contains(other) {
                for (let node = other; node; node = node.parentElement) {
                    if (node === element) return true;
                }
                return false;
            }
        };
        link(element, nodes);
        return element;
    }

    return { el, stats };
}

function loadContentHarness({ body = null, title = 'Test Title', href = 'https://example.com/page' } = {}) {
    let messageListener;
    const findAll = (selector, node = body) => {
        if (!node || node.nodeType !== 1) return [];
        return [...(node.matches(selector) ? [node] : []), ...node.nodes.flatMap(child => findAll(selector, child))];
    };
    const context = vm.createContext({
        document: {
            title,
            body,
            querySelector: selector => findAll(selector)[0] ?? null,
            querySelectorAll: selector => findAll(selector)
        },
        window: {
            location: { href },
            getComputedStyle: element => element.style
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

const { el } = createDom();

describe('content.js', () => {
    it('extracts and cleans content from preferred article selector', () => {
        const body = el('body', {}, 'Fallback body text', el('article', {},
            el('script', {}, 'track()'),
            '  Hello\n\n   world   from   article  ',
            el('nav', {}, 'Next article')));
        const { context } = loadContentHarness({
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
    });

    it('truncates extracted content to 8000 characters', () => {
        const longText = 'a'.repeat(9500);
        const { context } = loadContentHarness({
            body: el('body', {}, longText)
        });

        const result = context.getPageContent();
        assert.equal(result.content.length, 8000);
    });

    it('returns empty content without throwing when document.body is null (XML/SVG)', () => {
        const { context } = loadContentHarness({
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
            body: el('body', {}, 'Body text'),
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
            body: el('body', {}, 'Body text')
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
        const { context } = loadContentHarness({
            body: el('body', {}, 'Body',
                el('article', {}, 'First article with ', el('article', {}, 'Nested comment')),
                el('article', {}, 'Second article'))
        });

        assert.equal(context.getPageContent().content, 'First article with Nested comment Second article');
    });

    it('leaves out hidden and excluded content at any depth', () => {
        const { context } = loadContentHarness({
            body: el('body', {},
                el('div', { display: 'none' }, el('article', {}, 'Hidden article')),
                el('aside', {}, el('article', {}, 'Sidebar article')),
                el('article', {},
                    'Shown',
                    el('p', { hidden: '' }, 'Hidden attribute'),
                    el('p', { visibility: 'hidden' }, 'Invisible', el('b', {}, 'shown again')),
                    el('p', { 'aria-hidden': 'true' }, 'Decorative'),
                    el('div', { class: 'cookie-banner' }, 'Cookies')))
        });

        assert.equal(context.getPageContent().content, 'Shown shown again');
    });

    it('reads only the main region of a page without articles', () => {
        const regions = [['main', {}], ['div', { role: 'main' }], ['div', { class: 'content' }]];
        for (const [tag, attributes] of regions) {
            const { context } = loadContentHarness({
                body: el('body', {}, 'Account menu', el(tag, attributes, 'Inside'), 'Related links')
            });
            assert.equal(context.getPageContent().content, 'Inside', `${tag} ${JSON.stringify(attributes)}`);
        }

        const { context } = loadContentHarness({
            body: el('body', {},
                'Account menu',
                el('div', { class: 'content' }, 'Shown region'),
                el('main', { display: 'none' }, 'Hidden region'))
        });
        assert.equal(context.getPageContent().content, 'Shown region');
    });

    it('stops reading a very long page once it has enough text', () => {
        const { el: build, stats } = createDom();
        const paragraphs = Array.from({ length: 25_000 }, (_, i) => build('p', {}, `Paragraph number ${i}.`));
        const body = build('body', {}, build('main', {}, ...paragraphs));
        const { context } = loadContentHarness({ body });
        // Finding the root costs one look per element in this DOM; browsers do that natively
        context.document.querySelectorAll = () => [];
        context.document.querySelector = selector => (selector === 'main' ? body.firstChild : null);

        const { content } = context.getPageContent();
        assert.equal(content.length, 8000);
        assert.ok(content.startsWith('Paragraph number 0. Paragraph number 1. '));
        assert.ok(stats.visited < 1500, `read ${stats.visited} of 50,000 nodes`);
    });
});
