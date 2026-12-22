const EXCLUDED_CONTENT_SELECTOR =
    'script, style, noscript, template, nav, header, footer, aside, .advertisement, .ads, [aria-hidden="true"], [hidden], .cookie-banner, .popup';

const BLOCK_SEPARATOR_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR',
    'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL'
]);

function isElementExcluded(el) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.matches === 'function' && el.matches(EXCLUDED_CONTENT_SELECTOR)) {
        return true;
    }
    if (el.hidden) return true;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (style && style.display === 'none') {
            return true;
        }
    }
    return false;
}

function hasExcludedAncestor(el) {
    let current = el;
    while (current && current.nodeType === 1) {
        if (isElementExcluded(current)) return true;
        current = current.parentElement;
    }
    return false;
}

function isElementHiddenByVisibility(el) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (style && (style.visibility === 'hidden' || style.visibility === 'collapse')) {
            return true;
        }
    }
    return false;
}

function getContentRoots() {
    if (typeof document.querySelectorAll === 'function') {
        const articles = Array.from(document.querySelectorAll('article')).filter(el => !hasExcludedAncestor(el));
        if (articles.length > 0) {
            return articles.filter(el =>
                !articles.some(other => other !== el && typeof other.contains === 'function' && other.contains(el))
            );
        }
    }

    const candidates = [
        document.querySelector('article'),
        document.querySelector('main'),
        document.querySelector('[role="main"]'),
        document.querySelector('.content')
    ];
    for (const candidate of candidates) {
        if (candidate && !hasExcludedAncestor(candidate)) {
            return [candidate];
        }
    }

    return document.body ? [document.body] : [];
}

function extractVisibleTextFromLiveNode(root) {
    const parts = [];

    function walk(node) {
        if (!node) return;
        if (node.nodeType === 3) {
            if (!isElementHiddenByVisibility(node.parentElement)) {
                const value = node.nodeValue || '';
                if (value) parts.push(value);
            }
            return;
        }
        if (node.nodeType !== 1) return;
        if (isElementExcluded(node)) return;

        const isBlock = BLOCK_SEPARATOR_TAGS.has(node.tagName);
        if (isBlock) parts.push(' ');

        const children = node.childNodes;
        for (let i = 0; i < children.length; i += 1) {
            walk(children[i]);
        }

        if (isBlock) parts.push(' ');
    }

    walk(root);
    return parts.join('');
}

function extractTextFromRoot(root) {
    if (root && root.nodeType === 1 && root.childNodes && typeof root.matches === 'function') {
        return extractVisibleTextFromLiveNode(root);
    }

    const clonedNode = root.cloneNode(true);
    const elementsToRemove = clonedNode.querySelectorAll(EXCLUDED_CONTENT_SELECTOR);
    elementsToRemove.forEach(el => el.remove());
    return clonedNode.innerText || clonedNode.textContent || '';
}

function getPageContent() {
    const roots = getContentRoots();
    const title = document.title;
    const url = window.location.href;

    if (roots.length === 0) {
        return {
            title: title || '',
            url: url || '',
            content: ''
        };
    }

    const rawText = roots.map(extractTextFromRoot).join(' ');
    const cleanedContent = rawText
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 8000);
    
    return {
        title: title,
        url: url,
        content: cleanedContent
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
