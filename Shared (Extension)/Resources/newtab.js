let searchHistory = [];
let isLoading = false;

document.addEventListener('DOMContentLoaded', () => {
    initializeNewTab();
    loadSearchHistory();
});

function initializeNewTab() {
    const container = document.getElementById('nova-newtab');
    container.innerHTML = `
        <div class="nova-header">
            <div class="nova-logo">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="white" opacity="0.9"/>
                    <path d="M18 16L18.75 18.25L21 19L18.75 19.75L18 22L17.25 19.75L15 19L17.25 18.25L18 16Z" fill="white" opacity="0.7"/>
                    <path d="M6 16L6.75 18.25L9 19L6.75 19.75L6 22L5.25 19.75L3 19L5.25 18.25L6 16Z" fill="white" opacity="0.7"/>
                </svg>
                <h1>Nova</h1>
            </div>
            <p class="nova-tagline">Your AI-powered browsing companion</p>
        </div>
        
        <div class="search-container">
            <div class="search-bar">
                <svg class="search-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2"/>
                    <path d="M21 21L16.65 16.65" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                </svg>
                <input type="text" class="search-input" id="searchInput" placeholder="Ask Nova anything..." autofocus>
                <button class="clear-button" id="clearButton">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                        <path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0zm3.5 10.5l-1 1L8 9l-2.5 2.5l-1-1L7 8 4.5 5.5l1-1L8 7l2.5-2.5l1 1L9 8l2.5 2.5z"/>
                    </svg>
                </button>
            </div>
        </div>
        
        <div id="recentSearches" class="recent-searches" style="display: none;">
            <h3>Recent Searches</h3>
            <div class="recent-items" id="recentItems"></div>
        </div>
        
        <div id="loadingContainer" class="loading" style="display: none;">
            <div class="loading-spinner"></div>
            <p class="loading-text">Searching the web...</p>
        </div>
        
        <div id="resultsContainer" class="results-container"></div>
        
        <div id="errorContainer"></div>
    `;
    
    setupEventListeners();
}

function setupEventListeners() {
    const searchInput = document.getElementById('searchInput');
    const clearButton = document.getElementById('clearButton');
    
    searchInput.addEventListener('input', (e) => {
        clearButton.classList.toggle('visible', e.target.value.length > 0);
    });
    
    searchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !isLoading) {
            performSearch(e.target.value);
        }
    });
    
    clearButton.addEventListener('click', () => {
        searchInput.value = '';
        clearButton.classList.remove('visible');
        searchInput.focus();
    });
}

function loadSearchHistory() {
    browser.storage.local.get(['searchHistory']).then((result) => {
        searchHistory = result.searchHistory || [];
        displayRecentSearches();
    });
}

function displayRecentSearches() {
    const container = document.getElementById('recentSearches');
    const itemsContainer = document.getElementById('recentItems');
    
    if (searchHistory.length === 0) {
        container.style.display = 'none';
        return;
    }
    
    container.style.display = 'block';
    itemsContainer.innerHTML = '';
    
    searchHistory.slice(0, 5).forEach(search => {
        const item = document.createElement('div');
        item.className = 'recent-item';
        item.textContent = search;
        item.addEventListener('click', () => {
            document.getElementById('searchInput').value = search;
            performSearch(search);
        });
        itemsContainer.appendChild(item);
    });
}

async function performSearch(query) {
    if (!query.trim() || isLoading) return;
    
    isLoading = true;
    const loadingContainer = document.getElementById('loadingContainer');
    const resultsContainer = document.getElementById('resultsContainer');
    const errorContainer = document.getElementById('errorContainer');
    
    loadingContainer.style.display = 'block';
    resultsContainer.innerHTML = '';
    errorContainer.innerHTML = '';
    
    try {
        const apiKey = await getAPIKey();
        if (!apiKey) {
            showAPIKeyPrompt();
            isLoading = false;
            loadingContainer.style.display = 'none';
            return;
        }
        
        console.log('Searching with query:', query);
        console.log('Using API key:', apiKey.substring(0, 10) + '...');
        
        const response = await fetch('https://api.perplexity.ai/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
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
            console.error('API Error response:', errorText);
            throw new Error(`API request failed: ${response.status} - ${errorText}`);
        }
        
        const data = await response.json();
        console.log('API Response data:', data);
        
        if (!data.choices || !data.choices[0] || !data.choices[0].message) {
            throw new Error('Invalid API response format');
        }
        
        const answer = data.choices[0].message.content;
        const sources = data.citations || data.search_results || [];
        
        displayResults(query, answer, sources);
        saveToHistory(query);
        
    } catch (error) {
        displayError(error.message);
    } finally {
        isLoading = false;
        loadingContainer.style.display = 'none';
    }
}

