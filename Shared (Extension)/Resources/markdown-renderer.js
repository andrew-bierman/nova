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
const ESCAPE_HTML_RE = /[&<>"']/g;
const FENCED_CODE_RE = /```([\s\S]*?)```/g;
const INLINE_CODE_RE = /`([^`\u0000]+)`/g;
const LINK_RE = /\[([^\]]+)\]\(([^\)]+)\)/g;
const SAFE_LANG_RE = /^[a-z0-9_+#.-]{1,32}$/i;
const HR_LINE_RE = /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/gm;
const TABLE_SEP_RE = /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$|^\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;
const BLOCKQUOTE_LINE_RE = /^&gt;(?:[ \t]?(.*))?$/;
const LIST_ITEM_RE = /^([ \t]*)(?:\*|-|\d+\.) (.+)$/;
const UNSAFE_URL_CTRL_RE = /[\u0000-\u0020\u007f]+/g;
const ALLOWED_HTTP_RE = /^https?:\/\//;
const ALLOWED_MAILTO_RE = /^mailto:/;
const SCHEME_RE = /^[a-z][a-z0-9+\-.]*:/;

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
        const inner = renderBlockquotes(quoteLines.join('\n')).replace(/\n/g, '<br>');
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
    const baseLevel = items[0].level;
    let out = '<ul>';
    let depth = 0;

    for (let i = 0; i < items.length; i += 1) {
        const relative = Math.max(0, items[i].level - baseLevel);
        if (i === 0) {
            out += `<li>${items[i].text}`;
            continue;
        }

        if (relative > depth) {
            while (depth < relative) {
                out += '<ul>';
                depth += 1;
            }
            out += `<li>${items[i].text}`;
        } else {
            out += '</li>';
            while (depth > relative) {
                out += '</ul></li>';
                depth -= 1;
            }
            out += `<li>${items[i].text}`;
        }
    }

    out += '</li>';
    while (depth > 0) {
        out += '</ul></li>';
        depth -= 1;
    }
    out += '</ul>';
    return out;
}

function renderLists(input) {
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
    let html = escapeHtml(String(text).replace(/\r\n?/g, '\n'));

    // Protect code blocks, inline code, and safe links from emphasis/list mangling
    let placeholderToken = '\u0000MDPH';
    while (html.includes(placeholderToken)) {
        placeholderToken += 'X';
    }
    const placeholders = [];
    const stash = (value) => {
        const index = placeholders.length;
        placeholders.push(value);
        return `${placeholderToken}${index}\u0000`;
    };

    // Fenced code blocks (supports optional sanitized language tag)
    html = html.replace(FENCED_CODE_RE, (_match, rawBlock) => {
        const newlineIdx = rawBlock.indexOf('\n');
        if (newlineIdx > 0) {
            const langCandidate = rawBlock.slice(0, newlineIdx).trim();
            if (SAFE_LANG_RE.test(langCandidate)) {
                const lang = langCandidate.toLowerCase();
                const codeBody = rawBlock.slice(newlineIdx + 1).replace(/\n$/, '');
                return stash(`<pre><code class="language-${lang}" data-lang="${lang}">${codeBody.replace(/\n/g, '<br>')}</code></pre>`);
            }
        }
        return stash('<pre><code>' + rawBlock.replace(/\n/g, '<br>') + '</code></pre>');
    });

    // Inline code (exclude placeholder delimiter so unmatched backticks cannot swallow fenced blocks)
    html = html.replace(INLINE_CODE_RE, (_match, code) => {
        return stash('<code>' + code + '</code>');
    });

    // Links — only allow safe URL schemes (http, https, mailto).
    // Stash only the opening tag so URLs stay protected while link text still receives inline formatting.
    html = html.replace(LINK_RE, (_match, linkText, url) => {
        if (isSafeURL(url)) {
            return stash('<a href="' + url + '" target="_blank" rel="noopener">') + linkText + '</a>';
        }
        return linkText; // render as plain text if scheme is disallowed
    });

    // Horizontal rules (before bold/italic and lists)
    html = html.replace(HR_LINE_RE, '<hr>');

    // GFM tables
    html = renderTables(html);

    // Blockquotes
    html = renderBlockquotes(html);

    // Headers
    html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');

    // Lists (supports flat and nested lists; runs before italic/bold so leading "* " bullets are preserved)
    html = renderLists(html);

    // Bold, Italic, and Strikethrough
    html = html.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/__(.*?)__/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
    html = html.replace(/~~([^\n~]+?)~~/g, '<del>$1</del>');

    // Line breaks
    html = html.replace(/\n\n/g, '</p><p>');
    html = html.replace(/\n/g, '<br>');

    // Restore protected code and link tokens before paragraph wrapping (loop defensively for nested tokens)
    if (placeholders.length > 0) {
        const placeholderRegex = new RegExp(`${placeholderToken}(\\d+)\\u0000`, 'g');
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
    html = html.replace(/<p><\/p>/g, '');
    html = html.replace(/<p>(<h[1-3]>)/g, '$1');
    html = html.replace(/(<\/h[1-3]>)<\/p>/g, '$1');
    html = html.replace(/<p>(<ul>)/g, '$1');
    html = html.replace(/(<\/ul>)<\/p>/g, '$1');
    html = html.replace(/<p>(<pre>)/g, '$1');
    html = html.replace(/(<\/pre>)<\/p>/g, '$1');
    html = html.replace(/<p>(<blockquote>)/g, '$1');
    html = html.replace(/(<\/blockquote>)<\/p>/g, '$1');
    html = html.replace(/<p>(<hr>)/g, '$1');
    html = html.replace(/(<hr>)<\/p>/g, '$1');
    html = html.replace(/<p>(<div class="md-table-wrap">)/g, '$1');
    html = html.replace(/(<\/table><\/div>)<\/p>/g, '$1');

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
    return text.replace(ESCAPE_HTML_RE, m => ESCAPE_HTML_MAP[m]);
}
