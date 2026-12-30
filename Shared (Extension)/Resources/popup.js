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

let currentSummaryRecord = null;
let currentPageMetadata = { title: '', url: '' };
let savedSummariesCache = [];
let summaryViewToken = 0;
/** Whether the person set "Include this page" themselves for the question being typed. */
let pageChoiceMade = false;
let isSavingSummary = false;
const deletingSummaryIds = new Set();
let copyResetTimer = null;
let copyOriginalLabel = null;
let copyMarkdownResetTimer = null;
let exportSummariesResetTimer = null;
let saveKeyResetTimer = null;
let saveKeyOriginalLabel = null;
let clearHistoryResetTimer = null;
let clearHistoryOriginalLabel = null;
let cachedProviderConfigs = {};
let activeProviderId = 'perplexity';
let activeModelName = 'sonar';
let summaryFilterQuery = '';
let isTestingConnection = false;
let providerPresetsMap = null;

const POPUP_PROVIDERS = {
    perplexity: { name: 'Perplexity', defaultModel: 'sonar', signupURL: 'https://www.perplexity.ai/settings/api', placeholder: 'pplx-...' },
    openai: { name: 'OpenAI', defaultModel: 'gpt-4o-mini', signupURL: 'https://platform.openai.com/api-keys', placeholder: 'sk-...' },
    anthropic: { name: 'Anthropic', defaultModel: 'claude-haiku-5-5', signupURL: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-...' },
    google: { name: 'Google Gemini', defaultModel: 'gemini-2.5-flash', signupURL: 'https://aistudio.google.com/apikey', placeholder: 'AIza...' },
    openrouter: { name: 'OpenRouter', defaultModel: 'openai/gpt-4o-mini', signupURL: 'https://openrouter.ai/keys', placeholder: 'sk-or-...' },
    custom: { name: 'Custom (OpenAI-compatible)', defaultModel: 'gpt-4o-mini', signupURL: '', placeholder: 'Enter API key' }
};

const POPUP_MODEL_PRESETS = {
    perplexity: [
        { id: 'sonar', label: 'Sonar', description: 'Fast web-grounded answers', recommended: true },
        { id: 'sonar-pro', label: 'Sonar Pro', description: 'Deeper multi-step research' },
        { id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro', description: 'Complex reasoning with search' }
    ],
    openai: [
        { id: 'gpt-4o-mini', label: 'GPT-4o mini', description: 'Fast and cost-effective', recommended: true },
        { id: 'gpt-4o', label: 'GPT-4o', description: 'Flagship multimodal model' },
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', description: 'Balanced speed and accuracy' },
        { id: 'o4-mini', label: 'o4-mini', description: 'Fast reasoning model' }
    ],
    anthropic: [
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', description: 'Fast and concise', recommended: true },
        { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', description: 'High quality reasoning' },
        { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', description: 'Most capable' }
    ],
    google: [
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Fast everyday tasks', recommended: true },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: 'Complex analysis and coding' },
        { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', description: 'Low latency responses' }
    ],
    openrouter: [
        { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini', description: 'OpenAI via OpenRouter', recommended: true },
        { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet', description: 'Anthropic via OpenRouter' },
        { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Google via OpenRouter' },
        { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B', description: 'Open-weights model' }
    ],
    custom: [
        { id: 'llama3.2', label: 'Llama 3.2', description: 'Local Ollama default', recommended: true },
        { id: 'qwen2.5:14b', label: 'Qwen 2.5 14B', description: 'Local coding and analysis' },
        { id: 'gpt-4o-mini', label: 'gpt-4o-mini', description: 'OpenAI-compatible proxy' }
    ]
};

const PAGE_RELATED_QUERY_PATTERN = /\b(this|page|article|site|webpage|here|above|below|summary|summarize|key points?|main topic|main idea|takeaways?|tldr|tl;dr|author)\b/i;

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
    loadSavedSummaries();
}

/**
 * Sets up all event listeners for the popup
 * @returns {void}
 */
function setupEventListeners() {
    document.getElementById('summarizeBtn').addEventListener('click', summarizePage);
    
    // Update button text based on input & support Cmd/Ctrl+Enter submission
    const aiQuery = document.getElementById('aiQuery');
    if (aiQuery) {
        aiQuery.addEventListener('input', (e) => {
            const buttonText = document.getElementById('buttonText');
            if (buttonText) {
                buttonText.textContent = e.target.value.trim() ? 'Ask Question' : 'Summarize Page';
            }
            updatePageChoice();
        });
        aiQuery.addEventListener('keydown', handleQueryKeydown);
    }
    document.getElementById('includePage').addEventListener('change', () => {
        pageChoiceMade = true;
        updatePageChoice();
    });
    updatePageChoice();
    updateActiveProviderBadge(activeProviderId, activeModelName);
    const activeProviderBadge = document.getElementById('activeProviderBadge');
    if (activeProviderBadge) {
        activeProviderBadge.addEventListener('click', showSettings);
    }
    document.getElementById('settingsBtn').addEventListener('click', showSettings);
    document.getElementById('closeSettings').addEventListener('click', hideSettings);
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) {
        settingsModal.addEventListener('keydown', handleSettingsKeydown);
    }
    document.getElementById('saveApiKey').addEventListener('click', saveAPIKey);
    const testConnectionBtn = document.getElementById('testConnectionBtn');
    if (testConnectionBtn) {
        testConnectionBtn.addEventListener('click', testProviderConnection);
    }
    document.getElementById('toggleApiKey').addEventListener('click', toggleAPIKeyVisibility);
    const providerSelect = document.getElementById('aiProvider');
    if (providerSelect) {
        providerSelect.addEventListener('change', () => updateProviderUI(providerSelect.value, true));
    }
    const providerModelInput = document.getElementById('providerModel');
    if (providerModelInput) {
        providerModelInput.addEventListener('input', () => {
            renderModelPresets(providerSelect?.value || activeProviderId);
        });
    }
    document.getElementById('clearHistory').addEventListener('click', clearSearchHistory);
    document.getElementById('copyBtn').addEventListener('click', copySummary);
    const copyMarkdownBtn = document.getElementById('copyMarkdownBtn');
    if (copyMarkdownBtn) {
        copyMarkdownBtn.addEventListener('click', copySummaryAsMarkdown);
    }
    const saveSummaryBtn = document.getElementById('saveSummaryBtn');
    if (saveSummaryBtn) {
        saveSummaryBtn.addEventListener('click', saveCurrentSummary);
    }
    const exportSummariesBtn = document.getElementById('exportSummariesBtn');
    if (exportSummariesBtn) {
        exportSummariesBtn.addEventListener('click', exportSavedSummaries);
    }
    const savedSummariesFilter = document.getElementById('savedSummariesFilter');
    if (savedSummariesFilter) {
        savedSummariesFilter.addEventListener('input', (e) => {
            summaryFilterQuery = typeof e.target?.value === 'string' ? e.target.value : '';
            renderSavedSummaries(savedSummariesCache);
        });
    }
    const clearSummariesFilter = document.getElementById('clearSummariesFilter');
    if (clearSummariesFilter) {
        clearSummariesFilter.addEventListener('click', () => {
            summaryFilterQuery = '';
            if (savedSummariesFilter) {
                savedSummariesFilter.value = '';
                savedSummariesFilter.focus?.();
            }
            renderSavedSummaries(savedSummariesCache);
        });
    }
    document.getElementById('enableNewTab').addEventListener('click', enableNewTab);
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
            currentPageMetadata = {
                title: tab.title || 'Untitled',
                url: tab.url || ''
            };
            document.getElementById('pageTitle').textContent = currentPageMetadata.title;
            document.getElementById('pageUrl').textContent = formatSummaryHost(currentPageMetadata.url);
        }
    } catch (error) {
        console.error('Error loading page info:', error);
        document.getElementById('pageTitle').textContent = 'Error loading page';
    }
}

/**
 * Shows what the next request will share. A question that sounds like it is about the page
 * starts with the page included, until the person chooses for themselves.
 * @returns {boolean} Whether the next request includes the page
 */
function updatePageChoice() {
    const question = document.getElementById('aiQuery').value.trim();
    const includePage = document.getElementById('includePage');
    if (!question) {
        pageChoiceMade = false;
    }
    if (!pageChoiceMade) {
        includePage.checked = PAGE_RELATED_QUERY_PATTERN.test(question);
    }

    const sharesPage = !question || includePage.checked;
    const providerName = POPUP_PROVIDERS[activeProviderId]?.name || 'Perplexity';
    document.getElementById('includePageControl').style.display = question ? 'flex' : 'none';
    document.getElementById('sharingNote').textContent = sharesPage
        ? `Sends this page's title, address and text to ${providerName}.`
        : `Sends only your question to ${providerName}.`;
    return sharesPage;
}

/**
 * Estimates word count and reading time at 200 words per minute.
 * @param {string} text
 * @returns {{words: number, minutes: number, label: string}}
 */
function estimateReadingTime(text) {
    if (typeof text !== 'string') return { words: 0, minutes: 0, label: '' };
    const trimmed = text.trim();
    if (!trimmed) return { words: 0, minutes: 0, label: '' };
    const words = trimmed.split(/\s+/).length;
    const minutes = Math.max(1, Math.ceil(words / 200));
    return { words, minutes, label: `${minutes} min read` };
}

/**
 * Filters saved summaries case-insensitively by title, URL, or body text.
 * @param {Array} summaries
 * @param {string} query
 * @returns {Array}
 */
function filterSavedSummaries(summaries, query) {
    const items = Array.isArray(summaries) ? summaries.filter(item => item && typeof item === 'object') : [];
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (!needle) return items;
    return items.filter(item => {
        const title = String(item.title || '').toLowerCase();
        const url = String(item.url || '').toLowerCase();
        const body = String(item.summary || '').toLowerCase();
        return title.includes(needle) || url.includes(needle) || body.includes(needle);
    });
}

/**
 * Formats a summary record as a standalone Markdown document.
 * @param {Object} record
 * @returns {string}
 */
function formatSummaryMarkdown(record) {
    if (!record || typeof record !== 'object') return '';
    const title = (typeof record.title === 'string' && record.title.trim())
        ? record.title.trim()
        : ((typeof record.url === 'string' && record.url.trim()) ? record.url.trim() : 'Untitled');
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    const body = typeof record.summary === 'string' ? record.summary.trim() : '';
    const reading = estimateReadingTime(body);

    const lines = [`# ${title}`];
    if (url) lines.push(`- **Source:** ${url}`);
    if (typeof record.createdAt === 'string' && record.createdAt.trim()) {
        lines.push(`- **Saved:** ${record.createdAt.trim()}`);
    }
    if (reading.label) {
        lines.push(`- **Length:** ${reading.words} words (${reading.label})`);
    }
    lines.push('', body);
    return lines.join('\n');
}

/**
 * Formats multiple saved summary records into one Markdown export document.
 * @param {Array} summaries
 * @returns {string}
 */
function exportSummariesMarkdown(summaries) {
    if (!Array.isArray(summaries) || summaries.length === 0) return '';
    return summaries.map(formatSummaryMarkdown).filter(Boolean).join('\n\n---\n\n');
}

/**
 * Announces status text to assistive technology via the live region.
 * @param {string} message
 * @returns {void}
 */
function announcePopupStatus(message) {
    const live = document.getElementById('popupLiveStatus');
    if (live) {
        live.textContent = String(message || '');
    }
}

/**
 * Submits the active query on Cmd+Enter or Ctrl+Enter.
 * @param {KeyboardEvent} event
 * @returns {void}
 */
function handleQueryKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        const summarizeBtn = document.getElementById('summarizeBtn');
        if (summarizeBtn && summarizeBtn.disabled) return;
        event.preventDefault?.();
        summarizePage();
    }
}

/**
 * Handles Escape inside the settings modal to close and restore focus cleanly.
 * @param {KeyboardEvent} event
 * @returns {void}
 */
function handleSettingsKeydown(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault?.();
    hideSettings();
    document.getElementById('settingsBtn')?.focus?.();
}

/**
 * Updates the active provider & model badge in the popup header.
 * @param {string} providerId
 * @param {string} [model]
 * @returns {void}
 */
function updateActiveProviderBadge(providerId, model = '') {
    const provider = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const meta = POPUP_PROVIDERS[provider];
    const effectiveModel = (typeof model === 'string' && model.trim())
        ? model.trim()
        : (meta.defaultModel || '');
    activeProviderId = provider;
    activeModelName = effectiveModel;

    const badge = document.getElementById('activeProviderBadge');
    if (badge) {
        const label = effectiveModel ? `${meta.name} · ${effectiveModel}` : meta.name;
        badge.textContent = label;
        badge.setAttribute('aria-label', `Active AI provider: ${label}`);
    }
    if (document.getElementById('aiQuery') && document.getElementById('includePage')) {
        updatePageChoice();
    }
}

/**
 * Reads the active page through the content script.
 * @param {Tab} tab - The active tab
 * @param {string} question - The question being asked, or empty for a summary
 * @returns {Promise<{title: string, url: string, text: string, metadata?: Object, headings?: Object[]}>}
 * @throws {Error} When the page cannot be read, so its context is never dropped silently
 */
async function readPage(tab, question) {
    let pageContent;
    try {
        pageContent = await browser.tabs.sendMessage(tab.id, { action: 'getPageContent' });
    } catch {
        throw new Error(question
            ? 'Nova can\'t read this page. Turn off "Include this page" to ask without it.'
            : 'Nova can\'t read this page. Safari blocks extensions on some pages.');
    }
    if (!pageContent || !pageContent.content) {
        throw new Error(question
            ? 'Nova found no text on this page. Turn off "Include this page" to ask without it.'
            : 'Could not extract page content');
    }
    // The page's own title: a browser may show an untitled page's full address as the tab's title
    return {
        title: pageContent.title ?? tab.title,
        url: tab.url,
        text: pageContent.content,
        ...(pageContent.metadata && { metadata: pageContent.metadata }),
        ...(pageContent.headings && { headings: pageContent.headings })
    };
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
    const includePage = updatePageChoice();
    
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
        
        const page = includePage ? await readPage(tabs[0], userQuery) : null;
        const response = await browser.runtime.sendMessage({ action: 'askAI', query: userQuery, page });
        
        if (!response || response.error) {
            throw new Error(response?.error || 'Could not get AI response');
        }
        const summaryOutput = response.answer || response.summary;
        if (!summaryOutput) {
            throw new Error('Could not get AI response');
        }
        
        displaySummary(summaryOutput, {
            title: tabs[0].title || 'Untitled',
            url: tabs[0].url || ''
        });
        
    } catch (error) {
        displayError(error.message);
    } finally {
        summarizeBtn.disabled = false;
        loadingState.style.display = 'none';
    }
}

/**
 * Generates a unique ID for a summary record in the popup.
 * @returns {string}
 */
function createPopupSummaryId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `summary-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Formats a URL into its hostname for display without throwing on invalid URLs.
 * @param {string} url - The URL string
 * @returns {string}
 */
function formatSummaryHost(url) {
    if (!url || typeof url !== 'string') {
        return '';
    }
    try {
        return new URL(url).hostname;
    } catch {
        return url;
    }
}

/**
 * Updates the Save Summary button state.
 * @param {boolean} isSaved - Whether the current summary is saved
 * @returns {void}
 */
function updateSaveSummaryButton(isSaved) {
    const saveSummaryBtn = document.getElementById('saveSummaryBtn');
    if (!saveSummaryBtn) {
        return;
    }
    const labelSpan = saveSummaryBtn.querySelector('span');
    if (labelSpan) {
        labelSpan.textContent = isSaved ? 'Saved' : 'Save Summary';
    } else {
        saveSummaryBtn.textContent = isSaved ? 'Saved' : 'Save Summary';
    }
    if (isSaved) {
        saveSummaryBtn.classList.add('saved');
    } else {
        saveSummaryBtn.classList.remove('saved');
    }
}

/**
 * Displays the summary in the UI
 * @param {string} summary - The summary text to display
 * @param {Object} [metadata] - Optional metadata for the summary
 * @returns {void}
 */
function displaySummary(summary, metadata = {}) {
    const summaryContainer = document.getElementById('summaryContainer');
    const summaryText = document.getElementById('summaryText');
    const summaryMeta = document.getElementById('summaryMeta');
    
    summaryText.innerHTML = renderMarkdown(summary);
    summaryContainer.style.display = 'block';

    const title = typeof metadata.title === 'string' && metadata.title.trim()
        ? metadata.title.trim()
        : (currentPageMetadata.title || 'Untitled');
    const url = typeof metadata.url === 'string' ? metadata.url : (currentPageMetadata.url || '');

    currentSummaryRecord = {
        id: typeof metadata.id === 'string' && metadata.id.trim() ? metadata.id.trim() : createPopupSummaryId(),
        url,
        title,
        summary,
        createdAt: typeof metadata.createdAt === 'string' && metadata.createdAt.trim()
            ? metadata.createdAt.trim()
            : new Date().toISOString()
    };
    summaryViewToken += 1;

    if (summaryMeta) {
        const host = formatSummaryHost(url);
        const reading = estimateReadingTime(summary);
        const parts = [title];
        if (host) parts.push(host);
        if (reading.label) parts.push(reading.label);
        const metaLabel = parts.join(' · ');
        summaryMeta.textContent = metaLabel;
        summaryMeta.style.display = metaLabel ? 'block' : 'none';
    }

    updateSaveSummaryButton(Boolean(metadata.isSaved));
}

function hideError() {
    const errorContainer = document.getElementById('errorContainer');
    if (errorContainer) {
        errorContainer.style.display = 'none';
    }
}

/**
 * Loads saved summaries from background storage and renders them.
 * @returns {Promise<Array>}
 */
async function loadSavedSummaries() {
    try {
        const response = await browser.runtime.sendMessage({ action: 'getSummaries' });
        if (!response || response.error) {
            throw new Error(response?.error || 'Could not load saved summaries');
        }
        const summaries = Array.isArray(response.summaries) ? response.summaries : [];
        savedSummariesCache = summaries;
        renderSavedSummaries(summaries);
        return summaries;
    } catch (error) {
        displayError(error?.message || 'Could not load saved summaries');
        savedSummariesCache = [];
        renderSavedSummaries([]);
        return [];
    }
}

/**
 * Renders the saved summaries list using safe DOM methods (textContent only).
 * @param {Array} summaries - Saved summary records
 * @returns {void}
 */
function renderSavedSummaries(summaries) {
    const listEl = document.getElementById('savedSummariesList');
    const emptyEl = document.getElementById('savedSummariesEmpty');
    const countEl = document.getElementById('savedSummariesCount');
    const searchWrapEl = document.getElementById('savedSummariesSearchWrap');
    const clearFilterBtn = document.getElementById('clearSummariesFilter');
    const exportBtn = document.getElementById('exportSummariesBtn');

    const allItems = Array.isArray(summaries) ? summaries.filter(item => item && typeof item === 'object') : [];
    const activeQuery = typeof summaryFilterQuery === 'string' ? summaryFilterQuery.trim() : '';
    const items = activeQuery ? filterSavedSummaries(allItems, activeQuery) : allItems;

    if (countEl) {
        countEl.textContent = activeQuery ? `${items.length} / ${allItems.length}` : String(allItems.length);
    }
    if (searchWrapEl) {
        searchWrapEl.style.display = allItems.length > 0 ? 'flex' : 'none';
    }
    if (clearFilterBtn) {
        clearFilterBtn.style.display = activeQuery ? 'flex' : 'none';
    }
    if (exportBtn) {
        exportBtn.style.display = items.length > 0 ? 'inline-flex' : 'none';
    }

    if (!listEl) {
        return;
    }

    listEl.textContent = '';

    if (items.length === 0) {
        listEl.style.display = 'none';
        if (emptyEl) {
            emptyEl.textContent = allItems.length > 0 && activeQuery
                ? 'No matching summaries.'
                : 'No saved summaries yet.';
            emptyEl.style.display = 'block';
        }
        return;
    }

    listEl.style.display = 'flex';
    if (emptyEl) {
        emptyEl.style.display = 'none';
    }

    const fragment = typeof document.createDocumentFragment === 'function'
        ? document.createDocumentFragment()
        : listEl;

    for (const item of items) {
        const li = document.createElement('li');
        li.className = 'saved-summary-item';

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'saved-summary-open';
        openBtn.addEventListener('click', () => reopenSavedSummary(item.id));

        const titleSpan = document.createElement('span');
        titleSpan.className = 'saved-summary-title';
        titleSpan.dir = 'auto';
        titleSpan.textContent = item.title || item.url || 'Untitled';

        const host = formatSummaryHost(item.url);
        const reading = estimateReadingTime(item.summary);
        const subMetaParts = [];
        if (host) subMetaParts.push(host);
        if (reading.label) subMetaParts.push(reading.label);

        const hostSpan = document.createElement('span');
        hostSpan.className = 'saved-summary-url';
        hostSpan.textContent = subMetaParts.join(' · ');

        openBtn.appendChild(titleSpan);
        if (hostSpan.textContent) {
            openBtn.appendChild(hostSpan);
        }

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'saved-summary-delete';
        deleteBtn.textContent = 'Delete';
        deleteBtn.setAttribute('aria-label', `Delete ${titleSpan.textContent}`);
        deleteBtn.addEventListener('click', () => deleteSavedSummary(item.id, deleteBtn));

        li.appendChild(openBtn);
        li.appendChild(deleteBtn);
        fragment.appendChild(li);
    }

    if (fragment !== listEl) {
        listEl.appendChild(fragment);
    }
}

/**
 * Saves the currently displayed summary to persistent extension storage.
 * @returns {Promise<void>}
 */
async function saveCurrentSummary() {
    if (isSavingSummary || !currentSummaryRecord || !currentSummaryRecord.summary) {
        return;
    }

    const saveSummaryBtn = document.getElementById('saveSummaryBtn');
    const recordToSave = { ...currentSummaryRecord };
    const requestToken = summaryViewToken;
    isSavingSummary = true;
    if (saveSummaryBtn) {
        saveSummaryBtn.disabled = true;
    }

    try {
        const response = await browser.runtime.sendMessage({
            action: 'saveSummary',
            summary: recordToSave
        });

        if (!response || response.error || !response.success) {
            throw new Error(response?.error || 'Could not save summary');
        }

        hideError();

        if (requestToken === summaryViewToken && currentSummaryRecord && currentSummaryRecord.id === recordToSave.id) {
            if (response.summary) {
                currentSummaryRecord = response.summary;
            }
            updateSaveSummaryButton(true);
        }

        if (Array.isArray(response.summaries)) {
            savedSummariesCache = response.summaries;
            renderSavedSummaries(response.summaries);
        } else {
            await loadSavedSummaries();
        }
    } catch (error) {
        displayError(error?.message || 'Could not save summary');
    } finally {
        isSavingSummary = false;
        if (saveSummaryBtn) {
            saveSummaryBtn.disabled = false;
        }
    }
}

/**
 * Reopens a saved summary by id into the summary viewer.
 * @param {string} id - Saved summary ID
 * @returns {Promise<Object|null>}
 */
async function reopenSavedSummary(id) {
    let items = savedSummariesCache;
    let target = items.find(item => item && item.id === id);

    if (!target) {
        items = await loadSavedSummaries();
        target = items.find(item => item && item.id === id);
    }

    if (!target) {
        displayError('Saved summary not found');
        return null;
    }

    const errorContainer = document.getElementById('errorContainer');
    if (errorContainer) {
        errorContainer.style.display = 'none';
    }

    displaySummary(target.summary, {
        id: target.id,
        title: target.title,
        url: target.url,
        createdAt: target.createdAt,
        isSaved: true
    });

    return target;
}

/**
 * Deletes a saved summary by id, refreshes the list and offers to undo it.
 * @param {string} id - Saved summary ID
 * @param {HTMLButtonElement} [triggerButton] - Optional delete button to disable while in flight
 * @returns {Promise<void>}
 */
async function deleteSavedSummary(id, triggerButton = null) {
    if (deletingSummaryIds.has(id)) {
        return;
    }

    deletingSummaryIds.add(id);
    if (triggerButton) {
        triggerButton.disabled = true;
    }

    const index = savedSummariesCache.findIndex(item => item?.id === id);
    const summary = savedSummariesCache[index];

    try {
        const response = await browser.runtime.sendMessage({
            action: 'deleteSummary',
            id
        });

        if (!response || response.error || !response.success) {
            throw new Error(response?.error || 'Could not delete summary');
        }

        hideError();

        if (Array.isArray(response.summaries)) {
            savedSummariesCache = response.summaries;
            renderSavedSummaries(response.summaries);
        } else {
            await loadSavedSummaries();
        }

        if (currentSummaryRecord && currentSummaryRecord.id === id) {
            updateSaveSummaryButton(false);
        }
        if (summary) {
            showToast(`Deleted ${summary.title}`, { undo: () => restoreSavedSummary(summary, index) });
        }
    } catch (error) {
        displayError(error?.message || 'Could not delete summary');
    } finally {
        deletingSummaryIds.delete(id);
        if (triggerButton) {
            triggerButton.disabled = false;
        }
    }
}

/**
 * Puts back a summary that was just deleted.
 * @param {Object} summary - The deleted summary
 * @param {number} index - Where it was in the list
 * @returns {Promise<HTMLElement|null>} The restored item's button
 */
async function restoreSavedSummary(summary, index) {
    const response = await browser.runtime.sendMessage({ action: 'restoreSummary', summary, index });
    if (!response?.success) {
        throw new Error(response?.error || 'Could not restore summary');
    }
    savedSummariesCache = response.summaries;
    renderSavedSummaries(response.summaries);
    if (currentSummaryRecord?.id === summary.id) {
        updateSaveSummaryButton(true);
    }
    return document.querySelectorAll('.saved-summary-open')[index] ?? null;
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
    if (!copyBtn) {
        return Promise.resolve();
    }

    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        displayError('Clipboard is unavailable');
        return Promise.resolve();
    }

    return navigator.clipboard.writeText(summaryText).then(() => {
        if (copyOriginalLabel === null) {
            copyOriginalLabel = copyBtn.querySelector('span')?.textContent || 'Copy';
        }
        const originalText = copyOriginalLabel;
        if (copyResetTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(copyResetTimer);
        }
        copyBtn.classList.add('copied');

        copyBtn.innerHTML = `
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
            </svg>
            <span>Copied!</span>
        `;

        copyResetTimer = setTimeout(() => {
            copyResetTimer = null;
            copyOriginalLabel = null;
            copyBtn.classList.remove('copied');
            copyBtn.innerHTML = `
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M8 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z"/>
                    <path d="M6 3a2 2 0 00-2 2v11a2 2 0 002 2h8a2 2 0 002-2V5a2 2 0 00-2-2 3 3 0 01-3 3H9a3 3 0 01-3-3z"/>
                </svg>
                <span></span>
            `;
            const restoredSpan = copyBtn.querySelector('span');
            if (restoredSpan) {
                restoredSpan.textContent = originalText;
            }
        }, 2000);
    }).catch(error => {
        displayError(error?.message || 'Could not copy summary');
    });
}

/**
 * Copies the current summary formatted as Markdown to the clipboard.
 * @returns {Promise<void>}
 */
function copySummaryAsMarkdown() {
    if (!currentSummaryRecord || !currentSummaryRecord.summary) {
        return Promise.resolve();
    }
    const markdownBtn = document.getElementById('copyMarkdownBtn');
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        displayError('Clipboard is unavailable');
        return Promise.resolve();
    }

    const markdown = formatSummaryMarkdown(currentSummaryRecord);
    return navigator.clipboard.writeText(markdown).then(() => {
        if (copyMarkdownResetTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(copyMarkdownResetTimer);
        }
        if (markdownBtn) {
            markdownBtn.classList.add('copied');
            const labelSpan = markdownBtn.querySelector('span');
            if (labelSpan) labelSpan.textContent = 'Copied!';
            else markdownBtn.textContent = 'Copied!';
        }
        announcePopupStatus('Copied summary as Markdown');
        copyMarkdownResetTimer = setTimeout(() => {
            copyMarkdownResetTimer = null;
            if (markdownBtn) {
                markdownBtn.classList.remove('copied');
                const labelSpan = markdownBtn.querySelector('span');
                if (labelSpan) labelSpan.textContent = 'Markdown';
                else markdownBtn.textContent = 'Markdown';
            }
        }, 2000);
    }).catch(error => {
        displayError(error?.message || 'Could not copy summary');
    });
}

/**
 * Exports currently visible (or all) saved summaries as Markdown to the clipboard.
 * @returns {Promise<void>}
 */
function exportSavedSummaries() {
    const visible = filterSavedSummaries(savedSummariesCache, summaryFilterQuery);
    const markdown = exportSummariesMarkdown(visible);
    if (!markdown) {
        return Promise.resolve();
    }
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        displayError('Clipboard is unavailable');
        return Promise.resolve();
    }

    const exportBtn = document.getElementById('exportSummariesBtn');
    return navigator.clipboard.writeText(markdown).then(() => {
        if (exportSummariesResetTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(exportSummariesResetTimer);
        }
        if (exportBtn) {
            exportBtn.classList.add('exported');
            const labelSpan = exportBtn.querySelector('span');
            if (labelSpan) labelSpan.textContent = 'Exported!';
            else exportBtn.textContent = 'Exported!';
        }
        announcePopupStatus(`Exported ${visible.length} ${visible.length === 1 ? 'summary' : 'summaries'} as Markdown`);
        exportSummariesResetTimer = setTimeout(() => {
            exportSummariesResetTimer = null;
            if (exportBtn) {
                exportBtn.classList.remove('exported');
                const labelSpan = exportBtn.querySelector('span');
                if (labelSpan) labelSpan.textContent = 'Export';
                else exportBtn.textContent = 'Export';
            }
        }, 2000);
    }).catch(error => {
        displayError(error?.message || 'Could not export summaries');
    });
}

/**
 * Shows the settings modal
 * @returns {void}
 */
function showSettings() {
    showSettingsProblem('');
    setConnectionStatus('', '');
    const providerSelect = document.getElementById('aiProvider');
    renderModelPresets(providerSelect?.value || activeProviderId);
    openDialog(document.getElementById('settingsModal'));
    checkNewTabPermission();
}

/**
 * Hides the settings modal
 * @returns {void}
 */
function hideSettings() {
    document.getElementById('settingsModal').close();
}

/**
 * Shows a problem inside the settings dialog, which covers the popup's own error message
 * @param {string} message - The problem, or empty to clear it
 * @returns {void}
 */
function showSettingsProblem(message) {
    document.getElementById('settingsMessage').textContent = message;
}

/**
 * Updates the inline provider connection-check status message.
 * @param {string} message
 * @param {'ok'|'error'|''} tone
 * @returns {void}
 */
function setConnectionStatus(message, tone = '') {
    const statusEl = document.getElementById('connectionStatus');
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.classList.remove('status-ok', 'status-error');
    if (tone === 'ok') statusEl.classList.add('status-ok');
    if (tone === 'error') statusEl.classList.add('status-error');
}

/**
 * Returns curated model presets for a provider id.
 * @param {string} providerId
 * @returns {Array<{id: string, label: string, description?: string, recommended?: boolean}>}
 */
function getPresetsForProvider(providerId) {
    const provider = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const source = (providerPresetsMap && Array.isArray(providerPresetsMap[provider]))
        ? providerPresetsMap[provider]
        : POPUP_MODEL_PRESETS[provider];
    return Array.isArray(source) ? source : [];
}

/**
 * Renders clickable curated model preset chips for the selected provider.
 * @param {string} providerId
 * @returns {void}
 */
function renderModelPresets(providerId) {
    const container = document.getElementById('modelPresets');
    if (!container || typeof document.createElement !== 'function') return;

    const provider = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const meta = POPUP_PROVIDERS[provider];
    const presets = getPresetsForProvider(provider);
    const modelInput = document.getElementById('providerModel');
    const currentModel = typeof modelInput?.value === 'string' ? modelInput.value.trim() : '';

    container.textContent = '';

    for (const preset of presets) {
        if (!preset || typeof preset.id !== 'string') continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'model-preset-chip';
        chip.textContent = preset.label || preset.id;
        const isSelected = currentModel
            ? currentModel === preset.id
            : Boolean(preset.id === meta.defaultModel || preset.recommended);
        chip.setAttribute('aria-pressed', String(isSelected));
        if (preset.description) {
            chip.title = `${preset.id} — ${preset.description}`;
        }
        chip.addEventListener('click', () => {
            if (modelInput) {
                modelInput.value = preset.id;
            }
            renderModelPresets(provider);
        });
        container.appendChild(chip);
    }
}

/**
 * Tests the currently entered or stored provider connection through background.js.
 * @returns {Promise<void>}
 */
async function testProviderConnection() {
    if (isTestingConnection) return;

    const testBtn = document.getElementById('testConnectionBtn');
    const providerSelect = document.getElementById('aiProvider');
    const apiKeyInput = document.getElementById('apiKey');
    const baseUrlInput = document.getElementById('providerBaseURL');
    const modelInput = document.getElementById('providerModel');

    const provider = typeof providerSelect?.value === 'string' && providerSelect.value
        ? providerSelect.value
        : activeProviderId;
    const providerName = POPUP_PROVIDERS[provider]?.name || 'Provider';
    const apiKey = typeof apiKeyInput?.value === 'string' ? apiKeyInput.value.trim() : '';
    const baseURL = typeof baseUrlInput?.value === 'string' ? baseUrlInput.value.trim() : '';
    const model = typeof modelInput?.value === 'string' ? modelInput.value.trim() : '';

    const request = { action: 'testProviderConnection', provider, baseURL, model };
    if (apiKey) {
        request.apiKey = apiKey;
    }

    isTestingConnection = true;
    if (testBtn) {
        testBtn.disabled = true;
        testBtn.textContent = 'Testing...';
    }
    setConnectionStatus(`Checking ${providerName} connection...`, '');

    try {
        const response = await browser.runtime.sendMessage(request);
        if (!response || !response.ok) {
            const errorMsg = response?.error || `Could not connect to ${providerName}`;
            setConnectionStatus(errorMsg, 'error');
            return;
        }
        const modelSuffix = response.model ? ` (${response.model})` : '';
        const latencySuffix = typeof response.latencyMs === 'number' ? ` in ${response.latencyMs}ms` : '';
        setConnectionStatus(`Connected to ${providerName}${modelSuffix}${latencySuffix}`, 'ok');
    } catch (error) {
        setConnectionStatus(error?.message || `Could not connect to ${providerName}`, 'error');
    } finally {
        isTestingConnection = false;
        if (testBtn) {
            testBtn.disabled = false;
            testBtn.textContent = 'Test Connection';
        }
    }
}

function updateProviderUI(providerId, hydrateFromCache = false) {
    const provider = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const meta = POPUP_PROVIDERS[provider];

    const labelEl = document.getElementById('apiKeyLabel');
    if (labelEl) {
        labelEl.textContent = `${meta.name} API Key`;
    }

    const apiKeyInput = document.getElementById('apiKey');
    if (apiKeyInput && meta.placeholder) {
        apiKeyInput.placeholder = meta.placeholder;
    }

    const baseUrlGroup = document.getElementById('customBaseUrlGroup');
    if (baseUrlGroup) {
        baseUrlGroup.style.display = provider === 'custom' ? 'block' : 'none';
    }

    const modelInput = document.getElementById('providerModel');
    if (modelInput) {
        modelInput.placeholder = meta.defaultModel || 'Enter model name';
    }

    const helpLink = document.getElementById('providerHelpLink');
    if (helpLink) {
        if (meta.signupURL) {
            helpLink.href = meta.signupURL;
            helpLink.textContent = `Get your ${meta.name} API key →`;
            helpLink.style.display = 'inline-block';
        } else {
            helpLink.style.display = 'none';
        }
    }

    if (hydrateFromCache) {
        const cached = cachedProviderConfigs[provider] || {};
        if (apiKeyInput) {
            apiKeyInput.value = typeof cached.apiKey === 'string' ? cached.apiKey : '';
        }
        const baseUrlInput = document.getElementById('providerBaseURL');
        if (baseUrlInput) {
            baseUrlInput.value = typeof cached.baseURL === 'string' ? cached.baseURL : '';
        }
        if (modelInput) {
            modelInput.value = typeof cached.model === 'string' ? cached.model : '';
        }
        setConnectionStatus('', '');
    }

    renderModelPresets(provider);
}

/**
 * Loads the API key (and provider configuration when available) from storage
 * @returns {Promise<void>}
 */
async function loadAPIKey() {
    try {
        const providerSelect = document.getElementById('aiProvider');
        if (providerSelect) {
            const configResp = await browser.runtime.sendMessage({ action: 'getProviderConfig' });
            if (configResp && typeof configResp.provider === 'string') {
                cachedProviderConfigs = configResp.providerConfigs && typeof configResp.providerConfigs === 'object'
                    ? configResp.providerConfigs
                    : {};
                if (configResp.presets && typeof configResp.presets === 'object') {
                    providerPresetsMap = configResp.presets;
                }
                const resolvedProvider = POPUP_PROVIDERS[configResp.provider] ? configResp.provider : 'perplexity';
                providerSelect.value = resolvedProvider;
                if (typeof configResp.apiKey === 'string' && configResp.apiKey.trim()) {
                    document.getElementById('apiKey').value = configResp.apiKey.trim();
                }
                const baseUrlInput = document.getElementById('providerBaseURL');
                if (baseUrlInput && typeof configResp.baseURL === 'string') {
                    baseUrlInput.value = configResp.baseURL;
                }
                const modelInput = document.getElementById('providerModel');
                if (modelInput && typeof configResp.model === 'string') {
                    modelInput.value = configResp.model;
                }
                updateProviderUI(resolvedProvider, false);
                updateActiveProviderBadge(resolvedProvider, configResp.model || '');
                return;
            }
        }

        const response = await browser.runtime.sendMessage({ action: 'getAPIKey' });
        if (response && typeof response.apiKey === 'string' && response.apiKey.trim()) {
            document.getElementById('apiKey').value = response.apiKey.trim();
        }
    } catch (error) {
        console.error('Error loading API key:', error);
    }
}

/**
 * Saves the API key to storage
 * @returns {Promise<void>}
 */
async function saveAPIKey() {
    const apiKeyInput = document.getElementById('apiKey');
    const apiKey = typeof apiKeyInput?.value === 'string' ? apiKeyInput.value.trim() : '';
    if (!apiKey) {
        showSettingsProblem('Please enter an API key');
        apiKeyInput?.focus();
        return;
    }

    const providerSelect = document.getElementById('aiProvider');
    const provider = typeof providerSelect?.value === 'string' && providerSelect.value
        ? providerSelect.value
        : 'perplexity';
    const baseUrlInput = document.getElementById('providerBaseURL');
    const baseURL = typeof baseUrlInput?.value === 'string' ? baseUrlInput.value.trim() : '';
    const modelInput = document.getElementById('providerModel');
    const model = typeof modelInput?.value === 'string' ? modelInput.value.trim() : '';

    const message = (provider === 'perplexity' && !baseURL && !model)
        ? { action: 'saveAPIKey', apiKey }
        : { action: 'saveAPIKey', apiKey, provider, baseURL, model };

    try {
        const response = await browser.runtime.sendMessage(message);

        if (!response || response.error || response.success === false) {
            throw new Error(response?.error || 'Could not save API key');
        }

        apiKeyInput.value = apiKey;
        cachedProviderConfigs[provider] = { apiKey, baseURL, model };
        updateActiveProviderBadge(provider, model);
        showSettingsProblem('');

        const saveBtn = document.getElementById('saveApiKey');
        if (saveKeyOriginalLabel === null) {
            saveKeyOriginalLabel = saveBtn.textContent;
        }
        const originalText = saveKeyOriginalLabel;
        if (saveKeyResetTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(saveKeyResetTimer);
        }
        saveBtn.textContent = 'Saved!';

        saveKeyResetTimer = setTimeout(() => {
            saveKeyResetTimer = null;
            saveKeyOriginalLabel = null;
            saveBtn.textContent = originalText;
        }, 2000);
    } catch (error) {
        showSettingsProblem(error?.message || 'Could not save API key');
    }
}

/**
 * Toggles the visibility of the API key input
 * @returns {void}
 */
function toggleAPIKeyVisibility() {
    const apiKeyInput = document.getElementById('apiKey');
    const toggleBtn = document.getElementById('toggleApiKey');
    toggleBtn.setAttribute('aria-pressed', String(apiKeyInput.type === 'password'));
    
    if (apiKeyInput.type === 'password') {
        apiKeyInput.type = 'text';
        toggleBtn.innerHTML = `
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.943 14.478 3 10 3a9.958 9.958 0 00-4.512 1.074l-1.78-1.781zm4.261 4.26l1.514 1.515a2.003 2.003 0 012.45 2.45l1.514 1.514a4 4 0 00-5.478-5.478z" clip-rule="evenodd"/>
                <path d="M12.454 16.697L9.75 13.992a4 4 0 01-3.742-3.741L2.335 6.578A9.98 9.98 0 00.458 10c1.274 4.057 5.065 7 9.542 7 .847 0 1.669-.105 2.454-.303z"/>
            </svg>
        `;
    } else {
        apiKeyInput.type = 'password';
        toggleBtn.innerHTML = `
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
                <path d="M10 12a2 2 0 100-4 2 2 0 000 4z"/>
                <path fill-rule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clip-rule="evenodd"/>
            </svg>
        `;
    }
}

/**
 * Clears the search history from storage, after asking
 * @returns {Promise<void>}
 */
async function clearSearchHistory() {
    const confirmed = await askForm({
        title: 'Clear search history?',
        message: "This can't be undone. Favorites, collections and saved summaries stay.",
        submitLabel: 'Clear History'
    });
    if (!confirmed) return;

    await browser.storage.local.remove(['searchHistory']);
    
    const clearBtn = document.getElementById('clearHistory');
    if (clearHistoryOriginalLabel === null) {
        clearHistoryOriginalLabel = clearBtn.textContent;
    }
    const originalText = clearHistoryOriginalLabel;
    if (clearHistoryResetTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(clearHistoryResetTimer);
    }
    clearBtn.textContent = 'Cleared!';
    
    clearHistoryResetTimer = setTimeout(() => {
        clearHistoryResetTimer = null;
        clearHistoryOriginalLabel = null;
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
 * Shows how to turn on the new tab page. Only Safari's own settings can do it.
 * @returns {void}
 */
function enableNewTab() {
    document.getElementById('newTabHelp').open = true;
}
