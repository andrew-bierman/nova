/**
 * @typedef {Object} PageContent
 * @property {string} content - The page content
 * @property {string} [title] - The page title
 * @property {string} [url] - The page URL
 */

/**
 * @typedef {Object} Tab
 * @property {number} id - Tab ID
 * @property {string} title - Tab title
 * @property {string} url - Tab URL
 * @property {boolean} active - Whether tab is active
 */

document.addEventListener('DOMContentLoaded', () => {
    initializePopup();
});

/**
 * Initializes the popup interface
 * @returns {void}
 */
function initializePopup() {
    loadCurrentPageInfo();
    setupEventListeners();
    loadAPIKey();
}

/**
 * Sets up all event listeners for the popup
 * @returns {void}
 */
function setupEventListeners() {
    document.getElementById('summarizeBtn').addEventListener('click', summarizePage);
    
    // Update button text based on input
    const aiQuery = document.getElementById('aiQuery');
    if (aiQuery) {
        aiQuery.addEventListener('input', (e) => {
            const buttonText = document.getElementById('buttonText');
            if (buttonText) {
                buttonText.textContent = e.target.value.trim() ? 'Ask Question' : 'Summarize Page';
            }
        });
    }
    document.getElementById('settingsBtn').addEventListener('click', showSettings);
    document.getElementById('closeSettings').addEventListener('click', hideSettings);
    document.getElementById('saveApiKey').addEventListener('click', saveAPIKey);
    document.getElementById('toggleApiKey').addEventListener('click', toggleAPIKeyVisibility);
    document.getElementById('clearHistory').addEventListener('click', clearSearchHistory);
    document.getElementById('copyBtn').addEventListener('click', copySummary);
    document.getElementById('enableNewTab').addEventListener('click', enableNewTab);
    document.getElementById('openSafariPrefs').addEventListener('click', openSafariPreferences);
    
    document.getElementById('settingsModal').addEventListener('click', (e) => {
        if (e.target.id === 'settingsModal') {
            hideSettings();
        }
    });
}

/**
 * Loads and displays current page information
 * @returns {Promise<void>}
 */
async function loadCurrentPageInfo() {
    try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (tabs[0]) {
            const tab = tabs[0];
            document.getElementById('pageTitle').textContent = tab.title || 'Untitled';
            document.getElementById('pageUrl').textContent = new URL(tab.url).hostname;
        }
    } catch (error) {
        console.error('Error loading page info:', error);
        document.getElementById('pageTitle').textContent = 'Error loading page';
    }
}

/**
 * Summarizes the current page using AI or answers a question
 * @returns {Promise<void>}
 */
async function summarizePage() {
    const summarizeBtn = document.getElementById('summarizeBtn');
    const loadingState = document.getElementById('loadingState');
    const summaryContainer = document.getElementById('summaryContainer');
    const errorContainer = document.getElementById('errorContainer');
    const aiQuery = document.getElementById('aiQuery');
    const userQuery = aiQuery ? aiQuery.value.trim() : '';
    
    summarizeBtn.disabled = true;
    loadingState.style.display = 'block';
    summaryContainer.style.display = 'none';
    errorContainer.style.display = 'none';
    
    // Update loading text based on action
    const loadingText = loadingState.querySelector('p');
    if (loadingText) {
        loadingText.textContent = userQuery ? 'Processing your question...' : 'Analyzing page content...';
    }
    
    try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (!tabs[0]) {
            throw new Error('No active tab found');
        }
        
        let finalQuery = userQuery;
        
        // If user has a question, include page context if relevant
        if (userQuery) {
            // Check if the question seems related to the page
            const pageRelatedKeywords = ['this', 'page', 'article', 'site', 'here', 'above', 'below'];
            const isPageRelated = pageRelatedKeywords.some(keyword => 
                userQuery.toLowerCase().includes(keyword)
            );
            
            if (isPageRelated) {
                try {
                    const pageContent = await browser.tabs.sendMessage(tabs[0].id, { 
                        action: 'getPageContent' 
                    });
                    
                    if (pageContent && pageContent.content) {
                        finalQuery = `${userQuery}\n\nContext from page "${tabs[0].title}":\n${pageContent.content.substring(0, 2000)}`;
                    }
                } catch (e) {
                    // If we can't get page content, just use the query as-is
                    console.log('Could not get page content for context');
                }
            }
        } else {
            // Default summarization
            const pageContent = await browser.tabs.sendMessage(tabs[0].id, { 
                action: 'getPageContent' 
            });
            
            if (!pageContent || !pageContent.content) {
                throw new Error('Could not extract page content');
            }
            
            finalQuery = `Please provide a concise summary of this webpage:\n\nTitle: ${tabs[0].title}\nURL: ${tabs[0].url}\n\nContent:\n${pageContent.content.substring(0, 3000)}`;
        }
        
        // Send to background script for processing
        const response = await browser.runtime.sendMessage({
            action: 'askAI',
            query: finalQuery
        });
        
        if (response.error) {
            throw new Error(response.error);
        }
        
        displaySummary(response.answer || response.summary);
        
    } catch (error) {
        displayError(error.message);
    } finally {
        summarizeBtn.disabled = false;
        loadingState.style.display = 'none';
    }
}

