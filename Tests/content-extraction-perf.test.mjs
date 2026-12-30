import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contentPath = resolve(__dirname, '../Shared (Extension)/Resources/content.js');
const contentSource = readFileSync(contentPath, 'utf8');

function createTrackedDom() {
    const stats = { matchesCalls: 0, styleCalls: 0 };

    function link(parent, nodes) {
        nodes.forEach((node, index) => {
            node.parentElement = parent;
            node.nextSibling = nodes[index + 1] ?? null;
        });
    }

    function text(value) {
        return {
            nodeType: 3,
            nodeValue: value,
            parentElement: null,
            nextSibling: null
        };
    }

    function el(tag, attrs = {}, ...children) {
        const nodes = children.map(child => (typeof child === 'string' ? text(child) : child));
        const classes = (attrs.class || '').split(/\s+/).filter(Boolean);
        const element = {
            nodeType: 1,
            tagName: tag.toUpperCase(),
            nodes,
            parentElement: null,
            nextSibling: null,
            firstChild: nodes[0] ?? null,
            hidden: 'hidden' in attrs,
            style: { display: attrs.display || 'block', visibility: attrs.visibility || 'visible' },
            getAttribute: name => (name in attrs ? attrs[name] : null),
            matches(selector) {
                stats.matchesCalls += 1;
                return selector.split(',').map(p => p.trim()).some(part => {
                    if (part.startsWith('.')) return classes.includes(part.slice(1));
                    const attrMatch = part.match(/^\[([a-z-]+)(?:="(.*)")?\]$/);
                    if (attrMatch) {
                        const val = attrs[attrMatch[1]];
                        return attrMatch[2] === undefined ? val !== undefined : val === attrMatch[2];
                    }
                    return part.toUpperCase() === element.tagName;
                });
            },
            contains(other) {
                for (let node = other; node; node = node.parentElement) {
                    if (node === element) return true;
                }
                return false;
            },
            querySelectorAll(selector) {
                const results = [];
                const visit = node => {
                    if (!node || node.nodeType !== 1) return;
                    if (node !== element && node.matches(selector)) results.push(node);
                    for (const child of node.nodes) visit(child);
                };
                visit(element);
                return results;
            }
        };
        link(element, nodes);
        return element;
    }

    function load({ head = null, body = null, title = 'Doc', href = 'https://example.com/doc', lang = '' } = {}) {
        const findAll = (selector, node = body) => {
            if (!node || node.nodeType !== 1) return [];
            const selfMatch = selector.split(',').map(p => p.trim()).some(part => {
                if (part.startsWith('.')) return (node.getAttribute('class') || '').split(/\s+/).includes(part.slice(1));
                const attrMatch = part.match(/^\[([a-z-]+)(?:="(.*)")?\]$/);
                if (attrMatch) {
                    const val = node.getAttribute(attrMatch[1]);
                    return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
                }
                return part.toUpperCase() === node.tagName;
            });
            return [...(selfMatch ? [node] : []), ...node.nodes.flatMap(child => findAll(selector, child))];
        };

        const context = vm.createContext({
            document: {
                title,
                documentElement: lang ? { getAttribute: name => (name === 'lang' ? lang : null) } : null,
                head,
                body,
                querySelector: selector => findAll(selector, body)[0] ?? null,
                querySelectorAll: selector => findAll(selector, body)
            },
            window: {
                location: { href },
                getComputedStyle: element => {
                    stats.styleCalls += 1;
                    return element.style;
                }
            },
            browser: { runtime: { onMessage: { addListener() {} } } },
            console: { log() {}, error() {}, warn() {} }
        });

        vm.runInContext(contentSource, context, { filename: contentPath });
        return context;
    }

    return { el, stats, load };
}

describe('content.js performance caching, JSON-LD metadata fallback, and edge resilience', () => {
    it('skips CSS selector matching and getComputedStyle for excluded tags and memoizes shared ancestors across many articles', () => {
        const { el, stats, load } = createTrackedDom();
        const articles = Array.from({ length: 40 }, (_, i) =>
            el('article', {},
                el('script', {}, 'console.log("ad")'),
                el('svg', {}, 'vector path'),
                el('iframe', {}, 'iframe fallback'),
                el('nav', {}, 'breadcrumb nav'),
                el('p', { 'data-nosnippet': '' }, 'Do not snippet'),
                el('p', {}, `Post ${i} body`)
            )
        );
        const feed = el('div', { class: 'feed-wrapper' }, ...articles);
        const shell = el('div', { class: 'app-shell' }, feed);
        const body = el('body', {}, shell);

        const context = load({ body });
        const extracted = structuredClone(context.getPageContent());

        assert.match(extracted.content, /Post 0 body Post 1 body/);
        assert.equal(extracted.content.includes('ad'), false);
        assert.equal(extracted.content.includes('iframe fallback'), false);
        assert.equal(extracted.content.includes('Do not snippet'), false);

        // Shared ancestors (body, app-shell, feed-wrapper) should be evaluated once, not 40x
        // And 160 excluded tag nodes (script/svg/iframe/nav) should incur 0 matches() or getComputedStyle() calls
        assert.ok(stats.styleCalls < 130, `expected memoized style calls < 130, got ${stats.styleCalls}`);
        assert.ok(stats.matchesCalls < 140, `expected fast-path matches calls < 140, got ${stats.matchesCalls}`);
    });

    it('extracts missing metadata from Schema.org JSON-LD @graph without overriding meta tags or crashing on malformed JSON', () => {
        const { el, load } = createTrackedDom();
        const head = el('head', {},
            el('meta', { name: 'description', content: 'Primary meta description.' }),
            el('script', { type: 'application/ld+json' }, '{ malformed json'),
            el('script', { type: 'application/ld+json; charset=utf-8' }, JSON.stringify({
                '@context': 'https://schema.org',
                '@graph': [
                    { '@type': 'WebSite', name: 'Nova Engineering Blog' },
                    {
                        '@type': 'TechArticle',
                        description: 'Secondary JSON-LD description.',
                        author: [{ '@type': 'Person', name: 'Grace Hopper' }, { '@type': 'Person', name: 'Alan Turing' }],
                        datePublished: '2026-12-28T09:00:00Z'
                    }
                ]
            }))
        );
        const body = el('body', {}, el('article', {}, el('p', {}, 'Structured data test content.')));

        const context = load({ head, body, lang: 'en' });
        const extracted = structuredClone(context.getPageContent());

        assert.deepEqual(extracted.metadata, {
            lang: 'en',
            description: 'Primary meta description.',
            author: 'Grace Hopper, Alan Turing',
            siteName: 'Nova Engineering Blog',
            publishedAt: '2026-12-28T09:00:00Z'
        });
    });

    it('falls back to document.body when an empty placeholder article yields no visible text', () => {
        const { el, load } = createTrackedDom();
        const body = el('body', {},
            el('article', {}, el('script', {}, 'hydrate()')),
            el('div', { class: 'real-content' }, 'Recovered body text after empty article shell.')
        );

        const context = load({ body });
        const extracted = structuredClone(context.getPageContent());
        assert.equal(extracted.content, 'Recovered body text after empty article shell.');
    });

    it('handles detached text nodes with null parentElement without throwing', () => {
        const { el, load } = createTrackedDom();
        const body = el('body', {}, el('p', {}, 'Safe text'));
        body.firstChild.firstChild.parentElement = null;

        const context = load({ body });
        const extracted = structuredClone(context.getPageContent());
        assert.equal(extracted.content, 'Safe text');
    });
});
