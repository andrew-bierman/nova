import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dialogsPath = resolve(__dirname, '../Shared (Extension)/Resources/dialogs.js');
const rendererPath = resolve(__dirname, '../Shared (Extension)/Resources/markdown-renderer.js');
const themeCssPath = resolve(__dirname, '../Shared (Extension)/Resources/theme.css');

const dialogsSource = readFileSync(dialogsPath, 'utf8');
const rendererSource = readFileSync(rendererPath, 'utf8');
const themeCssSource = readFileSync(themeCssPath, 'utf8');

const rendererContext = vm.createContext({});
vm.runInContext(rendererSource, rendererContext, { filename: rendererPath });
const { renderMarkdown } = rendererContext;

class FakeEventTarget {
    constructor() {
        this._listeners = new Map();
    }

    addEventListener(type, listener, options = {}) {
        const list = this._listeners.get(type) ?? [];
        list.push({ listener, once: Boolean(options?.once) });
        this._listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this._listeners.get(type);
        if (!list) return;
        const index = list.findIndex(entry => entry.listener === listener);
        if (index !== -1) list.splice(index, 1);
    }

    dispatchEvent(event) {
        if (typeof event === 'string') event = { type: event };
        if (!event.target) event.target = this;
        event.currentTarget = this;
        if (event.defaultPrevented === undefined) event.defaultPrevented = false;
        if (!event.preventDefault) {
            event.preventDefault = () => { event.defaultPrevented = true; };
        }
        const list = this._listeners.get(event.type);
        if (!list) return event;
        for (const entry of [...list]) {
            const index = list.indexOf(entry);
            if (index === -1) continue;
            if (entry.once) list.splice(index, 1);
            entry.listener.call(this, event);
        }
        return event;
    }
}

