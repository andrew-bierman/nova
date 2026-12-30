const EXCLUDED_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME',
    'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'DIALOG', 'MENU'
]);

const EXCLUDED_NON_TAG_SELECTOR = [
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '[role="complementary"]', '[role="dialog"]', '[role="alertdialog"]',
    '[role="search"]', '[role="menu"]', '[role="menubar"]',
    '.advertisement', '.ads', '.ad-container', '.ad-slot',
    '.cookie-banner', '.cookie-consent',
    '.popup', '.modal', '.sidebar', '.breadcrumb', '.breadcrumbs',
    '.sr-only', '.visually-hidden',
    '[aria-hidden="true"]', '[aria-modal="true"]', '[hidden]', '[inert]', '[data-nosnippet]'
].join(', ');

const BLOCK_SEPARATOR_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR',
    'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL'
]);

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const MAIN_CONTENT_SELECTORS = ['main', '[role="main"]', '.article-content', '.post-content', '.entry-content', '.content'];
const ARTICLE_SCHEMA_TYPES = new Set([
    'article', 'newsarticle', 'blogposting', 'techarticle', 'scholarlyarticle',
    'socialmediaposting', 'report', 'review', 'webpage', 'liveblogposting', 'analysisnewsarticle'
]);
const WEBSITE_SCHEMA_TYPES = new Set(['website']);

const MAX_CONTENT_LENGTH = 8000;
const MAX_HEADINGS = 30;
const MAX_HEADING_LENGTH = 160;
const MAX_META_VALUE_LENGTH = 400;
const MAX_JSONLD_SCRIPTS = 5;
const MAX_JSONLD_BYTES = 32768;
const MAX_JSONLD_DEPTH = 4;

