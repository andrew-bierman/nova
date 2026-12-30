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
let savedSummariesFilterQuery = '';
let summaryViewToken = 0;
/** Whether the person set "Include this page" themselves for the question being typed. */
let pageChoiceMade = false;
let isSavingSummary = false;
let isTestingConnection = false;
const deletingSummaryIds = new Set();
let copyResetTimer = null;
let copyOriginalLabel = null;
let copyMarkdownResetTimer = null;
let copyMarkdownOriginalLabel = null;
let saveKeyResetTimer = null;
let saveKeyOriginalLabel = null;
let clearHistoryResetTimer = null;
let clearHistoryOriginalLabel = null;
let cachedProviderConfigs = {};
let activeProviderId = 'perplexity';
let activeModelName = 'sonar';
let lastFocusedBeforeSettings = null;

const POPUP_PROVIDERS = {
    perplexity: { name: 'Perplexity', defaultModel: 'sonar', signupURL: 'https://www.perplexity.ai/settings/api', placeholder: 'pplx-...' },
    openai: { name: 'OpenAI', defaultModel: 'gpt-4o-mini', signupURL: 'https://platform.openai.com/api-keys', placeholder: 'sk-...' },
    anthropic: { name: 'Anthropic', defaultModel: 'claude-3-5-haiku-latest', signupURL: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-...' },
    google: { name: 'Google Gemini', defaultModel: 'gemini-2.5-flash', signupURL: 'https://aistudio.google.com/apikey', placeholder: 'AIza...' },
    openrouter: { name: 'OpenRouter', defaultModel: 'openai/gpt-4o-mini', signupURL: 'https://openrouter.ai/keys', placeholder: 'sk-or-...' },
    custom: { name: 'Custom (OpenAI-compatible)', defaultModel: '', signupURL: '', placeholder: 'Enter API key' }
};

const DEFAULT_MODEL_PRESETS = {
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
        { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', description: 'Fast and concise', recommended: true },
        { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet', description: 'High quality reasoning' },
        { id: 'claude-sonnet-4-0', label: 'Claude Sonnet 4', description: 'Balanced flagship model' }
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

let providerModelPresets = DEFAULT_MODEL_PRESETS;

const PAGE_RELATED_QUERY_PATTERN = /\b(this|page|article|site|webpage|here|above|below|summary|summarize|key points?|main topic|main idea|takeaways?|tldr|tl;dr|author)\b/i;

document.addEventListener('DOMContentLoaded', () => {
    initializePopup();
});

/**
 * Announces status changes to screen readers through the polite aria-live region.
 * @param {string} message
 * @returns {void}
 */
function announceStatus(message) {
    const region = document.getElementById('popupStatus');
    if (region) {
        region.textContent = message || '';
    }
}

/**
 * Returns curated model presets for the specified provider.
 * @param {string} providerId
 * @returns {Array<{id: string, label: string, description: string, recommended?: boolean}>}
 */
function getModelPresets(providerId) {
    const key = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const source = providerModelPresets && Array.isArray(providerModelPresets[key])
        ? providerModelPresets[key]
        : DEFAULT_MODEL_PRESETS[key];
    return Array.isArray(source) ? source : [];
}

/**
 * Computes word count and estimated reading time metadata for summary text.
 * @param {string} text
 * @returns {{wordCount: number, minutes: number, label: string}}
 */
function computeReadingStats(text) {
    if (typeof text !== 'string' || !text.trim()) {
        return { wordCount: 0, minutes: 0, label: '' };
    }
    const plain = text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[#*_`~>-]/g, ' ')
        .trim();
    const words = plain ? plain.split(/\s+/).filter(Boolean) : [];
    const wordCount = words.length;
    if (wordCount === 0) {
        return { wordCount: 0, minutes: 0, label: '' };
    }
    const minutes = Math.max(1, Math.ceil(wordCount / 200));
    const wordLabel = wordCount === 1 ? '1 word' : `${wordCount} words`;
    return {
        wordCount,
        minutes,
        label: `${wordLabel} · ${minutes} min read`
    };
}

/**
 * Formats a summary record as portable Markdown.
 * @param {{title?: string, url?: string, summary?: string, createdAt?: string}} record
 * @returns {string}
 */
function formatSummaryAsMarkdown(record) {
    if (!record || typeof record !== 'object' || typeof record.summary !== 'string' || !record.summary.trim()) {
        return '';
    }
    const title = (typeof record.title === 'string' && record.title.trim()) || 'Untitled Summary';
    const lines = [`# ${title}`, ''];
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    if (/^https?:\/\//i.test(url)) {
        lines.push(`- **Source:** ${url}`);
    }
    if (typeof record.createdAt === 'string' && record.createdAt.trim()) {
        lines.push(`- **Saved:** ${record.createdAt.trim()}`);
    }
    const stats = computeReadingStats(record.summary);
    if (stats.label) {
        lines.push(`- **Reading time:** ${stats.label}`);
    }
    lines.push('', '---', '', record.summary.trim(), '');
    return lines.join('\n');
}

/**
 * Formats a collection of saved summaries as a single Markdown document.
 * @param {Array<{title?: string, url?: string, summary?: string, createdAt?: string}>} summaries
 * @returns {string}
 */
function formatSummariesCollectionAsMarkdown(summaries) {
    const items = Array.isArray(summaries) ? summaries.filter(item => item && typeof item.summary === 'string' && item.summary.trim()) : [];
    if (items.length === 0) return '';
    const sections = items.map(item => formatSummaryAsMarkdown(item).trim());
    return `# Nova Saved Summaries\n\n${sections.join('\n\n---\n\n')}\n`;
}

/**
 * Builds a filesystem-safe `.md` filename from a title.
 * @param {string} title
 * @returns {string}
 */
function buildMarkdownFilename(title) {
    const base = typeof title === 'string'
        ? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
        : '';
    return `${base || 'nova-summary'}.md`;
}

/**
 * Filters saved summaries by case-insensitive substring across title, URL, and summary body.
 * @param {Array} summaries
 * @param {string} query
 * @returns {Array}
 */
function filterSavedSummaries(summaries, query) {
    const items = Array.isArray(summaries) ? summaries : [];
    const normalized = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (!normalized) return items;
    return items.filter(item => {
        if (!item || typeof item !== 'object') return false;
        const haystack = [item.title, item.url, item.summary]
            .filter(part => typeof part === 'string')
            .join('\n')
            .toLowerCase();
        return haystack.includes(normalized);
    });
}

/**
 * Updates the active provider/model badge in the popup header and the sharing note.
 * @param {string} providerId
 * @param {string} [modelName]
 * @returns {void}
 */
function updateActiveProviderBadge(providerId, modelName) {
    const key = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const meta = POPUP_PROVIDERS[key];
    const effectiveModel = (typeof modelName === 'string' && modelName.trim())
        ? modelName.trim()
        : meta.defaultModel;

    activeProviderId = key;
    activeModelName = effectiveModel;

    const label = effectiveModel ? `${meta.name} · ${effectiveModel}` : meta.name;
    const badge = document.getElementById('providerBadge');
    const badgeText = document.getElementById('providerBadgeText');
    if (badgeText) {
        badgeText.textContent = label;
    } else if (badge) {
        badge.textContent = label;
    }
    if (badge) {
        badge.setAttribute('aria-label', `Active AI provider: ${label}`);
    }

    updatePageChoice();
}

/**
 * Renders interactive model preset chips for the selected provider in settings.
 * @param {string} providerId
 * @param {string} [selectedModel]
 * @returns {void}
 */
function renderModelPresets(providerId, selectedModel = '') {
    const container = document.getElementById('modelPresetsGroup');
    if (!container || typeof document.createElement !== 'function') {
        return;
    }

    const key = POPUP_PROVIDERS[providerId] ? providerId : 'perplexity';
    const meta = POPUP_PROVIDERS[key];
    const presets = getModelPresets(key);
    const activeValue = (typeof selectedModel === 'string' && selectedModel.trim())
        ? selectedModel.trim()
        : meta.defaultModel;

    container.textContent = '';
    for (const preset of presets) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isActive = preset.id === activeValue;
        chip.className = isActive ? 'model-preset-chip active' : 'model-preset-chip';
        chip.textContent = preset.label;
        chip.setAttribute('aria-pressed', String(isActive));
        chip.setAttribute('aria-label', `Use model ${preset.label} (${preset.id})`);
        chip.setAttribute('data-model-id', preset.id);
        chip.title = `${preset.id} — ${preset.description}`;
        chip.addEventListener('click', () => {
            const modelInput = document.getElementById('providerModel');
            if (modelInput) {
                modelInput.value = preset.id;
            }
            renderModelPresets(key, preset.id);
            announceStatus(`Selected model ${preset.label}`);
        });
        container.appendChild(chip);
    }
}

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
 * Checks whether the settings dialog is currently open.
 * @returns {boolean}
 */
function isSettingsOpen() {
    const modal = document.getElementById('settingsModal');
    if (!modal) return false;
    return Boolean(modal.open || modal.style?.display === 'block');
}

/**
 * Global keyboard shortcuts for the popup:
 * - Cmd/Ctrl+Enter triggers summarize/ask when settings is closed
 * - Escape closes settings and restores focus to the trigger control
 * @param {KeyboardEvent} event
 * @returns {void}
 */
function handlePopupKeydown(event) {
    if (!event) return;

    if (event.key === 'Escape' && isSettingsOpen()) {
        event.preventDefault?.();
        hideSettings();
        return;
    }

    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isSettingsOpen()) {
        const summarizeBtn = document.getElementById('summarizeBtn');
        if (summarizeBtn && !summarizeBtn.disabled) {
            event.preventDefault?.();
            summarizePage();
        }
    }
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
            updatePageChoice();
        });
    }
    document.getElementById('includePage').addEventListener('change', () => {
        pageChoiceMade = true;
        updatePageChoice();
    });
    updatePageChoice();
    document.getElementById('settingsBtn').addEventListener('click', showSettings);
    const providerBadge = document.getElementById('providerBadge');
    if (providerBadge) {
        providerBadge.addEventListener('click', showSettings);
    }
    document.getElementById('closeSettings').addEventListener('click', hideSettings);
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal && typeof settingsModal.addEventListener === 'function') {
        settingsModal.addEventListener('close', restoreFocusAfterSettings);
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
    const modelInput = document.getElementById('providerModel');
    if (modelInput) {
        modelInput.addEventListener('input', () => {
            const selectedProvider = providerSelect?.value || activeProviderId;
            renderModelPresets(selectedProvider, modelInput.value);
        });
    }
    document.getElementById('clearHistory').addEventListener('click', clearSearchHistory);
    document.getElementById('copyBtn').addEventListener('click', copySummary);
    const copyMarkdownBtn = document.getElementById('copyMarkdownBtn');
    if (copyMarkdownBtn) {
        copyMarkdownBtn.addEventListener('click', copySummaryAsMarkdown);
    }
    const exportMarkdownBtn = document.getElementById('exportMarkdownBtn');
    if (exportMarkdownBtn) {
        exportMarkdownBtn.addEventListener('click', () => exportSummaryMarkdown(currentSummaryRecord));
    }
    const exportAllBtn = document.getElementById('exportAllSummariesBtn');
    if (exportAllBtn) {
        exportAllBtn.addEventListener('click', exportAllSummariesMarkdown);
    }
    const searchInput = document.getElementById('savedSummariesSearch');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            savedSummariesFilterQuery = e.target.value || '';
            renderSavedSummaries(savedSummariesCache);
        });
    }
    const saveSummaryBtn = document.getElementById('saveSummaryBtn');
    if (saveSummaryBtn) {
        saveSummaryBtn.addEventListener('click', saveCurrentSummary);
    }
    document.getElementById('enableNewTab').addEventListener('click', enableNewTab);
    document.addEventListener('keydown', handlePopupKeydown);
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
    const questionEl = document.getElementById('aiQuery');
    const includePage = document.getElementById('includePage');
    const includePageControl = document.getElementById('includePageControl');
    const sharingNote = document.getElementById('sharingNote');
    const question = questionEl ? questionEl.value.trim() : '';
    if (!question) {
        pageChoiceMade = false;
    }
    if (!pageChoiceMade && includePage) {
        includePage.checked = PAGE_RELATED_QUERY_PATTERN.test(question);
    }

    const sharesPage = !question || Boolean(includePage?.checked);
    const providerName = POPUP_PROVIDERS[activeProviderId]?.name || 'Perplexity';
    if (includePageControl) {
        includePageControl.style.display = question ? 'flex' : 'none';
    }
    if (sharingNote) {
        sharingNote.textContent = sharesPage
            ? `Sends this page's title, address and text to ${providerName}.`
            : `Sends only your question to ${providerName}.`;
    }
    return sharesPage;
}

