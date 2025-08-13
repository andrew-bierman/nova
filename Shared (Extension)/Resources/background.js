browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    console.log("Received request: ", request);

    if (request.action === "getPageContent") {
        browser.tabs.query({ active: true, currentWindow: true }).then(tabs => {
            if (tabs[0]) {
                browser.tabs.sendMessage(tabs[0].id, { action: "getPageContent" })
                    .then(response => sendResponse(response))
                    .catch(error => sendResponse({ error: error.message }));
            }
        });
        return true;
    }
    
    if (request.action === "summarize") {
        handleSummarization(request.data).then(sendResponse);
        return true;
    }
    
    if (request.action === "search" || request.action === "askAI") {
        handleSearch(request.query).then(sendResponse);
        return true;
    }
    
    if (request.action === "saveAPIKey") {
        browser.storage.local.set({ perplexityAPIKey: request.apiKey })
            .then(() => sendResponse({ success: true }));
        return true;
    }
    
    if (request.action === "getAPIKey") {
        browser.storage.local.get(['perplexityAPIKey'])
            .then(result => sendResponse({ apiKey: result.perplexityAPIKey }));
        return true;
    }
    
    if (request.action === "checkNewTabStatus") {
        // Check if new tab override is working
        checkNewTabOverride().then(sendResponse);
        return true;
    }
});

async function checkNewTabOverride() {
    try {
        // Try to create a test tab to see if our new tab page loads
        const manifest = browser.runtime.getManifest();
        const hasNewTabOverride = manifest.chrome_url_overrides && manifest.chrome_url_overrides.newtab;
        
        return { 
            enabled: hasNewTabOverride,
            url: hasNewTabOverride ? browser.runtime.getURL(manifest.chrome_url_overrides.newtab) : null
        };
    } catch (error) {
        console.error('Error checking new tab override:', error);
        return { enabled: false };
    }
}

async function handleSummarization(data) {
    try {
        const { perplexityAPIKey } = await browser.storage.local.get(['perplexityAPIKey']);
        if (!perplexityAPIKey) {
            return { error: 'API key not configured' };
        }
        
        console.log('Summarizing with API key:', perplexityAPIKey.substring(0, 10) + '...');
        
        const response = await fetch('https://api.perplexity.ai/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${perplexityAPIKey}`
            },
            body: JSON.stringify({
                model: 'sonar',
                messages: [
                    {
                        role: 'system',
                        content: 'You are a helpful assistant that summarizes web content concisely. Keep summaries under 200 words.'
                    },
                    {
                        role: 'user',
                        content: `Please summarize the following webpage:\n\nTitle: ${data.title}\nContent: ${data.content}`
                    }
                ],
                temperature: 0.2,
                max_tokens: 512
            })
        });
        
        console.log('API Response status:', response.status);
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('API Error:', errorText);
            throw new Error(`API request failed: ${response.status} - ${errorText}`);
        }
        
        const result = await response.json();
        console.log('API Result:', result);
        
        if (!result.choices || !result.choices[0] || !result.choices[0].message) {
            throw new Error('Invalid API response format');
        }
        
        return {
            summary: result.choices[0].message.content,
            title: data.title,
            url: data.url
        };
    } catch (error) {
        console.error('Summarization error:', error);
        return { error: error.message };
    }
}

async function handleSearch(query) {
    try {
        const { perplexityAPIKey } = await browser.storage.local.get(['perplexityAPIKey']);
        if (!perplexityAPIKey) {
            return { error: 'API key not configured' };
        }
        
        console.log('Searching with API key:', perplexityAPIKey.substring(0, 10) + '...');
        
        const response = await fetch('https://api.perplexity.ai/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${perplexityAPIKey}`
            },
            body: JSON.stringify({
                model: 'sonar',
                messages: [
                    { role: 'user', content: query }
                ],
                temperature: 0.2,
                top_p: 0.9,
                max_tokens: 1024
            })
        });
        
        console.log('API Response status:', response.status);
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('API Error:', errorText);
            throw new Error(`API request failed: ${response.status} - ${errorText}`);
        }
        
        const result = await response.json();
        console.log('API Result:', result);
        
        if (!result.choices || !result.choices[0] || !result.choices[0].message) {
            throw new Error('Invalid API response format');
        }
        
        return {
            answer: result.choices[0].message.content,
            sources: result.citations || result.search_results || []
        };
    } catch (error) {
        console.error('Search error:', error);
        return { error: error.message };
    }
}

browser.action.onClicked.addListener((tab) => {
    browser.action.openPopup();
});