/**
 * Displays the summary in the UI
 * @param {string} summary - The summary text to display
 * @returns {void}
 */
function displaySummary(summary) {
    const summaryContainer = document.getElementById('summaryContainer');
    const summaryText = document.getElementById('summaryText');
    
    summaryText.innerHTML = renderMarkdown(summary);
    summaryContainer.style.display = 'block';
}

/**
 * Displays an error message in the UI
 * @param {string} message - The error message to display
 * @returns {void}
 */
function displayError(message) {
    const errorContainer = document.getElementById('errorContainer');
    const errorMessage = document.getElementById('errorMessage');
    
    errorMessage.textContent = message;
    errorContainer.style.display = 'flex';
}

/**
 * Copies the summary text to clipboard
 * @returns {void}
 */
function copySummary() {
    const summaryText = document.getElementById('summaryText').textContent;
    const copyBtn = document.getElementById('copyBtn');

    navigator.clipboard.writeText(summaryText).then(() => {
        copyBtn.classList.add('copied');

        const originalText = copyBtn.querySelector('span')?.textContent || 'Copy';

        copyBtn.innerHTML = `
            <svg viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
            </svg>
            <span>Copied!</span>
        `;

        setTimeout(() => {
            copyBtn.classList.remove('copied');
            copyBtn.innerHTML = `
                <svg viewBox="0 0 20 20" fill="currentColor">
                    <path d="M8 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z"/>
                    <path d="M6 3a2 2 0 00-2 2v11a2 2 0 002 2h8a2 2 0 002-2V5a2 2 0 00-2-2 3 3 0 01-3 3H9a3 3 0 01-3-3z"/>
                </svg>
                <span>${originalText}</span>
            `;
        }, 2000);
    });
}

/**
 * Shows the settings modal
 * @returns {void}
 */
function showSettings() {
    document.getElementById('settingsModal').style.display = 'flex';
    checkNewTabPermission();
}

/**
 * Hides the settings modal
 * @returns {void}
 */
function hideSettings() {
    document.getElementById('settingsModal').style.display = 'none';
}

/**
 * Loads the API key from storage
 * @returns {Promise<void>}
 */
async function loadAPIKey() {
    const response = await browser.runtime.sendMessage({ action: 'getAPIKey' });
    if (response.apiKey) {
        document.getElementById('apiKey').value = response.apiKey;
    }
}

/**
 * Saves the API key to storage
 * @returns {Promise<void>}
 */
async function saveAPIKey() {
    const apiKey = document.getElementById('apiKey').value;
    if (!apiKey) {
        alert('Please enter an API key');
        return;
    }
    
    await browser.runtime.sendMessage({
        action: 'saveAPIKey',
        apiKey: apiKey
    });
    
    const saveBtn = document.getElementById('saveApiKey');
    const originalText = saveBtn.textContent;
    saveBtn.textContent = 'Saved!';
    saveBtn.style.background = '#34C759';
    
    setTimeout(() => {
        saveBtn.textContent = originalText;
        saveBtn.style.background = '';
    }, 2000);
}

