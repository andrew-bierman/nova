/**
 * Safe Markdown to HTML renderer for Safari extension.
 * Supports headings, emphasis, strikethrough, inline & language-tagged fenced
 * code blocks, safe links, blockquotes, horizontal rules, nested lists, and GFM tables.
 */

const ESCAPE_HTML_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
};
const HAS_ESCAPE_HTML_RE = /[&<>"']/;
const ESCAPE_HTML_RE = /[&<>"']/g;
const CRLF_RE = /\r\n?/g;
const NEWLINE_RE = /\n/g;
const DOUBLE_NEWLINE_RE = /\n\n/g;
const FENCED_CODE_RE = /```([\s\S]*?)```/g;
const INLINE_CODE_RE = /`([^`\u0000]+)`/g;
const LINK_RE = /\[([^\]]+)\]\(([^\)]+)\)/g;
const SAFE_LANG_RE = /^[a-z0-9_+#.-]{1,32}$/i;
const HR_LINE_RE = /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/gm;
const TABLE_SEP_RE = /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$|^\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;
const BLOCKQUOTE_LINE_RE = /^&gt;(?:[ \t]?(.*))?$/;
const LIST_MARKER_HINT_RE = /(?:^|\n)[ \t]*(?:\*|-|\d+\.) /;
const LIST_ITEM_RE = /^([ \t]*)(?:\*|-|\d+\.) (.+)$/;
const H3_RE = /^### (.*?)$/gm;
const H2_RE = /^## (.*?)$/gm;
const H1_RE = /^# (.*?)$/gm;
const BOLD_ITALIC_RE = /\*\*\*(.*?)\*\*\*/g;
const BOLD_STAR_RE = /\*\*(.*?)\*\*/g;
const ITALIC_STAR_RE = /\*(.*?)\*/g;
const BOLD_UNDER_RE = /__(.*?)__/g;
const ITALIC_UNDER_RE = /(^|[^\w])_([^_\n]+)_(?!\w)/g;
const STRIKE_RE = /~~([^\n~]+?)~~/g;
const DEFAULT_PLACEHOLDER_TOKEN = '\u0000MDPH';
const DEFAULT_PLACEHOLDER_RE = /\u0000MDPH(\d+)\u0000/g;
const EMPTY_P_RE = /<p><\/p>/g;
const OPEN_BLOCK_WRAP_RE = /<p>(<h[1-3]>|<ul>|<pre>|<blockquote>|<hr>|<div class="md-table-wrap">)/g;
const CLOSE_BLOCK_WRAP_RE = /(<\/h[1-3]>|<\/ul>|<\/pre>|<\/blockquote>|<hr>|<\/table><\/div>)<\/p>/g;
const UNSAFE_URL_CTRL_RE = /[\u0000-\u0020\u007f]+/g;
const ALLOWED_HTTP_RE = /^https?:\/\//;
const ALLOWED_MAILTO_RE = /^mailto:/;
const SCHEME_RE = /^[a-z][a-z0-9+\-.]*:/;

function escapeHtmlChar(ch) {
    return ESCAPE_HTML_MAP[ch];
}

function splitTableRow(line) {
    let trimmed = line.trim();
    if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
    if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
    return trimmed.split('|').map(cell => cell.trim());
}

function parseTableAlignments(separatorLine) {
    return splitTableRow(separatorLine).map(cell => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        if (left && right) return 'center';
        if (right) return 'right';
        if (left) return 'left';
        return '';
    });
}

function renderTables(input) {
    if (!input.includes('|')) return input;
    const lines = input.split('\n');
    const out = [];

    for (let i = 0; i < lines.length; i += 1) {
        const headerLine = lines[i];
        const sepLine = lines[i + 1];
        if (
            sepLine !== undefined &&
            headerLine.includes('|') &&
            !BLOCKQUOTE_LINE_RE.test(headerLine) &&
            TABLE_SEP_RE.test(sepLine.trim())
        ) {
            const headers = splitTableRow(headerLine);
            const alignments = parseTableAlignments(sepLine);
            if (headers.length > 0 && headers.length === alignments.length) {
                const bodyRows = [];
                let cursor = i + 2;
                while (cursor < lines.length) {
                    const rowLine = lines[cursor];
                    if (!rowLine.trim() || !rowLine.includes('|') || BLOCKQUOTE_LINE_RE.test(rowLine)) {
                        break;
                    }
                    bodyRows.push(splitTableRow(rowLine));
                    cursor += 1;
                }

                const cellAttr = colIdx => {
                    const align = alignments[colIdx];
                    return align ? ` class="md-align-${align}"` : '';
                };

                const thead = '<thead><tr>' +
                    headers.map((cell, idx) => `<th${cellAttr(idx)}>${cell}</th>`).join('') +
                    '</tr></thead>';

                let tbody = '';
                if (bodyRows.length > 0) {
                    tbody = '<tbody>' + bodyRows.map(row => {
                        const cells = headers.map((_, idx) => `<td${cellAttr(idx)}>${row[idx] ?? ''}</td>`);
                        return `<tr>${cells.join('')}</tr>`;
                    }).join('') + '</tbody>';
                }

                out.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
                i = cursor - 1;
                continue;
            }
        }
        out.push(headerLine);
    }

    return out.join('\n');
}

function renderBlockquotes(input) {
    if (!input.includes('&gt;')) return input;
    const lines = input.split('\n');
    const out = [];

    for (let i = 0; i < lines.length; i += 1) {
        if (!BLOCKQUOTE_LINE_RE.test(lines[i])) {
            out.push(lines[i]);
            continue;
        }
        const quoteLines = [];
        while (i < lines.length) {
            const match = lines[i].match(BLOCKQUOTE_LINE_RE);
            if (!match) break;
            quoteLines.push(match[1] ?? '');
            i += 1;
        }
        i -= 1;
        // Lists too, or their "* " bullets would pair up as italics once the lines are joined
        const inner = renderLists(renderBlockquotes(quoteLines.join('\n'))).replace(/\n/g, '<br>');
        out.push(`<blockquote>${inner}</blockquote>`);
    }

    return out.join('\n');
}

function computeIndentLevel(whitespace) {
    let spaces = 0;
    for (let i = 0; i < whitespace.length; i += 1) {
        spaces += whitespace[i] === '\t' ? 2 : 1;
    }
    return Math.floor(spaces / 2);
}

function renderNestedListBlock(items) {
    // The indent of each open list. A deeper item opens one list, however far it is indented.
    const open = [items[0].level];
    let out = `<ul><li>${items[0].text}`;

    for (const { level, text } of items.slice(1)) {
        if (level > open.at(-1)) {
            open.push(level);
            out += '<ul>';
        } else {
            out += '</li>';
            while (open.length > 1 && level < open.at(-1)) {
                open.pop();
                out += '</ul></li>';
            }
        }
        out += `<li>${text}`;
    }

    return out + '</li>' + '</ul></li>'.repeat(open.length - 1) + '</ul>';
}

function renderLists(input) {
    if (!LIST_MARKER_HINT_RE.test(input)) return input;
    const lines = input.split('\n');
    const out = [];

    for (let i = 0; i < lines.length; i += 1) {
        const firstMatch = lines[i].match(LIST_ITEM_RE);
        if (!firstMatch) {
            out.push(lines[i]);
            continue;
        }

        const items = [];
        while (i < lines.length) {
            const match = lines[i].match(LIST_ITEM_RE);
            if (!match) break;
            items.push({
                level: computeIndentLevel(match[1]),
                text: match[2]
            });
            i += 1;
        }
        i -= 1;
        out.push(renderNestedListBlock(items));
    }

    return out.join('\n');
}

function renderMarkdown(text) {
    if (!text) return '';

    // Normalize line endings and escape HTML first to prevent XSS
    const raw = String(text);
    let html = escapeHtml(raw.includes('\r') ? raw.replace(CRLF_RE, '\n') : raw);

    // Protect code blocks, inline code, and safe links from emphasis/list mangling
    let placeholderToken = DEFAULT_PLACEHOLDER_TOKEN;
    const hasBacktick = html.includes('`');
    const hasLinkSyntax = html.includes('](');
    const placeholders = [];

    if (hasBacktick || hasLinkSyntax) {
        while (html.includes(placeholderToken)) {
            placeholderToken += 'X';
        }
        const stash = (value) => {
            const index = placeholders.length;
            placeholders.push(value);
            return `${placeholderToken}${index}\u0000`;
        };

        // Fenced code blocks (supports optional sanitized language tag)
        if (hasBacktick && html.includes('```')) {
            html = html.replace(FENCED_CODE_RE, (_match, rawBlock) => {
                const newlineIdx = rawBlock.indexOf('\n');
                if (newlineIdx > 0) {
                    const langCandidate = rawBlock.slice(0, newlineIdx).trim();
                    if (SAFE_LANG_RE.test(langCandidate)) {
                        const lang = langCandidate.toLowerCase();
                        const codeBody = rawBlock.slice(newlineIdx + 1).replace(/\n$/, '');
                        return stash(`<pre><code class="language-${lang}" data-lang="${lang}">${codeBody.replace(NEWLINE_RE, '<br>')}</code></pre>`);
                    }
                }
                return stash('<pre><code>' + rawBlock.replace(NEWLINE_RE, '<br>') + '</code></pre>');
            });
        }

        // Inline code (exclude placeholder delimiter so unmatched backticks cannot swallow fenced blocks)
        if (hasBacktick && html.includes('`')) {
            html = html.replace(INLINE_CODE_RE, (_match, code) => {
                return stash('<code>' + code + '</code>');
            });
        }

        // Links — only allow safe URL schemes (http, https, mailto).
        // Stash only the opening tag so URLs stay protected while link text still receives inline formatting.
        if (hasLinkSyntax && html.includes('](')) {
            html = html.replace(LINK_RE, (_match, linkText, url) => {
                if (isSafeURL(url)) {
                    return stash('<a href="' + url + '" target="_blank" rel="noopener">') + linkText + '</a>';
                }
                return linkText; // render as plain text if scheme is disallowed
            });
        }
    }

    // Horizontal rules (before bold/italic and lists)
    if (html.includes('---') || html.includes('***') || html.includes('___')) {
        html = html.replace(HR_LINE_RE, '<hr>');
    }

    // GFM tables
    html = renderTables(html);

    // Blockquotes
    html = renderBlockquotes(html);

    // Headers
    if (html.includes('#')) {
        html = html.replace(H3_RE, '<h3>$1</h3>');
        html = html.replace(H2_RE, '<h2>$1</h2>');
        html = html.replace(H1_RE, '<h1>$1</h1>');
    }

    // Lists (supports flat and nested lists; runs before italic/bold so leading "* " bullets are preserved)
    html = renderLists(html);

    // Bold, Italic, and Strikethrough
    if (html.includes('*')) {
        html = html.replace(BOLD_ITALIC_RE, '<strong><em>$1</em></strong>');
        html = html.replace(BOLD_STAR_RE, '<strong>$1</strong>');
        html = html.replace(ITALIC_STAR_RE, '<em>$1</em>');
    }
    if (html.includes('_')) {
        html = html.replace(BOLD_UNDER_RE, '<strong>$1</strong>');
        html = html.replace(ITALIC_UNDER_RE, '$1<em>$2</em>');
    }
    if (html.includes('~~')) {
        html = html.replace(STRIKE_RE, '<del>$1</del>');
    }

    // Line breaks
    if (html.includes('\n')) {
        html = html.replace(DOUBLE_NEWLINE_RE, '</p><p>');
        html = html.replace(NEWLINE_RE, '<br>');
    }

    // Restore protected code and link tokens before paragraph wrapping (loop defensively for nested tokens)
    if (placeholders.length > 0) {
        const placeholderRegex = placeholderToken === DEFAULT_PLACEHOLDER_TOKEN
            ? DEFAULT_PLACEHOLDER_RE
            : new RegExp(`${placeholderToken}(\\d+)\\u0000`, 'g');
        for (let pass = 0; pass <= placeholders.length && html.includes(placeholderToken); pass += 1) {
            html = html.replace(placeholderRegex, (match, index) => {
                const idx = Number(index);
                return idx < placeholders.length ? placeholders[idx] : match;
            });
        }
    }

    // Wrap in paragraphs
    if (!html.startsWith('<')) {
        html = '<p>' + html + '</p>';
    }

    // Clean up empty paragraphs and paragraphs wrapping block elements
    if (html.includes('<p>') || html.includes('</p>')) {
        html = html.replace(EMPTY_P_RE, '');
        html = html.replace(OPEN_BLOCK_WRAP_RE, '$1');
        html = html.replace(CLOSE_BLOCK_WRAP_RE, '$1');
    }

    return html;
}

function isSafeURL(url) {
    if (typeof url !== 'string') return false;
    // Strip ASCII control characters and whitespace that browsers ignore when parsing URL schemes
    var normalized = url.replace(UNSAFE_URL_CTRL_RE, '').toLowerCase();
    if (!normalized) return false;
    // Allow only http:, https:, and mailto: schemes.
    // Also allow relative URLs (starting with / or #) and bare paths.
    if (ALLOWED_HTTP_RE.test(normalized)) return true;
    if (ALLOWED_MAILTO_RE.test(normalized)) return true;
    // Block any other scheme (javascript:, data:, vbscript:, etc.)
    if (SCHEME_RE.test(normalized)) return false;
    // Relative URL / anchor — safe
    return true;
}

function escapeHtml(text) {
    if (!HAS_ESCAPE_HTML_RE.test(text)) return text;
    return text.replace(ESCAPE_HTML_RE, escapeHtmlChar);
}
