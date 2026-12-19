/**
 * Simple Markdown to HTML renderer for Safari extension
 * Supports basic markdown formatting
 */

function renderMarkdown(text) {
    if (!text) return '';
    
    // Escape HTML first to prevent XSS
    let html = escapeHtml(text);
    
    // Headers
    html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');
    
    // Bold and Italic
    html = html.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/__(.*?)__/g, '<strong>$1</strong>');
    html = html.replace(/_(.*?)_/g, '<em>$1</em>');
    
    // Code blocks
    html = html.replace(/```(.*?)```/gs, '<pre><code>$1</code></pre>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    
    // Lists
    html = html.replace(/^\* (.+)$/gm, '<li>$1</li>');
    html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
    
    // Wrap consecutive li elements in ul
    html = html.replace(/(<li>.*<\/li>\s*)+/gs, function(match) {
        return '<ul>' + match + '</ul>';
    });
    
    // Links — only allow safe URL schemes (http, https, mailto)
    html = html.replace(/\[([^\]]+)\]\(([^\)]+)\)/g, function(match, text, url) {
        if (isSafeURL(url)) {
            return '<a href="' + url + '" target="_blank" rel="noopener">' + text + '</a>';
        }
        return text; // render as plain text if scheme is disallowed
    });
    
    // Line breaks
    html = html.replace(/\n\n/g, '</p><p>');
    html = html.replace(/\n/g, '<br>');
    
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