function displayResults(query, answer, sources) {
    const resultsContainer = document.getElementById('resultsContainer');
    
    const resultCard = document.createElement('div');
    resultCard.className = 'result-card';
    
    const content = document.createElement('div');
    content.className = 'result-content';
    content.textContent = answer;
    resultCard.appendChild(content);
    
    if (sources.length > 0) {
        const sourcesDiv = document.createElement('div');
        sourcesDiv.className = 'result-sources';
        
        const sourcesTitle = document.createElement('h4');
        sourcesTitle.textContent = 'Sources';
        sourcesDiv.appendChild(sourcesTitle);
        
        sources.forEach(source => {
            const link = document.createElement('a');
            link.className = 'source-link';
            link.href = source;
            link.target = '_blank';
            link.innerHTML = `
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                    <path d="M6.5 1.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3a1 1 0 0 1-2 0V3.414L6.207 6.707a1 1 0 0 1-1.414-1.414L8.086 2H7.5a1 1 0 0 1-1-1zM1.5 3.5a1 1 0 0 1 1-1H4a1 1 0 0 1 0 2H3v5h5V8.5a1 1 0 0 1 2 0V10a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V3.5z"/>
                </svg>
                ${new URL(source).hostname}
            `;
            sourcesDiv.appendChild(link);
        });
        
        resultCard.appendChild(sourcesDiv);
    }
    
    resultsContainer.appendChild(resultCard);
}

function displayError(message) {
    const errorContainer = document.getElementById('errorContainer');
    errorContainer.innerHTML = `
        <div class="error-message">
            <strong>Error:</strong> ${message}
        </div>
    `;
}

function saveToHistory(query) {
    const index = searchHistory.indexOf(query);
    if (index > -1) {
        searchHistory.splice(index, 1);
    }
    searchHistory.unshift(query);
    searchHistory = searchHistory.slice(0, 10);
    
    browser.storage.local.set({ searchHistory }).then(() => {
        displayRecentSearches();
    });
}

async function getAPIKey() {
    const result = await browser.storage.local.get(['perplexityAPIKey']);
    return result.perplexityAPIKey;
}

function showAPIKeyPrompt() {
    const container = document.getElementById('nova-newtab');
    const promptHTML = `
        <div class="api-key-prompt">
            <div class="prompt-content">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" class="prompt-icon">
                    <path d="M12 2L13.5 7.5L19 9L13.5 10.5L12 16L10.5 10.5L5 9L10.5 7.5L12 2Z" fill="white" opacity="0.9"/>
                </svg>
                <h2>Welcome to Nova!</h2>
                <p>To get started, please enter your Perplexity API key</p>
                <div class="api-key-form">
                    <input type="password" id="apiKeyInput" placeholder="Enter your Perplexity API key" />
                    <button id="saveApiKeyBtn" class="save-key-btn">Save & Start</button>
                </div>
                <a href="https://www.perplexity.ai/settings/api" target="_blank" class="get-key-link">
                    Get your API key from Perplexity →
                </a>
            </div>
        </div>
    `;
    
    // Add prompt to the beginning of the container
    const promptDiv = document.createElement('div');
    promptDiv.innerHTML = promptHTML;
    container.insertBefore(promptDiv.firstChild, container.firstChild);
    
    // Setup event listener for save button
    document.getElementById('saveApiKeyBtn').addEventListener('click', async () => {
        const apiKey = document.getElementById('apiKeyInput').value;
        if (apiKey) {
            await browser.storage.local.set({ perplexityAPIKey: apiKey });
            // Reload the page to reinitialize with the API key
            location.reload();
        }
    });
    
    // Enter key to save
    document.getElementById('apiKeyInput').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('saveApiKeyBtn').click();
        }
    });
}