/**
 * Reads the active page through the content script.
 * @param {Tab} tab - The active tab
 * @param {string} question - The question being asked, or empty for a summary
 * @returns {Promise<{title: string, url: string, text: string}>}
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
    return { title: pageContent.title ?? tab.title, url: tab.url, text: pageContent.content };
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
    announceStatus(userQuery ? 'Processing your question' : 'Summarizing page');
    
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
        announceStatus(userQuery ? 'Answer ready' : 'Summary ready');
        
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
        const reading = computeReadingStats(summary);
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
    const filterWrap = document.getElementById('savedSummariesFilterWrap');
    const exportAllBtn = document.getElementById('exportAllSummariesBtn');
    const allItems = Array.isArray(summaries) ? summaries : [];
    const filterQuery = savedSummariesFilterQuery.trim();
    const items = filterSavedSummaries(allItems, filterQuery);

    if (countEl) {
        countEl.textContent = filterQuery
            ? `${items.length} / ${allItems.length}`
            : String(allItems.length);
    }
    if (filterWrap) {
        filterWrap.style.display = allItems.length > 0 ? 'block' : 'none';
    }
    if (exportAllBtn) {
        exportAllBtn.style.display = allItems.length > 0 ? 'inline-block' : 'none';
    }

    if (!listEl) {
        return;
    }

    listEl.textContent = '';

    if (items.length === 0) {
        listEl.style.display = 'none';
        if (emptyEl) {
            emptyEl.textContent = filterQuery
                ? `No saved summaries match "${filterQuery}".`
                : 'No saved summaries yet.';
            emptyEl.style.display = 'block';
        }
        return;
    }

    listEl.style.display = 'flex';
    if (emptyEl) {
        emptyEl.style.display = 'none';
    }

    for (const item of items) {
        if (!item || typeof item !== 'object') {
            continue;
        }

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

        const hostSpan = document.createElement('span');
        hostSpan.className = 'saved-summary-url';
        hostSpan.textContent = formatSummaryHost(item.url);

        const reading = computeReadingStats(item.summary);
        const readingSpan = document.createElement('span');
        readingSpan.className = 'saved-summary-reading-time';
        readingSpan.textContent = reading.label;

        openBtn.appendChild(titleSpan);
        if (hostSpan.textContent) {
            openBtn.appendChild(hostSpan);
        }
        if (readingSpan.textContent) {
            openBtn.appendChild(readingSpan);
        }

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'saved-summary-delete';
        deleteBtn.textContent = 'Delete';
        deleteBtn.setAttribute('aria-label', `Delete ${titleSpan.textContent}`);
        deleteBtn.addEventListener('click', () => deleteSavedSummary(item.id, deleteBtn));

        li.appendChild(openBtn);
        li.appendChild(deleteBtn);
        listEl.appendChild(li);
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
        announceStatus(`Saved summary for ${recordToSave.title}`);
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
    announceStatus(`Opened saved summary for ${target.title}`);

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
    return document.querySelectorAll?.('.saved-summary-open')?.[index] ?? null;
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
 * @returns {Promise<void>}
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
        announceStatus('Summary copied to clipboard');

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
    const markdown = formatSummaryAsMarkdown(currentSummaryRecord);
    if (!markdown) {
        displayError('No summary available to copy');
        return Promise.resolve();
    }
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        displayError('Clipboard is unavailable');
        return Promise.resolve();
    }

    const btn = document.getElementById('copyMarkdownBtn');
    return navigator.clipboard.writeText(markdown).then(() => {
        announceStatus('Summary copied as Markdown');
        if (!btn) return;
        const labelEl = btn.querySelector('span') || btn;
        if (copyMarkdownOriginalLabel === null) {
            copyMarkdownOriginalLabel = labelEl.textContent || 'Copy MD';
        }
        const originalText = copyMarkdownOriginalLabel;
        if (copyMarkdownResetTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(copyMarkdownResetTimer);
        }
        btn.classList.add('copied');
        labelEl.textContent = 'Copied MD!';
        copyMarkdownResetTimer = setTimeout(() => {
            copyMarkdownResetTimer = null;
            copyMarkdownOriginalLabel = null;
            btn.classList.remove('copied');
            labelEl.textContent = originalText;
        }, 2000);
    }).catch(error => {
        displayError(error?.message || 'Could not copy Markdown');
    });
}

/**
 * Downloads Markdown text as a `.md` file.
 * @param {string} markdown
 * @param {string} filename
 * @returns {boolean}
 */
