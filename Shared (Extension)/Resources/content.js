const EXCLUDED_CONTENT_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'svg', 'canvas',
    'nav', 'header', 'footer', 'aside', 'dialog', 'menu',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '[role="complementary"]', '[role="dialog"]', '[role="alertdialog"]',
    '[role="search"]', '[role="menu"]', '[role="menubar"]',
    '.advertisement', '.ads', '.ad-container', '.cookie-banner', '.cookie-consent',
    '.popup', '.modal', '.sidebar', '.breadcrumb', '.breadcrumbs',
    '.sr-only', '.visually-hidden',
    '[aria-hidden="true"]', '[aria-modal="true"]', '[hidden]', '[inert]'
].join(', ');

const BLOCK_SEPARATOR_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR',
    'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL'
]);

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const MAX_CONTENT_LENGTH = 8000;
const MAX_HEADINGS = 30;
const MAX_HEADING_LENGTH = 160;
const MAX_META_VALUE_LENGTH = 400;

/** Reads computed styles, keeping each result for one extraction. */
function createStyleReader() {
    const styles = new Map();
    return el => {
        if (typeof window.getComputedStyle !== 'function') return {};
        if (!styles.has(el)) {
            const { display, visibility } = window.getComputedStyle(el);
            styles.set(el, { display, visibility });
        }
        return styles.get(el);
    };
}

/** Joins text with whitespace collapsed, and reports when enough has been collected. */
function createTextCollector(limit) {
    let text = '';
    return {
        add(value) {
            const collapsed = value.replace(/\s+/g, ' ');
            text += text === '' || text.endsWith(' ') ? collapsed.trimStart() : collapsed;
        },
        length: () => text.length,
        slice: (start, end) => text.slice(start, end),
        isFull: () => text.length > limit,
        result: () => text.trim().slice(0, limit)
    };
}

function isElementExcluded(el, styleOf) {
    return el.matches(EXCLUDED_CONTENT_SELECTOR) || el.hidden || styleOf(el).display === 'none';
}

function hasExcludedAncestor(el, styleOf) {
    for (let current = el; current?.nodeType === 1; current = current.parentElement) {
        if (isElementExcluded(current, styleOf)) return true;
    }
    return false;
}

/** Yields the elements that hold the page's content, one at a time so a full read stops early. */
function* contentRoots(styleOf) {
    let previous = null;
    let found = false;
    for (const article of document.querySelectorAll('article')) {
        // Articles come in document order, so a nested one follows the article around it
        if (previous?.contains(article)) continue;
        previous = article;
        if (hasExcludedAncestor(article, styleOf)) continue;
        found = true;
        yield article;
    }
    if (found) return;

    for (const selector of ['main', '[role="main"]', '.article-content', '.post-content', '.entry-content', '.content']) {
        const candidate = document.querySelector(selector);
        if (candidate && !hasExcludedAncestor(candidate, styleOf)) {
            yield candidate;
            return;
        }
    }
    if (document.body) yield document.body;
}

function collectVisibleText(node, collector, styleOf, headings, insideHeading = false) {
    if (node.nodeType === 3) {
        const { visibility } = styleOf(node.parentElement);
        if (visibility !== 'hidden' && visibility !== 'collapse') {
            collector.add(node.nodeValue);
        }
        return;
    }
    if (node.nodeType !== 1 || isElementExcluded(node, styleOf)) return;

    const isBlock = BLOCK_SEPARATOR_TAGS.has(node.tagName);
    const captureHeading = !insideHeading && headings && HEADING_TAGS.has(node.tagName) && headings.length < MAX_HEADINGS;
    if (isBlock) collector.add(' ');
    const headingStart = captureHeading ? collector.length() : 0;

    for (let child = node.firstChild; child && !collector.isFull(); child = child.nextSibling) {
        collectVisibleText(child, collector, styleOf, headings, insideHeading || captureHeading);
    }

    if (captureHeading) {
        const headingText = collector.slice(headingStart).trim().replace(/\s+/g, ' ').slice(0, MAX_HEADING_LENGTH);
        if (headingText) {
            headings.push({
                level: Number(node.tagName.slice(1)),
                text: headingText
            });
        }
    }
    if (isBlock) collector.add(' ');
}

function cleanMetaValue(value, maxLength = MAX_META_VALUE_LENGTH) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/** Extracts lightweight page metadata from document root and head without touching body nodes. */
function extractPageMetadata() {
    const metadata = {};
    const lang = cleanMetaValue(document.documentElement?.getAttribute?.('lang'), 32);
    if (lang) metadata.lang = lang;

    const head = document.head;
    if (!head || typeof head.querySelectorAll !== 'function') {
        return metadata;
    }

    const metaValues = new Map();
    let canonicalHref = '';
    for (const el of head.querySelectorAll('meta, link')) {
        const tag = el.tagName?.toUpperCase?.();
        if (tag === 'LINK') {
            const relTokens = (el.getAttribute?.('rel') || '').toLowerCase().split(/\s+/);
            if (!relTokens.includes('canonical')) continue;
            const href = cleanMetaValue(el.getAttribute?.('href'), 500);
            if (/^https?:\/\//i.test(href) && !canonicalHref) {
                canonicalHref = href;
            }
            continue;
        }
        if (tag !== 'META') continue;
        const name = (el.getAttribute?.('name') || el.getAttribute?.('property') || '').trim().toLowerCase();
        const content = cleanMetaValue(el.getAttribute?.('content'));
        if (name && content && !metaValues.has(name)) {
            metaValues.set(name, content);
        }
    }

    const description = metaValues.get('description') || metaValues.get('og:description') || metaValues.get('twitter:description');
    if (description) metadata.description = description;

    const author = metaValues.get('author') || metaValues.get('article:author');
    if (author) metadata.author = author;

    const siteName = metaValues.get('og:site_name');
    if (siteName) metadata.siteName = siteName;

    const publishedAt = metaValues.get('article:published_time') || metaValues.get('date');
    if (publishedAt) metadata.publishedAt = publishedAt;

    if (canonicalHref) metadata.canonicalUrl = canonicalHref;

    return metadata;
}

function getPageContent() {
    const styleOf = createStyleReader();
    const collector = createTextCollector(MAX_CONTENT_LENGTH);
    const headings = [];

    for (const root of contentRoots(styleOf)) {
        collectVisibleText(root, collector, styleOf, headings);
        if (collector.isFull()) break;
        collector.add(' ');
    }

    const metadata = extractPageMetadata();
    const result = {
        title: document.title,
        url: window.location.href,
        content: collector.result()
    };

    if (Object.keys(metadata).length > 0) {
        result.metadata = metadata;
    }
    if (headings.length > 0) {
        result.headings = headings;
    }

    return result;
}

browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
        return false;
    }

    if (request.action === "getPageContent" || request.message === "getContent") {
        const pageData = getPageContent();
        sendResponse(pageData);
        return true;
    }

    return false;
});

if (typeof safari !== 'undefined' && safari.extension) {
    safari.self.addEventListener("message", (event) => {
        if (event.name === "getPageContent") {
            const pageData = getPageContent();
            safari.extension.dispatchMessage("pageContent", pageData);
        }
    });
}
