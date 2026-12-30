import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rendererPath = resolve(__dirname, '../Shared (Extension)/Resources/markdown-renderer.js');
const rendererSource = readFileSync(rendererPath, 'utf8');

const context = vm.createContext({});
vm.runInContext(rendererSource, context, { filename: rendererPath });

const { renderMarkdown, isSafeURL, escapeHtml } = context;

describe('escapeHtml', () => {
    it('escapes &, <, >, ", and single quotes', () => {
        assert.equal(
            escapeHtml(`<script>alert("x" & 'y')</script>`),
            '&lt;script&gt;alert(&quot;x&quot; &amp; &#039;y&#039;)&lt;/script&gt;'
        );
    });
});

describe('isSafeURL', () => {
    it('allows https, http, mailto, relative paths, and anchors', () => {
        for (const url of [
            'https://example.com',
            'https://example.com/path?a=1&b=2#frag',
            'http://example.com',
            'HTTPS://EXAMPLE.COM',
            'mailto:user@example.com',
            'MAILTO:user@example.com',
            '/relative/path',
            '/',
            '#section-1',
            'bare/path.html',
            '  https://example.com  '
        ]) {
            assert.equal(isSafeURL(url), true, `expected safe: ${JSON.stringify(url)}`);
        }
    });

    it('returns false for non-string values', () => {
        for (const value of [1, 0, true, false, {}, { toString: () => 'https://example.com' }, []]) {
            assert.equal(isSafeURL(value), false, `expected unsafe: ${String(value)}`);
        }
    });

    it('blocks javascript, data, vbscript, file, and obfuscated schemes', () => {
        for (const url of [
            'javascript:alert(1)',
            'JAVASCRIPT:alert(1)',
            'JaVaScRiPt:alert(1)',
            '  javascript:alert(1)',
            'java\tscript:alert(1)',
            'java\nscript:alert(1)',
            'java\rscript:alert(1)',
            '\u0000javascript:alert(1)',
            '\u0001java\u0007script:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            '  DATA:text/plain,hello',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            '',
            '   ',
            null,
            undefined
        ]) {
            assert.equal(isSafeURL(url), false, `expected unsafe: ${JSON.stringify(url)}`);
        }
    });
});