const MULTI_WHITESPACE_RE = /\s+/g;
const NEEDS_WHITESPACE_NORMALIZE_RE = /[\t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|  /;
const HTTP_URL_RE = /^https?:\/\//i;

/** Reads computed styles, keeping each result for one extraction. */
function createStyleReader() {
    const styles = new Map();
    const hasComputedStyle = typeof window.getComputedStyle === 'function';
    return el => {
        if (!hasComputedStyle || !el) return {};
        let cached = styles.get(el);
        if (cached === undefined) {
            const { display, visibility } = window.getComputedStyle(el);
            cached = { display, visibility };
            styles.set(el, cached);
        }
        return cached;
    };
}

/** Joins text chunks with collapsed whitespace, and reports when enough has been collected. */
function createTextCollector(limit) {
    const chunks = [];
    let totalLength = 0;
    let endsWithSpace = true;

    return {
        addSeparator() {
            if (!endsWithSpace && totalLength > 0) {
                chunks.push(' ');
                totalLength += 1;
                endsWithSpace = true;
            }
        },
        add(value) {
            if (!value) return;
            let normalized = NEEDS_WHITESPACE_NORMALIZE_RE.test(value)
                ? value.replace(MULTI_WHITESPACE_RE, ' ')
                : value;
            if (endsWithSpace) {
                if (normalized.charCodeAt(0) === 32) {
                    normalized = normalized.slice(1);
                }
                if (!normalized) return;
            }
            chunks.push(normalized);
            totalLength += normalized.length;
            endsWithSpace = normalized.charCodeAt(normalized.length - 1) === 32;
        },
        mark: () => chunks.length,
        sliceFrom(chunkIndex) {
            if (chunkIndex >= chunks.length) return '';
            if (chunkIndex === chunks.length - 1) return chunks[chunkIndex];
            return chunks.slice(chunkIndex).join('');
        },
        length: () => totalLength,
        isFull: () => totalLength > limit,
        result() {
            if (chunks.length === 0) return '';
            const joined = chunks.length === 1 ? chunks[0] : chunks.join('');
            const trimmed = endsWithSpace ? joined.trimEnd() : joined;
            return trimmed.length > limit ? trimmed.slice(0, limit) : trimmed;
        }
    };
}

function isElementExcluded(el, styleOf, excludedCache) {
    const cached = excludedCache.get(el);
    if (cached !== undefined) return cached;

    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    const excluded = Boolean(
        el.hidden
        || EXCLUDED_TAGS.has(tag)
        || (typeof el.matches === 'function' && el.matches(EXCLUDED_NON_TAG_SELECTOR))
        || styleOf(el).display === 'none'
    );
    excludedCache.set(el, excluded);
    return excluded;
}

function hasExcludedAncestor(el, styleOf, excludedCache, ancestorCache) {
    const chain = [];
    let excluded = false;

    for (let current = el; current?.nodeType === 1; current = current.parentElement) {
        const cached = ancestorCache.get(current);
        if (cached !== undefined) {
            excluded = cached;
            break;
        }
        if (isElementExcluded(current, styleOf, excludedCache)) {
            ancestorCache.set(current, true);
            excluded = true;
            break;
        }
        chain.push(current);
    }

    for (let i = 0; i < chain.length; i += 1) {
        ancestorCache.set(chain[i], excluded);
    }
    return excluded;
}

/** Yields the elements that hold the page's content, one at a time so a full read stops early. */
function* contentRoots(styleOf, excludedCache, ancestorCache) {
    let previous = null;
    let found = false;
    for (const article of document.querySelectorAll('article')) {
        // Articles come in document order, so a nested one follows the article around it
        if (previous?.contains(article)) continue;
        previous = article;
        if (hasExcludedAncestor(article, styleOf, excludedCache, ancestorCache)) continue;
        found = true;
        yield article;
    }
    if (found) return;

    for (let i = 0; i < MAIN_CONTENT_SELECTORS.length; i += 1) {
        const candidate = document.querySelector(MAIN_CONTENT_SELECTORS[i]);
        if (candidate && !hasExcludedAncestor(candidate, styleOf, excludedCache, ancestorCache)) {
            yield candidate;
            return;
        }
    }
    if (document.body) yield document.body;
}

function collectVisibleText(node, collector, styleOf, excludedCache, headings, insideHeading = false) {
    if (node.nodeType === 3) {
        const parent = node.parentElement;
        const { visibility } = parent ? styleOf(parent) : {};
        if (visibility !== 'hidden' && visibility !== 'collapse') {
            collector.add(node.nodeValue);
        }
        return;
    }
    if (node.nodeType !== 1 || isElementExcluded(node, styleOf, excludedCache)) return;

    const tag = node.tagName ? node.tagName.toUpperCase() : '';
    const isBlock = BLOCK_SEPARATOR_TAGS.has(tag);
    const captureHeading = !insideHeading && headings && HEADING_TAGS.has(tag) && headings.length < MAX_HEADINGS;
    if (isBlock) collector.addSeparator();
    const headingMark = captureHeading ? collector.mark() : 0;

    for (let child = node.firstChild; child && !collector.isFull(); child = child.nextSibling) {
        collectVisibleText(child, collector, styleOf, excludedCache, headings, insideHeading || captureHeading);
    }

    if (captureHeading) {
        const headingText = collector.sliceFrom(headingMark).trim().slice(0, MAX_HEADING_LENGTH);
        if (headingText) {
            headings.push({
                level: Number(tag.slice(1)),
                text: headingText
            });
        }
    }
    if (isBlock) collector.addSeparator();
}

function cleanMetaValue(value, maxLength = MAX_META_VALUE_LENGTH) {
    if (typeof value !== 'string') return '';
    return value.replace(MULTI_WHITESPACE_RE, ' ').trim().slice(0, maxLength);
}

function extractSchemaNameList(field) {
    if (typeof field === 'string') return cleanMetaValue(field);
    if (Array.isArray(field)) {
        const names = [];
        for (let i = 0; i < field.length && names.length < 3; i += 1) {
            const name = extractSchemaNameList(field[i]);
            if (name && !names.includes(name)) names.push(name);
        }
        return cleanMetaValue(names.join(', '));
    }
    if (field && typeof field === 'object' && typeof field.name === 'string') {
        return cleanMetaValue(field.name);
    }
    return '';
}

function hasSchemaType(node, typeSet) {
    const raw = node?.['@type'];
    if (typeof raw === 'string') {
        return typeSet.has(raw.toLowerCase());
    }
    if (Array.isArray(raw)) {
        return raw.some(item => typeof item === 'string' && typeSet.has(item.toLowerCase()));
    }
    return false;
}

function readScriptText(el) {
    if (typeof el.textContent === 'string') return el.textContent;
    if (el.firstChild?.nodeType === 3) return String(el.firstChild.nodeValue || '');
    return '';
}

function collectJsonLdNodes(value, target, depth = 0) {
    if (!value || depth > MAX_JSONLD_DEPTH) return;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length && target.length < 32; i += 1) {
            collectJsonLdNodes(value[i], target, depth + 1);
        }
        return;
    }
    if (typeof value !== 'object') return;
    target.push(value);
    if (Array.isArray(value['@graph'])) {
        collectJsonLdNodes(value['@graph'], target, depth + 1);
    }
}