/**
 * Toggles the visibility of the API key input
 * @returns {void}
 */
function toggleAPIKeyVisibility() {
    const apiKeyInput = document.getElementById('apiKey');
    const toggleBtn = document.getElementById('toggleApiKey');
    
    if (apiKeyInput.type === 'password') {
        apiKeyInput.type = 'text';
        toggleBtn.innerHTML = `
            <svg viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.943 14.478 3 10 3a9.958 9.958 0 00-4.512 1.074l-1.78-1.781zm4.261 4.26l1.514 1.515a2.003 2.003 0 012.45 2.45l1.514 1.514a4 4 0 00-5.478-5.478z" clip-rule="evenodd"/>
                <path d="M12.454 16.697L9.75 13.992a4 4 0 01-3.742-3.741L2.335 6.578A9.98 9.98 0 00.458 10c1.274 4.057 5.065 7 9.542 7 .847 0 1.669-.105 2.454-.303z"/>
            </svg>
        `;
    } else {
        apiKeyInput.type = 'password';
        toggleBtn.innerHTML = `
            <svg viewBox="0 0 20 20" fill="currentColor">
                <path d="M10 12a2 2 0 100-4 2 2 0 000 4z"/>
                <path fill-rule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clip-rule="evenodd"/>
            </svg>
        `;
    }
}

/**
 * Clears the search history from storage
 * @returns {Promise<void>}
 */
async function clearSearchHistory() {
    await browser.storage.local.remove(['searchHistory']);
    
    const clearBtn = document.getElementById('clearHistory');
    const originalText = clearBtn.textContent;
    clearBtn.textContent = 'Cleared!';
    
    setTimeout(() => {
        clearBtn.textContent = originalText;
    }, 2000);
}

/**
 * Checks if new tab override permission is enabled
 * @returns {Promise<void>}
 */
async function checkNewTabPermission() {
    try {
        // Check if we can access the new tab override
        const status = document.getElementById('newTabStatus');
        const enableBtn = document.getElementById('enableNewTab');
        
        // Try to check if new tab is accessible
        browser.runtime.sendMessage({ action: 'checkNewTabStatus' }).then(response => {
            if (response && response.enabled) {
                status.textContent = 'Enabled';
                status.className = 'permission-status enabled';
                enableBtn.style.display = 'none';
            } else {
                status.textContent = 'Not enabled';
                status.className = 'permission-status disabled';
                enableBtn.style.display = 'block';
            }
        }).catch(err => {
            status.textContent = 'Not enabled';
            status.className = 'permission-status disabled';
            enableBtn.style.display = 'block';
        });
    } catch (error) {
        console.error('Error checking permissions:', error);
    }
}

/**
 * Shows instructions for enabling new tab override
 * @returns {Promise<void>}
 */
async function enableNewTab() {
    // Show instructions for enabling new tab
    const status = document.getElementById('newTabStatus');
    status.textContent = 'Check Safari Settings';
    status.className = 'permission-status';
    
    alert('To enable Nova new tab:\n\n1. Open Safari Settings (Safari → Settings)\n2. Click "Extensions" tab\n3. Select "Nova" from the list\n4. Check "Allow Nova to override new tab page"\n5. Open a new tab to start using Nova!');
    
    // Try to open a new tab to test
    browser.tabs.create({ url: 'about:blank' });
}

/**
 * Shows instructions for opening Safari preferences
 * @returns {void}
 */
function openSafariPreferences() {
    // This will guide users to open Safari preferences
    alert('To enable Nova:\n\n1. Open Safari Preferences (Safari → Settings on macOS 13+)\n2. Click on "Extensions" tab\n3. Select "Nova" from the list\n4. Check "Allow Nova to override new tab page"\n5. Open a new tab to use Nova!\n\nNote: You may need to refresh Safari after enabling.');
    
    // Don't try to open setup.html as it causes errors
    // Just show the alert with instructions
}
