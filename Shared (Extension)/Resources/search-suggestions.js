// Suggestions for the new tab's search box, ranked on the device from what Nova already
// stores. Nothing typed here is sent anywhere until the person searches.

import { isSafeHttpUrl } from './nova-shared.js';

const MAX_SUGGESTIONS = 6;
/** Shorter words have too many neighbors one letter away. */
const MIN_TYPO_LENGTH = 4;

/**
 * @typedef {Object} Suggestion
 * @property {'search'|'site'} type - Whether choosing it searches or opens a page
 * @property {string} title
 * @property {string} detail - Where it comes from
 * @property {string} [url]
 */

/** Lowercases, drops accents and turns punctuation into single spaces. */
function fold(text) {
    return String(text ?? '')
        .normalize('NFKD')
        .replace(/\p{M}+/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

function hostOf(url) {
    return new URL(url).hostname.replace(/^www\./, '');
}

/** The same page saved with and without a fragment or final slash is one suggestion. */
function pageKey(url) {
    const page = new URL(url);
    page.hash = '';
    return page.href.replace(/\/$/, '');
}

const listOf = value => (Array.isArray(value) ? value.filter(Boolean) : []);

/**
 * Prepares stored data for ranking, so that each keystroke only compares strings.
 * @param {Object} data - Lists as they are in storage; missing or damaged ones are skipped
 * @returns {Array<Object>}
 */
export function buildSuggestionIndex({ searchHistory, collections, favorites, frequentlyVisited, savedSummaries } = {}) {
    const entries = new Map();

    const add = (key, { type, title, detail, url, host = '', body = '', boost }) => {
        const known = entries.get(key);
        if (known) {
            known.boost += boost;
            known.body += ` ${fold(body)}`;
            return;
        }
        const name = fold(title);
        const words = `${name} ${fold(host)}`.trim();
        if (!words) return;
        entries.set(key, {
            suggestion: { type, title, detail, ...(url && { url }) },
            name,
            words: words.split(' '),
            body: ` ${fold(body)}`,
            boost
        });
    };

    const addSearch = (text, detail, boost) => {
        if (typeof text === 'string' && text.trim()) {
            add(`search ${text.trim().toLowerCase()}`, { type: 'search', title: text.trim(), detail, boost });
        }
    };
    const addPage = (page, detail, boost, body) => {
        if (!isSafeHttpUrl(page.url)) return;
        const url = page.url.trim();
        const host = hostOf(url);
        add(`page ${pageKey(url)}`, {
            type: 'site', title: String(page.title || '').trim() || host, detail: `${detail} · ${host}`, url, host, body, boost
        });
    };

    const history = listOf(searchHistory);
    history.forEach((text, index) => addSearch(text, 'Recent search', 2 * (1 - index / history.length)));
    for (const collection of listOf(collections)) {
        for (const query of listOf(collection.queries)) {
            addSearch(query.text, `Saved in ${collection.name}`, 1);
        }
    }
    for (const site of listOf(favorites)) addPage(site, 'Favorite', 1);
    for (const site of listOf(frequentlyVisited)) {
        addPage(site, 'Visited', Math.min(3, Math.log2(1 + (Number(site.visits) || 0))));
    }
    for (const saved of listOf(savedSummaries)) addPage(saved, 'Saved summary', 0, saved.summary);

    return [...entries.values()];
}

/**
 * Whether `typed` starts `word` once a single wrong, missing, extra or swapped letter is
 * forgiven. The first letter has to be right.
 */
function startsWithTypo(word, typed) {
    let at = 0;
    while (at < typed.length && typed[at] === word[at]) at += 1;
    if (at === typed.length) return true;
    if (at === 0) return false;
    return word.startsWith(typed.slice(at + 1), at + 1) // wrong letter
        || word.startsWith(typed.slice(at + 1), at) // extra letter
        || word.startsWith(typed.slice(at), at + 1) // missing letter
        || (typed[at] === word[at + 1] && typed[at + 1] === word[at]
            && word.startsWith(typed.slice(at + 2), at + 2)); // swapped letters
}

/** How well one typed word matches an entry, or 0 when it does not. */
function scoreTerm(entry, term, allowTypos) {
    let best = 0;
    for (const word of entry.words) {
        if (word === term) return 10;
        if (word.startsWith(term)) best = Math.max(best, 8);
        // One letter is somewhere in almost every word
        else if (term.length > 1 && word.includes(term)) best = Math.max(best, 4);
        else if (allowTypos && term.length >= MIN_TYPO_LENGTH && startsWithTypo(word, term)) best = Math.max(best, 3);
    }
    if (!best && term.length > 1 && entry.body.includes(` ${term}`)) return 2;
    return best;
}

/**
 * Ranks entries by how well they match, then by how recent or how often used they are.
 * Every typed word has to match. Misspellings count only when nothing matches as typed.
 * @param {Array<Object>} index - From buildSuggestionIndex
 * @param {string} query
 * @param {number} [limit]
 * @returns {Suggestion[]} Best first
 */
export function rankSuggestions(index, query, limit = MAX_SUGGESTIONS) {
    const typed = fold(query);
    if (!typed) return [];
    const terms = typed.split(' ');

    const rank = allowTypos => {
        const matches = [];
        for (const entry of index) {
            // Searching for the typed text is what Enter already does
            if (entry.suggestion.type === 'search' && entry.name === typed) continue;
            let total = 0;
            const matched = terms.every(term => {
                const score = scoreTerm(entry, term, allowTypos);
                total += score;
                return score > 0;
            });
            if (!matched) continue;
            const phrase = entry.name.startsWith(typed) ? 6 : (entry.name.includes(typed) ? 2 : 0);
            matches.push({ entry, score: total / terms.length + phrase + entry.boost });
        }
        return matches.sort((a, b) => b.score - a.score);
    };

    let matches = rank(false);
    if (matches.length === 0) matches = rank(true);
    return matches.slice(0, limit).map(match => match.entry.suggestion);
}

/**
 * The list under the search box. Focus stays in the box, as in the ARIA combobox pattern:
 * arrow keys move through the list, Enter chooses, and Esc closes it.
 */
export class SuggestionList {
    /**
     * @param {HTMLInputElement} input
     * @param {HTMLElement} list - An empty role="listbox" element
     * @param {(suggestion: Suggestion) => void} onChoose
     */
    constructor(input, list, onChoose) {
        this.input = input;
        this.list = list;
        this.onChoose = onChoose;
        /** @type {Suggestion[]} */
        this.suggestions = [];
        this.options = [];
        this.active = -1;

        input.addEventListener('keydown', event => this.handleKeydown(event));
        input.addEventListener('blur', () => this.close());
        // Pressing on the list would take focus from the box and close the list before the click
        list.addEventListener('mousedown', event => event.preventDefault());
    }

    get isOpen() {
        return this.suggestions.length > 0;
    }

    /** @param {Suggestion[]} suggestions - Closes the list when empty */
    show(suggestions) {
        this.suggestions = suggestions;
        this.list.innerHTML = '';
        this.options = suggestions.map((suggestion, index) => {
            const option = document.createElement('li');
            option.id = `searchSuggestion-${index}`;
            option.className = 'search-suggestion';
            option.setAttribute('role', 'option');
            const title = document.createElement('span');
            title.className = 'search-suggestion-title';
            title.dir = 'auto';
            title.textContent = suggestion.title;
            const detail = document.createElement('span');
            detail.className = 'search-suggestion-detail';
            detail.dir = 'auto';
            detail.textContent = suggestion.detail;
            option.appendChild(title);
            option.appendChild(detail);
            option.addEventListener('click', () => this.choose(index));
            this.list.appendChild(option);
            return option;
        });
        this.list.hidden = !this.isOpen;
        this.input.setAttribute('aria-expanded', String(this.isOpen));
        this.setActive(-1);
    }

    close() {
        if (this.isOpen) this.show([]);
    }

    /** @param {number} index - The highlighted suggestion, or -1 for the typed text */
    setActive(index) {
        this.active = index;
        this.options.forEach((option, at) => option.setAttribute('aria-selected', String(at === index)));
        if (index < 0) this.input.removeAttribute('aria-activedescendant');
        else this.input.setAttribute('aria-activedescendant', this.options[index].id);
    }

    choose(index) {
        const suggestion = this.suggestions[index];
        this.close();
        this.onChoose(suggestion);
    }

    handleKeydown(event) {
        // While composing, these keys belong to the input method
        if (!this.isOpen || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            // The typed text is one stop on the way round
            const stops = this.suggestions.length + 1;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            this.setActive((this.active + 1 + step + stops) % stops - 1);
        } else if (event.key === 'Enter' && this.active >= 0) {
            this.choose(this.active);
        } else if (event.key === 'Escape') {
            // The page's own Esc handler would also clear the box or stop an answer
            event.stopPropagation();
            this.close();
        } else {
            return;
        }
        event.preventDefault();
    }
}