function downloadMarkdownFile(markdown, filename) {
    if (!markdown) return false;
    if (typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function' || typeof document.createElement !== 'function') {
        displayError('Markdown export is unavailable');
        return false;
    }

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    try {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        link.style.display = 'none';
        document.body?.appendChild?.(link);
        link.click?.();
        link.remove?.();
        return true;
    } finally {
        URL.revokeObjectURL?.(objectUrl);
    }
}

/**
 * Exports a single summary record as a Markdown file.
 * @param {Object} [record]
 * @returns {boolean}
 */
function exportSummaryMarkdown(record = currentSummaryRecord) {
    const markdown = formatSummaryAsMarkdown(record);
    if (!markdown) {
        displayError('No summary available to export');
        return false;
    }
    const filename = buildMarkdownFilename(record?.title);
    const ok = downloadMarkdownFile(markdown, filename);
    if (ok) {
        announceStatus(`Exported ${filename}`);
    }
    return ok;
}

/**
 * Exports all currently visible (or saved) summaries as one Markdown file.
 * @returns {boolean}
 */
function exportAllSummariesMarkdown() {
    const visible = filterSavedSummaries(savedSummariesCache, savedSummariesFilterQuery);
    const markdown = formatSummariesCollectionAsMarkdown(visible);
    if (!markdown) {
        displayError('No saved summaries available to export');
        return false;
    }
    const filename = 'nova-saved-summaries.md';
    const ok = downloadMarkdownFile(markdown, filename);
    if (ok) {
        announceStatus(`Exported ${visible.length} saved summaries`);
    }
    return ok;
}

