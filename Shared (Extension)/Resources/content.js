const EXCLUDED_CONTENT_SELECTOR =
    'script, style, noscript, template, nav, header, footer, aside, .advertisement, .ads, [aria-hidden="true"], [hidden], .cookie-banner, .popup';

const BLOCK_SEPARATOR_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR',
    'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL'
]);

const MAX_CONTENT_LENGTH = 8000;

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

    for (const selector of ['main', '[role="main"]', '.content']) {
        const candidate = document.querySelector(selector);
        if (candidate && !hasExcludedAncestor(candidate, styleOf)) {
            yield candidate;
            return;
        }
    }
    if (document.body) yield document.body;
}

function collectVisibleText(node, collector, styleOf) {
    if (node.nodeType === 3) {
        const { visibility } = styleOf(node.parentElement);
        if (visibility !== 'hidden' && visibility !== 'collapse') {
            collector.add(node.nodeValue);
        }
        return;
    }
    if (node.nodeType !== 1 || isElementExcluded(node, styleOf)) return;

    const isBlock = BLOCK_SEPARATOR_TAGS.has(node.tagName);
    if (isBlock) collector.add(' ');
    for (let child = node.firstChild; child && !collector.isFull(); child = child.nextSibling) {
        collectVisibleText(child, collector, styleOf);
    }
    if (isBlock) collector.add(' ');
}

function getPageContent() {
    const styleOf = createStyleReader();
    const collector = createTextCollector(MAX_CONTENT_LENGTH);
    for (const root of contentRoots(styleOf)) {
        collectVisibleText(root, collector, styleOf);
        if (collector.isFull()) break;
        collector.add(' ');
    }

    return {
        title: document.title,
        url: window.location.href,
        content: collector.result()
    };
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
