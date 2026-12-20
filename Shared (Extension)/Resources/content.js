function getPageContent() {
    const article = document.querySelector('article') || 
                   document.querySelector('main') || 
                   document.querySelector('[role="main"]') ||
                   document.querySelector('.content') ||
                   document.body;
    
    const title = document.title;
    const url = window.location.href;

    if (!article) {
        return {
            title: title || '',
            url: url || '',
            content: ''
        };
    }

    const clonedNode = article.cloneNode(true);
    
    const elementsToRemove = clonedNode.querySelectorAll(
        'script, style, nav, header, footer, aside, .advertisement, .ads, [aria-hidden="true"], .cookie-banner, .popup'
    );
    elementsToRemove.forEach(el => el.remove());
    
    const textContent = clonedNode.innerText || clonedNode.textContent || '';
    const cleanedContent = textContent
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