function createFocusDialogHarness() {
    const document = new FakeEventTarget();

    class FakeElement extends FakeEventTarget {
        constructor(tagName, ownerDocument) {
            super();
            this.ownerDocument = ownerDocument;
            this.tagName = tagName.toUpperCase();
            this.id = '';
            this.className = '';
            this.children = [];
            this.parentNode = null;
            this.attributes = new Map();
            this.style = {};
            this.hidden = false;
            this.disabled = false;
            this.autofocus = false;
            this.type = '';
            this.href = '';
            this.open = false;
        }

        get parentElement() {
            return this.parentNode;
        }

        get isConnected() {
            let node = this;
            while (node.parentNode) node = node.parentNode;
            return node === this.ownerDocument.body;
        }

        append(...nodes) {
            for (const node of nodes) {
                node.parentNode = this;
                this.children.push(node);
            }
        }

        remove() {
            if (this.parentNode) {
                const idx = this.parentNode.children.indexOf(this);
                if (idx !== -1) this.parentNode.children.splice(idx, 1);
                this.parentNode = null;
            }
            if (this.ownerDocument.activeElement === this || this.contains(this.ownerDocument.activeElement)) {
                this.ownerDocument.activeElement = this.ownerDocument.body;
            }
        }

        contains(node) {
            for (let cur = node; cur; cur = cur.parentNode) {
                if (cur === this) return true;
            }
            return false;
        }

        setAttribute(name, value) {
            const str = String(value);
            this.attributes.set(name, str);
            if (name === 'id') this.id = str;
            if (name === 'open') this.open = true;
            if (name === 'disabled') this.disabled = true;
            if (name === 'hidden') this.hidden = true;
            if (name === 'href') this.href = str;
            if (name === 'type') this.type = str;
        }

        removeAttribute(name) {
            this.attributes.delete(name);
            if (name === 'open') this.open = false;
            if (name === 'disabled') this.disabled = false;
            if (name === 'hidden') this.hidden = false;
        }

        getAttribute(name) {
            return this.attributes.has(name) ? this.attributes.get(name) : null;
        }

        matches(selector) {
            return selector.split(',').map(s => s.trim()).filter(Boolean).some(part => {
                const attr = part.match(/^([a-z0-9-]*)\[([a-z-]+)(?:="([^"]*)")?\]$/i);
                if (attr) {
                    const [, tag, name, val] = attr;
                    if (tag && this.tagName !== tag.toUpperCase()) return false;
                    if (name === 'open' && val === undefined) return Boolean(this.open || this.attributes.has('open'));
                    if (val === undefined) return this.attributes.has(name);
                    return this.attributes.get(name) === val;
                }
                if (part.startsWith('#')) return this.id === part.slice(1);
                return this.tagName === part.toUpperCase();
            });
        }

        querySelectorAll(selector) {
            const out = [];
            const walk = node => {
                for (const child of node.children) {
                    if (child.matches(selector)) out.push(child);
                    walk(child);
                }
            };
            walk(this);
            return out;
        }

        querySelector(selector) {
            return this.querySelectorAll(selector)[0] ?? null;
        }

        focus() {
            this.ownerDocument.activeElement = this;
        }
    }

    class HTMLDialogElement extends FakeElement {
        showModal() {
            this.open = true;
            this.setAttribute('open', '');
            this.ownerDocument.activeElement = this;
        }

        close() {
            if (!this.open) return;
            this.open = false;
            this.removeAttribute('open');
            this.ownerDocument.activeElement = this.ownerDocument.body;
            this.dispatchEvent({ type: 'close', target: this });
        }
    }

    document.createElement = tag =>
        tag.toLowerCase() === 'dialog'
            ? new HTMLDialogElement('dialog', document)
            : new FakeElement(tag, document);
    document.body = new FakeElement('body', document);
    document.activeElement = document.body;
    document.getElementById = id => document.body.querySelector(`#${id}`);
    document.querySelectorAll = sel => document.body.querySelectorAll(sel);
    document.querySelector = sel => document.body.querySelector(sel);

    const context = vm.createContext({
        document,
        HTMLDialogElement,
        setTimeout: () => 1,
        clearTimeout: () => {},
        requestAnimationFrame: cb => cb(),
        console: { log() {}, error() {}, warn() {} }
    });
    vm.runInContext(dialogsSource, context, { filename: dialogsPath });

    return { context, document };
}

describe('dialogs.js focus trapping, aria-modal, and focus restoration', () => {
    it('sets aria-modal, focuses first control, wraps Tab/Shift+Tab, and restores focus to opener on close', () => {
        const { context, document } = createFocusDialogHarness();
        const opener = document.createElement('button');
        opener.id = 'trigger';
        document.body.append(opener);
        opener.focus();

        const dialog = document.createElement('dialog');
        const hiddenInput = document.createElement('input');
        hiddenInput.type = 'hidden';
        const disabledBtn = document.createElement('button');
        disabledBtn.disabled = true;
        const first = document.createElement('input');
        first.id = 'first';
        const middle = document.createElement('a');
        middle.setAttribute('href', 'https://example.com');
        const last = document.createElement('button');
        last.id = 'last';
        const displayNoneWrap = document.createElement('div');
        displayNoneWrap.style.display = 'none';
        const hiddenChild = document.createElement('button');
        displayNoneWrap.append(hiddenChild);

        dialog.append(hiddenInput, disabledBtn, first, middle, displayNoneWrap, last);
        document.body.append(dialog);

        context.openDialog(dialog);

        assert.equal(dialog.getAttribute('aria-modal'), 'true');
        assert.equal(document.activeElement, first);
        assert.deepEqual([...context.getFocusableElements(dialog)], [first, middle, last]);

        // Shift+Tab from first wraps to last
        const shiftTab = dialog.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
        assert.equal(shiftTab.defaultPrevented, true);
        assert.equal(document.activeElement, last);

        // Tab from last wraps to first
        const forwardTab = dialog.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
        assert.equal(forwardTab.defaultPrevented, true);
        assert.equal(document.activeElement, first);

        // Tab from middle does not override default browser order
        middle.focus();
        const middleTab = dialog.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
        assert.equal(middleTab.defaultPrevented, false);

        // Closing restores focus to connected opener and removes keydown trap
        dialog.close();
        assert.equal(document.activeElement, opener);
        assert.equal((dialog._listeners.get('keydown') ?? []).length, 0);
    });

    it('respects autofocus and nested modal dialogs without stealing focus from top dialog', () => {
        const { context, document } = createFocusDialogHarness();
        const outer = document.createElement('dialog');
        const outerBtn = document.createElement('button');
        outer.append(outerBtn);

        const inner = document.createElement('dialog');
        const cancelBtn = document.createElement('button');
        const autoInput = document.createElement('input');
        autoInput.autofocus = true;
        inner.append(cancelBtn, autoInput);

        document.body.append(outer, inner);

        context.openDialog(outer);
        assert.equal(document.activeElement, outerBtn);

        context.openDialog(inner);
        assert.equal(document.activeElement, autoInput);

        // Outer dialog ignores Tab while inner dialog is topmost
        const outerEvent = outer.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
        assert.equal(outerEvent.defaultPrevented, false);
        assert.equal(document.activeElement, autoInput);

        // Closing inner dialog restores focus to outerBtn
        inner.close();
        assert.equal(document.activeElement, outerBtn);
    });

    it('excludes controls inside closed details while keeping its summary focusable', () => {
        const { context, document } = createFocusDialogHarness();
        const dialog = document.createElement('dialog');
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        const innerLink = document.createElement('a');
        innerLink.setAttribute('href', 'https://example.com');
        details.append(summary, innerLink);
        dialog.append(details);
        document.body.append(dialog);

        assert.deepEqual([...context.getFocusableElements(dialog)], [summary]);

        details.open = true;
        assert.deepEqual([...context.getFocusableElements(dialog)], [summary, innerLink]);
    });
});

describe('markdown-renderer.js rich safe Markdown features', () => {
    it('renders GFM tables with column alignments and inline formatting while escaping XSS', () => {
        const md = [
            '| Feature | Status | Score |',
            '| :--- | :---: | ---: |',
            '| **Tables** | `ready` | 100 |',
            '| <script>x()</script> | [Docs](https://example.com) | ~~old~~ |'
        ].join('\n');

        const html = renderMarkdown(md);
        assert.match(html, /^<div class="md-table-wrap"><table class="md-table">/);
        assert.ok(html.includes('<th class="md-align-left">Feature</th>'));
        assert.ok(html.includes('<th class="md-align-center">Status</th>'));
        assert.ok(html.includes('<th class="md-align-right">Score</th>'));
        assert.ok(html.includes('<td class="md-align-left"><strong>Tables</strong></td>'));
        assert.ok(html.includes('<td class="md-align-center"><code>ready</code></td>'));
        assert.ok(html.includes('&lt;script&gt;x()&lt;/script&gt;'));
        assert.ok(html.includes('<a href="https://example.com" target="_blank" rel="noopener">Docs</a>'));
        assert.ok(html.includes('<del>old</del>'));
        assert.equal(html.includes('<script>'), false);
    });

    it('renders blockquotes including nested blockquotes and inline formatting safely', () => {
        const html = renderMarkdown('> First **line**\n> Second line\n> > Nested <img onerror=alert(1)>');
        assert.equal(
            html,
            '<blockquote>First <strong>line</strong><br>Second line<br><blockquote>Nested &lt;img onerror=alert(1)&gt;</blockquote></blockquote>'
        );
    });

    it('renders horizontal rules without breaking emphasis', () => {
        const html = renderMarkdown('Above\n\n---\n\n***bold italic***\n\n***\n\n___');
        assert.ok(html.includes('<hr>'));
        assert.ok(html.includes('<strong><em>bold italic</em></strong>'));
        assert.equal((html.match(/<hr>/g) || []).length, 3);
    });

    it('renders strikethrough while keeping inline code literal', () => {
        assert.equal(
            renderMarkdown('Keep ~~deprecated~~ and `~~literal~~`'),
            '<p>Keep <del>deprecated</del> and <code>~~literal~~</code></p>'
        );
    });

    it('renders nested lists with proper nesting and closes all tags', () => {
        const md = [
            '- Top A',
            '  - Child 1',
            '  - Child 2',
            '    - Grandchild',
            '- Top B'
        ].join('\n');

        assert.equal(
            renderMarkdown(md),
            '<ul><li>Top A<ul><li>Child 1</li><li>Child 2<ul><li>Grandchild</li></ul></li></ul></li><li>Top B</li></ul>'
        );
    });

    it('renders language-tagged fenced code blocks and blocks unsafe language attribute injection', () => {
        const safe = renderMarkdown('```typescript\nconst x: number = 1 < 2;\n```');
        assert.equal(
            safe,
            '<pre><code class="language-typescript" data-lang="typescript">const x: number = 1 &lt; 2;</code></pre>'
        );

        const unsafe = renderMarkdown('```js" onclick="alert(1)\nconst a = 1;\n```');
        assert.equal(unsafe.includes('onclick="alert(1)"'), false);
        assert.equal(unsafe.includes('data-lang='), false);
        assert.ok(unsafe.startsWith('<pre><code>'));
    });
});

describe('markdown-renderer.js list nesting', () => {
    it('opens one list per deeper indent, however wide the indent', () => {
        assert.equal(
            renderMarkdown('- a\n    - b\n- c'),
            '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>'
        );
    });

    it('renders a list inside a blockquote without turning bullets into italics', () => {
        assert.equal(
            renderMarkdown('> * one\n> * two'),
            '<blockquote><ul><li>one</li><li>two</li></ul></blockquote>'
        );
    });
});

describe('theme.css high-contrast, forced-colors, reduced-motion, and semantic tokens', () => {
    it('defines prefers-contrast: more, forced-colors: active, and reduced-motion rules', () => {
        assert.match(themeCssSource, /@media\s*\(\s*prefers-contrast:\s*more\s*\)/);
        assert.match(themeCssSource, /@media\s*\(\s*forced-colors:\s*active\s*\)/);
        assert.match(themeCssSource, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    });

    it('defines semantic focus, code, quote, and table CSS tokens and rules', () => {
        for (const token of [
            '--focus-ring',
            '--bg-code',
            '--bg-quote',
            '--bg-table-header',
            '.md-table-wrap',
            '.md-align-center'
        ]) {
            assert.ok(themeCssSource.includes(token), `expected theme.css to include ${token}`);
        }
    });
});