function fillMetadataFromJsonLd(jsonLdScripts, metadata) {
    const nodes = [];
    for (let i = 0; i < jsonLdScripts.length && i < MAX_JSONLD_SCRIPTS; i += 1) {
        const raw = readScriptText(jsonLdScripts[i]);
        if (!raw || raw.length > MAX_JSONLD_BYTES) continue;
        try {
            collectJsonLdNodes(JSON.parse(raw), nodes);
        } catch {
            // Ignore malformed JSON-LD blocks
        }
    }
    if (nodes.length === 0) return;

    // Prioritize article-like entities first, then scan remaining nodes for publisher/website name
    const ordered = [
        ...nodes.filter(node => hasSchemaType(node, ARTICLE_SCHEMA_TYPES)),
        ...nodes.filter(node => !hasSchemaType(node, ARTICLE_SCHEMA_TYPES))
    ];

    for (let i = 0; i < ordered.length; i += 1) {
        const node = ordered[i];
        const isArticle = hasSchemaType(node, ARTICLE_SCHEMA_TYPES);
        if (!metadata.description && isArticle && typeof node.description === 'string') {
            const desc = cleanMetaValue(node.description);
            if (desc) metadata.description = desc;
        }
        if (!metadata.author && isArticle && node.author) {
            const author = extractSchemaNameList(node.author);
            if (author) metadata.author = author;
        }
        if (!metadata.publishedAt && isArticle) {
            const dateStr = cleanMetaValue(node.datePublished || node.dateCreated || '', 64);
            if (dateStr) metadata.publishedAt = dateStr;
        }
        if (!metadata.siteName) {
            const publisherName = node.publisher ? extractSchemaNameList(node.publisher) : '';
            const websiteName = !publisherName && hasSchemaType(node, WEBSITE_SCHEMA_TYPES) && typeof node.name === 'string'
                ? cleanMetaValue(node.name)
                : '';
            const resolvedSite = publisherName || websiteName;
            if (resolvedSite) metadata.siteName = resolvedSite;
        }
        if (metadata.description && metadata.author && metadata.siteName && metadata.publishedAt) {
            break;
        }
    }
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
    const jsonLdScripts = [];
    let canonicalHref = '';

    for (const el of head.querySelectorAll('meta, link, script')) {
        const tag = el.tagName?.toUpperCase?.();
        if (tag === 'LINK') {
            const rel = (el.getAttribute?.('rel') || '').toLowerCase();
            if (!rel || !rel.split(MULTI_WHITESPACE_RE).includes('canonical')) continue;
            const href = cleanMetaValue(el.getAttribute?.('href'), 500);
            if (HTTP_URL_RE.test(href) && !canonicalHref) {
                canonicalHref = href;
            }
            continue;
        }
        if (tag === 'SCRIPT') {
            if (jsonLdScripts.length < MAX_JSONLD_SCRIPTS) {
                const rawType = (el.getAttribute?.('type') || '').toLowerCase().split(';')[0].trim();
                if (rawType === 'application/ld+json') {
                    jsonLdScripts.push(el);
                }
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

    const author = metaValues.get('author') || metaValues.get('article:author') || metaValues.get('twitter:creator');
    if (author) metadata.author = author;

    const siteName = metaValues.get('og:site_name') || metaValues.get('application-name');
    if (siteName) metadata.siteName = siteName;

    const publishedAt = metaValues.get('article:published_time')
        || metaValues.get('date')
        || metaValues.get('dc.date')
        || metaValues.get('parsely-pub-date');
    if (publishedAt) metadata.publishedAt = publishedAt;

    if (canonicalHref) metadata.canonicalUrl = canonicalHref;

    if (jsonLdScripts.length > 0 && (!metadata.description || !metadata.author || !metadata.siteName || !metadata.publishedAt)) {
        fillMetadataFromJsonLd(jsonLdScripts, metadata);
    }

    return metadata;
}

function getPageContent() {
    const styleOf = createStyleReader();
    const excludedCache = new Map();
    const ancestorCache = new Map();
    const collector = createTextCollector(MAX_CONTENT_LENGTH);
    const headings = [];
    let scannedBody = false;

    for (const root of contentRoots(styleOf, excludedCache, ancestorCache)) {
        if (root === document.body) scannedBody = true;
        collectVisibleText(root, collector, styleOf, excludedCache, headings);
        if (collector.isFull()) break;
        collector.addSeparator();
    }

    // Recover gracefully when an empty placeholder <article>/<main> yields no visible text
    if (collector.length() === 0 && !scannedBody && document.body) {
        collectVisibleText(document.body, collector, styleOf, excludedCache, headings);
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
