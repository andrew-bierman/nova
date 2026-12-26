/**
 * Simple Markdown to HTML renderer for Safari extension
 * Supports basic markdown formatting
 */

function renderMarkdown(text) {
    if (!text) return '';
    
    // Escape HTML first to prevent XSS
    let html = escapeHtml(text);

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

    // Fenced code blocks
    html = html.replace(/```([\s\S]*?)```/g, (_match, code) => {
        return stash('<pre><code>' + code.replace(/\n/g, '<br>') + '</code></pre>');
    });

    // Inline code (exclude placeholder delimiter so unmatched backticks cannot swallow fenced blocks)
    html = html.replace(/`([^`\u0000]+)`/g, (_match, code) => {
        return stash('<code>' + code + '</code>');
    });

    // Links — only allow safe URL schemes (http, https, mailto).
    // Stash only the opening tag so URLs stay protected while link text still receives inline formatting.
    html = html.replace(/\[([^\]]+)\]\(([^\)]+)\)/g, (_match, linkText, url) => {
        if (isSafeURL(url)) {
            return stash('<a href="' + url + '" target="_blank" rel="noopener">') + linkText + '</a>';
        }
        return linkText; // render as plain text if scheme is disallowed
    });
    
    // Headers
    html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');

    // Lists (before italic/bold so leading "* " bullets are not consumed by *italic*)
    html = html.replace(/^\* (.+)$/gm, '<li>$1</li>');
    html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

    // Wrap consecutive li elements in ul without swallowing content between separate lists
    html = html.replace(/(?:<li>[^\n]*<\/li>)(?:\r?\n<li>[^\n]*<\/li>)*/g, function(match) {
        return '<ul>' + match.replace(/\r?\n/g, '') + '</ul>';
    });
    
    // Bold and Italic
    html = html.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/__(.*?)__/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
    
    // Line breaks
    html = html.replace(/\n\n/g, '</p><p>');
    html = html.replace(/\n/g, '<br>');

    // Restore protected code and link tokens before paragraph wrapping (loop defensively for nested tokens)
    const placeholderRegex = new RegExp(`${placeholderToken}(\\d+)\\u0000`, 'g');
    for (let pass = 0; pass <= placeholders.length && html.includes(placeholderToken); pass += 1) {
        html = html.replace(placeholderRegex, (match, index) => {
            const idx = Number(index);
            return idx < placeholders.length ? placeholders[idx] : match;
        });
    }
    
    // Wrap in paragraphs
    if (!html.startsWith('<')) {
        html = '<p>' + html + '</p>';
    }
    
    // Clean up empty paragraphs
    html = html.replace(/<p><\/p>/g, '');
    html = html.replace(/<p>(<h[1-3]>)/g, '$1');
    html = html.replace(/(<\/h[1-3]>)<\/p>/g, '$1');
    html = html.replace(/<p>(<ul>)/g, '$1');
    html = html.replace(/(<\/ul>)<\/p>/g, '$1');
    html = html.replace(/<p>(<pre>)/g, '$1');
    html = html.replace(/(<\/pre>)<\/p>/g, '$1');
    
    return html;
}

function isSafeURL(url) {
    if (typeof url !== "string") return false;
    // Strip ASCII control characters and whitespace that browsers ignore when parsing URL schemes
    var normalized = url.replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
    if (!normalized) return false;
    // Allow only http:, https:, and mailto: schemes.
    // Also allow relative URLs (starting with / or #) and bare paths.
    if (/^https?:\/\//.test(normalized)) return true;
    if (/^mailto:/.test(normalized)) return true;
    // Block any other scheme (javascript:, data:, vbscript:, etc.)
    if (/^[a-z][a-z0-9+\-.]*:/.test(normalized)) return false;
    // Relative URL / anchor — safe
    return true;
}

function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, m => map[m]);
}