describe('renderMarkdown', () => {
    it('returns empty string for falsy inputs', () => {
        assert.equal(renderMarkdown(''), '');
        assert.equal(renderMarkdown(null), '');
        assert.equal(renderMarkdown(undefined), '');
    });

    it('escapes XSS payloads in text, attributes, and markdown elements', () => {
        assert.equal(
            renderMarkdown('<script>alert(1)</script>'),
            '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>'
        );
        assert.equal(
            renderMarkdown('<img src=x onerror="alert(\'xss\')">'),
            '<p>&lt;img src=x onerror=&quot;alert(&#039;xss&#039;)&quot;&gt;</p>'
        );
        assert.equal(
            renderMarkdown('# <script>x & "y"</script>'),
            '<h1>&lt;script&gt;x &amp; &quot;y&quot;&lt;/script&gt;</h1>'
        );
        assert.equal(
            renderMarkdown('**<img onerror=alert(1)>**'),
            '<strong>&lt;img onerror=alert(1)&gt;</strong>'
        );
    });

    it('renders safe links and strips unsafe link schemes to plain text', () => {
        assert.equal(
            renderMarkdown('Visit [Nova](https://example.com/docs) today'),
            '<p>Visit <a href="https://example.com/docs" target="_blank" rel="noopener">Nova</a> today</p>'
        );
        assert.equal(
            renderMarkdown('[Mail](mailto:hi@example.com) and [Path](/about) and [Top](#top)'),
            '<a href="mailto:hi@example.com" target="_blank" rel="noopener">Mail</a> and <a href="/about" target="_blank" rel="noopener">Path</a> and <a href="#top" target="_blank" rel="noopener">Top</a>'
        );
        assert.equal(
            renderMarkdown('Click [here](javascript:alert(1)) now'),
            '<p>Click here) now</p>'
        );
        assert.equal(
            renderMarkdown('Click [here](java\tscript:alert(1)) now'),
            '<p>Click here) now</p>'
        );
        assert.equal(
            renderMarkdown('[data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==) and [vb](vbscript:msgbox)'),
            '<p>data and vb</p>'
        );
        assert.equal(
            renderMarkdown('[<script>](javascript:void0)'),
            '<p>&lt;script&gt;</p>'
        );
    });

    it('renders headings h1 through h3', () => {
        assert.equal(renderMarkdown('# Title'), '<h1>Title</h1>');
        assert.equal(renderMarkdown('## Subtitle'), '<h2>Subtitle</h2>');
        assert.equal(renderMarkdown('### Section'), '<h3>Section</h3>');
    });

    it('renders bold and italic formatting', () => {
        assert.equal(renderMarkdown('***both***'), '<strong><em>both</em></strong>');
        assert.equal(renderMarkdown('**bold** and *italic*'), '<strong>bold</strong> and <em>italic</em>');
        assert.equal(renderMarkdown('__bold2__ and _italic2_'), '<strong>bold2</strong> and <em>italic2</em>');
    });

    it('renders inline code and fenced code blocks', () => {
        assert.equal(
            renderMarkdown('Use `const x = 1` here'),
            '<p>Use <code>const x = 1</code> here</p>'
        );
        assert.equal(
            renderMarkdown('```\nconst a = 1 < 2;\n```'),
            '<pre><code><br>const a = 1 &lt; 2;<br></code></pre>'
        );
    });

    it('keeps code content literal while escaping HTML in inline code and fenced blocks', () => {
        assert.equal(
            renderMarkdown('Inline `**bold** *em* [x](https://example.com) <b>` done'),
            '<p>Inline <code>**bold** *em* [x](https://example.com) &lt;b&gt;</code> done</p>'
        );
        assert.equal(
            renderMarkdown('```\n**bold** *em* [x](https://example.com) <b>\n```'),
            '<pre><code><br>**bold** *em* [x](https://example.com) &lt;b&gt;<br></code></pre>'
        );
    });

    it('does not let an unmatched backtick swallow a following fenced block', () => {
        assert.equal(
            renderMarkdown('`unmatched\n```\nconst x = "<b>";\n```'),
            '<p>`unmatched<br><pre><code><br>const x = &quot;&lt;b&gt;&quot;;<br></code></pre>'
        );
    });

    it('preserves literal placeholder prefixes without corrupting stashed code and links', () => {
        assert.equal(
            renderMarkdown('Before \u0000MDPH and \u0000MDPH0\n```\n**code**\n```\n[link](https://example.com)'),
            '<p>Before \u0000MDPH and \u0000MDPH0<br><pre><code><br>**code**<br></code></pre><br><a href="https://example.com" target="_blank" rel="noopener">link</a></p>'
        );
    });

    it('renders multiple fenced blocks independently', () => {
        const html = renderMarkdown('```\na < 1\n```\nbetween\n```\nb **2**\n```');
        assert.equal(
            html,
            '<pre><code><br>a &lt; 1<br></code></pre><br>between<br><pre><code><br>b **2**<br></code></pre>'
        );
        assert.equal((html.match(/<pre>/g) || []).length, 2);
        assert.equal((html.match(/<\/pre>/g) || []).length, 2);
    });

    it('escapes quotes in safe link URLs and keeps unsafe links as plain text', () => {
        assert.equal(
            renderMarkdown('[quote](https://example.com/?q="x")'),
            '<a href="https://example.com/?q=&quot;x&quot;" target="_blank" rel="noopener">quote</a>'
        );
        assert.equal(
            renderMarkdown('[click](javascript:alert(1))'),
            '<p>click)</p>'
        );
        assert.equal(
            renderMarkdown('[local](file:///etc/passwd)'),
            '<p>local</p>'
        );
    });

    it('renders bullet and numbered lists', () => {
        assert.equal(
            renderMarkdown('* one\n* two'),
            '<ul><li>one</li><li>two</li></ul>'
        );
        assert.equal(
            renderMarkdown('- alpha\n- beta'),
            '<ul><li>alpha</li><li>beta</li></ul>'
        );
        assert.equal(
            renderMarkdown('1. first\n2. second'),
            '<ul><li>first</li><li>second</li></ul>'
        );
    });

    it('renders paragraphs and line breaks', () => {
        assert.equal(
            renderMarkdown('First paragraph\n\nSecond paragraph'),
            '<p>First paragraph</p><p>Second paragraph</p>'
        );
        assert.equal(
            renderMarkdown('Line one\nLine two'),
            '<p>Line one<br>Line two</p>'
        );
    });

    it('preserves underscores in URLs, inline code, and identifiers without injecting emphasis', () => {
        assert.equal(
            renderMarkdown('[Wiki](https://en.wikipedia.org/wiki/Barack_Obama_presidency)'),
            '<a href="https://en.wikipedia.org/wiki/Barack_Obama_presidency" target="_blank" rel="noopener">Wiki</a>'
        );
        assert.equal(
            renderMarkdown('Call `my_func_name()` and inspect snake_case_value'),
            '<p>Call <code>my_func_name()</code> and inspect snake_case_value</p>'
        );
        assert.equal(
            renderMarkdown('[`useEffect`](https://react.dev) and [**Important**](https://example.com)'),
            '<a href="https://react.dev" target="_blank" rel="noopener"><code>useEffect</code></a> and <a href="https://example.com" target="_blank" rel="noopener"><strong>Important</strong></a>'
        );
    });

    it('keeps separate lists distinct and preserves inline emphasis inside asterisk bullets', () => {
        const multiList = renderMarkdown('## Pros\n- Fast\n\n## Cons\n- Expensive');
        assert.equal((multiList.match(/<ul>/g) || []).length, 2);
        assert.equal((multiList.match(/<\/ul>/g) || []).length, 2);
        assert.ok(multiList.includes('</ul><h2>Cons</h2>'));

        assert.equal(
            renderMarkdown('* Use *italic* here'),
            '<ul><li>Use <em>italic</em> here</li></ul>'
        );
    });

    it('renders repeated plain-text and mixed block inputs identically without regex state drift', () => {
        const plain = 'Plain streaming answer with no special syntax yet.';
        assert.equal(escapeHtml(plain), plain);
        assert.equal(renderMarkdown(plain), `<p>${plain}</p>`);
        assert.equal(renderMarkdown(plain), `<p>${plain}</p>`);

        const mixed = 'Intro\n\n---\n\n> Quoted\n\n1. First\n2. Second\n\nDone ~~old~~ **new**';
        const expected = '<p>Intro</p><hr><blockquote>Quoted</blockquote><ul><li>First</li><li>Second</li></ul><p>Done <del>old</del> <strong>new</strong></p>';
        assert.equal(renderMarkdown(mixed), expected);
        assert.equal(renderMarkdown(mixed), expected);
    });
});