/**
 * Restores focus back to the element that opened settings when the dialog closes.
 * @returns {void}
 */
function restoreFocusAfterSettings() {
    const target = lastFocusedBeforeSettings || document.getElementById('settingsBtn');
    lastFocusedBeforeSettings = null;
    if (target && typeof target.focus === 'function') {
        target.focus();
    }
}

/**
 * Shows the settings modal
 * @returns {void}
 */
function showSettings() {
    lastFocusedBeforeSettings = (document.activeElement && document.activeElement !== document.body)
        ? document.activeElement
        : document.getElementById('settingsBtn');
    showSettingsProblem('');
    showConnectionStatus('', '');
    const providerSelect = document.getElementById('aiProvider');
    const modelInput = document.getElementById('providerModel');
    renderModelPresets(providerSelect?.value || activeProviderId, modelInput?.value || activeModelName);
    openDialog(document.getElementById('settingsModal'));
    checkNewTabPermission();
}

/**
 * Hides the settings modal and restores focus.
 * @returns {void}
 */
function hideSettings() {
    const modal = document.getElementById('settingsModal');
    if (modal && typeof modal.close === 'function') {
        modal.close();
    } else if (modal && modal.style) {
        modal.style.display = 'none';
    }
    restoreFocusAfterSettings();
}

/**
 * Shows a problem inside the settings dialog, which covers the popup's own error message
 * @param {string} message - The problem, or empty to clear it
 * @returns {void}
 */
function showSettingsProblem(message) {
    const el = document.getElementById('settingsMessage');
    if (el) {
        el.textContent = message;
    }
}

/**
 * Updates the inline provider connection status message with accessible styling.
 * @param {string} message
 * @param {''|'success'|'error'} state
 * @returns {void}
 */
function showConnectionStatus(message, state = '') {
    const statusEl = document.getElementById('connectionStatus');
    if (!statusEl) return;
    statusEl.textContent = message || '';
    statusEl.className = state ? `connection-status ${state}` : 'connection-status';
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
        showConnectionStatus('', '');
    }

    renderModelPresets(provider, modelInput?.value || '');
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
                if (configResp.presets && typeof configResp.presets === 'object') {
                    providerModelPresets = configResp.presets;
                }
                cachedProviderConfigs = configResp.providerConfigs && typeof configResp.providerConfigs === 'object'
                    ? configResp.providerConfigs
                    : {};
                const selectedProvider = POPUP_PROVIDERS[configResp.provider] ? configResp.provider : 'perplexity';
                providerSelect.value = selectedProvider;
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
                updateProviderUI(selectedProvider, false);
                updateActiveProviderBadge(selectedProvider, configResp.model);
                return;
            }
        }

        const response = await browser.runtime.sendMessage({ action: 'getAPIKey' });
        if (response && typeof response.apiKey === 'string' && response.apiKey.trim()) {
            document.getElementById('apiKey').value = response.apiKey.trim();
        }
        updateActiveProviderBadge(activeProviderId, activeModelName);
    } catch (error) {
        console.error('Error loading API key:', error);
    }
}

/**
 * Tests the currently entered provider configuration without overwriting stored keys.
 * @returns {Promise<void>}
 */
async function testProviderConnection() {
    if (isTestingConnection) return;

    const apiKeyInput = document.getElementById('apiKey');
    const apiKey = typeof apiKeyInput?.value === 'string' ? apiKeyInput.value.trim() : '';
    const providerSelect = document.getElementById('aiProvider');
    const provider = typeof providerSelect?.value === 'string' && providerSelect.value
        ? providerSelect.value
        : activeProviderId;
    const baseUrlInput = document.getElementById('providerBaseURL');
    const baseURL = typeof baseUrlInput?.value === 'string' ? baseUrlInput.value.trim() : '';
    const modelInput = document.getElementById('providerModel');
    const model = typeof modelInput?.value === 'string' ? modelInput.value.trim() : '';

    if (!apiKey) {
        showConnectionStatus('Please enter an API key before testing connection', 'error');
        apiKeyInput?.focus?.();
        return;
    }

    const testBtn = document.getElementById('testConnectionBtn');
    isTestingConnection = true;
    if (testBtn) {
        testBtn.disabled = true;
        testBtn.textContent = 'Testing...';
    }
    showSettingsProblem('');
    showConnectionStatus('Checking connection...', '');

    try {
        const response = await browser.runtime.sendMessage({
            action: 'testProviderConnection',
            provider,
            apiKey,
            baseURL,
            model
        });

        if (!response || (!response.ok && !response.success) || response.error) {
            throw new Error(response?.error || 'Connection check failed');
        }

        const meta = POPUP_PROVIDERS[response.provider || provider] || POPUP_PROVIDERS.perplexity;
        const resolvedModel = response.model || model || meta.defaultModel;
        const latencySuffix = typeof response.latencyMs === 'number' ? ` · ${response.latencyMs}ms` : '';
        const statusMsg = `Connected to ${meta.name} (${resolvedModel})${latencySuffix}`;
        showConnectionStatus(statusMsg, 'success');
        announceStatus(statusMsg);
    } catch (error) {
        const errMsg = error?.message || 'Connection check failed';
        showConnectionStatus(errMsg, 'error');
        announceStatus(`Connection failed: ${errMsg}`);
    } finally {
        isTestingConnection = false;
        if (testBtn) {
            testBtn.disabled = false;
            testBtn.textContent = 'Test Connection';
        }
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
        announceStatus(`Saved settings for ${POPUP_PROVIDERS[provider]?.name || provider}`);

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
    announceStatus('Search history cleared');
    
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
