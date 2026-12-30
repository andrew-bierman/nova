// Backs up, restores and erases what Nova keeps in `browser.storage.local`.
// Nothing here touches `browser` on its own: callers pass in the storage they want used.

import { isSafeHttpUrl } from './nova-shared.js';

export const BACKUP_FORMAT = 'nova-backup';
export const BACKUP_VERSION = 1;

/** The lists a backup holds, in the order the page shows them. */
const LIST_KEYS = ['favorites', 'collections', 'frequentlyVisited', 'searchHistory', 'savedSummaries'];

/**
 * Everything a backup may hold. API keys live in `storage.session` under other names, so they
 * can't reach a backup file as long as only these keys are read and written.
 */
export const BACKUP_KEYS = [...LIST_KEYS, 'searchMode'];

const SEARCH_MODES = ['smart', 'ai', 'web'];
const DEFAULT_SEARCH_MODE = 'smart';

/** The same limits the new tab page and background.js apply when they save. */
export const MAX_SUMMARIES = 100;
export const MAX_VISITED = 20;
export const MAX_HISTORY = 10;

/** storage.local holds about 10 MB, so a larger file can't be a backup of it. */
export const MAX_BACKUP_CHARACTERS = 10_000_000;

const MAX_LENGTH = { title: 500, name: 200, icon: 32, url: 8192, query: 10_000, summary: 200_000, id: 200 };

/** The latest time a Date can hold. Ids come from the clock, and above this they lose precision. */
const MAX_ID = 8.64e15;

/**
 * @typedef {Object} NovaData
 * @property {Object[]} favorites
 * @property {Object[]} collections
 * @property {Object[]} frequentlyVisited
 * @property {string[]} searchHistory
 * @property {Object[]} savedSummaries
 * @property {'smart'|'ai'|'web'} [searchMode]
 */

function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toList(value) {
    return Array.isArray(value) ? value : [];
}

/** Trimmed text of at most `limit` characters. Anything but text or a number becomes ''. */
function toText(value, limit) {
    if (typeof value !== 'string' && !Number.isFinite(value)) return '';
    const text = String(value).trim();
    // Don't leave half of an emoji where the text is cut
    return text.length > limit ? text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') : text;
}

/** A web address, or '' for anything else. A cut address leads somewhere else, so long ones go too. */
function toUrl(value) {
    if (!isSafeHttpUrl(value)) return '';
    const url = value.trim();
    return url.length > MAX_LENGTH.url ? '' : url;
}

function toTimestamp(value, fallback) {
    if (typeof value !== 'string' && typeof value !== 'number') return fallback;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

/** Addresses that differ only in how they are written, such as a final slash, are the same. */
function urlKey(url) {
    return new URL(url).href;
}

function newestFirst(field) {
    return (a, b) => b[field].localeCompare(a[field]);
}

/** Gives a new id to each record whose id is missing, invalid or already used earlier in the list. */
function withUniqueIds(records) {
    const isValid = id => Number.isInteger(id) && id > 0 && id <= MAX_ID;
    let highest = records.reduce((max, { id }) => (isValid(id) ? Math.max(max, id) : max), 0);
    const used = new Set();
    return records.map(record => {
        const id = isValid(record.id) && !used.has(record.id) ? record.id : ++highest;
        used.add(id);
        return { ...record, id };
    });
}

function cleanFavorite(input) {
    const url = isRecord(input) ? toUrl(input.url) : '';
    if (!url) return null;
    const favorite = { id: input.id, title: toText(input.title, MAX_LENGTH.title) || new URL(url).hostname, url };
    const icon = toText(input.icon, MAX_LENGTH.icon);
    const addedAt = toTimestamp(input.addedAt, '');
    if (icon) favorite.icon = icon;
    if (addedAt) favorite.addedAt = addedAt;
    return favorite;
}

function cleanCollection(input, fallbackDate) {
    if (!isRecord(input)) return null;
    const queries = toList(input.queries)
        .filter(isRecord)
        .map(query => ({
            text: toText(query.text, MAX_LENGTH.query),
            timestamp: toTimestamp(query.timestamp, fallbackDate)
        }))
        .filter(query => query.text);
    const name = toText(input.name, MAX_LENGTH.name);
    if (!name && queries.length === 0) return null;

    const collection = {
        id: input.id,
        name: name || 'Untitled',
        icon: toText(input.icon, MAX_LENGTH.icon) || '📁',
        count: queries.length,
        queries
    };
    const createdAt = toTimestamp(input.createdAt, '');
    if (createdAt) collection.createdAt = createdAt;
    return collection;
}

function cleanVisit(input, fallbackDate) {
    const url = isRecord(input) ? toUrl(input.url) : '';
    if (!url) return null;
    const lastVisit = toTimestamp(input.lastVisit, fallbackDate);
    return {
        url,
        title: toText(input.title, MAX_LENGTH.title) || new URL(url).hostname,
        visits: Number.isSafeInteger(input.visits) && input.visits > 0 ? input.visits : 1,
        firstVisit: toTimestamp(input.firstVisit, lastVisit),
        lastVisit
    };
}

/** The same shape as normalizeSummaryRecord in background.js, with limits. */
function cleanSummary(input, fallbackDate) {
    const summary = isRecord(input) ? toText(input.summary, MAX_LENGTH.summary) : '';
    if (!summary) return null;
    const url = toUrl(input.url);
    return {
        id: toText(input.id, MAX_LENGTH.id) || crypto.randomUUID(),
        url,
        title: toText(input.title, MAX_LENGTH.title) || url || 'Untitled',
        summary,
        createdAt: toTimestamp(input.createdAt, fallbackDate)
    };
}

/** Keeps the first record with each key. */
function uniqueBy(records, keyOf) {
    const seen = new Set();
    return records.filter(record => {
        const key = keyOf(record);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** The order and limit trackVisit applies. */
function topVisited(sites) {
    return sites
        .sort((a, b) => b.visits - a.visits || b.lastVisit.localeCompare(a.lastVisit))
        .slice(0, MAX_VISITED);
}

/**
 * Rebuilds Nova's data from known fields only, so no other key or field gets through.
 * @param {unknown} input - Data from storage or from a file
 * @param {string} [fallbackDate] - ISO timestamp for records that have no usable date
 * @returns {NovaData}
 */
export function sanitizeData(input, fallbackDate = new Date().toISOString()) {
    const source = isRecord(input) ? input : {};
    const clean = (key, cleanRecord) =>
        toList(source[key]).map(record => cleanRecord(record, fallbackDate)).filter(Boolean);

    const data = {
        favorites: withUniqueIds(clean('favorites', cleanFavorite)),
        collections: withUniqueIds(clean('collections', cleanCollection)),
        frequentlyVisited: topVisited(clean('frequentlyVisited', cleanVisit)),
        searchHistory: uniqueBy(clean('searchHistory', query => toText(query, MAX_LENGTH.query)), query => query)
            .slice(0, MAX_HISTORY),
        savedSummaries: uniqueBy(clean('savedSummaries', cleanSummary), summary => summary.id)
            .slice(0, MAX_SUMMARIES)
    };
    if (SEARCH_MODES.includes(source.searchMode)) data.searchMode = source.searchMode;
    return data;
}

/**
 * Reads what a backup may hold, and nothing else.
 * @param {{local: {get: (keys: string[]) => Promise<Object>}}} storage - `browser.storage`
 * @returns {Promise<Object>}
 */
export function readNovaData(storage) {
    return storage.local.get(BACKUP_KEYS);
}

/**
 * Erases everything the extension stores, API keys included.
 * @param {{local: {clear: () => Promise<void>}, session: {clear: () => Promise<void>}}} storage
 * @returns {Promise<void>}
 */
export async function eraseNovaData(storage) {
    await Promise.all([storage.local.clear(), storage.session.clear()]);
}

/**
 * Builds the contents of a backup file.
 * @param {Object} snapshot - Data read from `storage.local`
 * @param {{now?: Date, appVersion?: string}} [options]
 * @returns {{format: string, version: number, exportedAt: string, appVersion?: string, data: NovaData}}
 */
export function buildBackup(snapshot, { now = new Date(), appVersion } = {}) {
    const exportedAt = now.toISOString();
    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt,
        ...(appVersion ? { appVersion } : {}),
        data: sanitizeData(snapshot, exportedAt)
    };
}

/**
 * Reads a backup file. Records that can't be restored safely are left out.
 * @param {string} text - The file's contents
 * @returns {{exportedAt: string, data: NovaData, skipped: number}} `exportedAt` is '' if the
 *     file has no usable date. `skipped` counts the records that were left out.
 * @throws {Error} With a message for the person, if this is not a backup Nova can read
 */
export function parseBackup(text) {
    if (typeof text !== 'string' || !text.trim()) {
        throw new Error('Choose a backup file or paste a backup first.');
    }
    if (text.length > MAX_BACKUP_CHARACTERS) {
        throw new Error('This file is too large to be a Nova backup.');
    }

    let backup;
    try {
        // Some editors put a byte order mark at the start, which JSON does not allow
        backup = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        throw new Error("Nova can't read this backup. It may be incomplete or damaged.");
    }

    if (!isRecord(backup) || backup.format !== BACKUP_FORMAT) {
        throw new Error("This isn't a Nova backup.");
    }
    if (backup.version !== BACKUP_VERSION) {
        throw new Error(backup.version > BACKUP_VERSION
            ? 'This backup comes from a newer version of Nova. Update Nova, then try again.'
            : "This version of Nova can't read this backup.");
    }
    if (!isRecord(backup.data) || !BACKUP_KEYS.some(key => Object.hasOwn(backup.data, key))) {
        throw new Error('This backup has no Nova data in it.');
    }

    const exportedAt = toTimestamp(backup.exportedAt, '');
    const data = sanitizeData(backup.data, exportedAt || undefined);
    const skipped = LIST_KEYS.reduce(
        (total, key) => total + toList(backup.data[key]).length - data[key].length, 0);
    return { exportedAt, data, skipped };
}

function mergeCollections(current, incoming) {
    const merged = current.map(collection => ({ ...collection }));
    const byName = new Map();
    for (const collection of merged) {
        if (!byName.has(collection.name)) byName.set(collection.name, collection);
    }
    for (const collection of incoming) {
        const existing = byName.get(collection.name);
        if (!existing) {
            const added = { ...collection };
            merged.push(added);
            byName.set(added.name, added);
            continue;
        }
        const queries = [...existing.queries, ...collection.queries].sort(newestFirst('timestamp'));
        existing.queries = uniqueBy(queries, query => query.text);
        existing.count = existing.queries.length;
    }
    return withUniqueIds(merged);
}

function mergeVisited(current, incoming) {
    const byUrl = new Map();
    for (const site of [...current, ...incoming]) {
        const key = urlKey(site.url);
        const known = byUrl.get(key);
        // The larger count, not the sum: importing the same backup twice must change nothing
        byUrl.set(key, known ? {
            ...known,
            visits: Math.max(known.visits, site.visits),
            firstVisit: known.firstVisit < site.firstVisit ? known.firstVisit : site.firstVisit,
            lastVisit: known.lastVisit > site.lastVisit ? known.lastVisit : site.lastVisit
        } : site);
    }
    return topVisited([...byUrl.values()]);
}

function mergeSummaries(current, incoming) {
    const currentIds = new Set(current.map(summary => summary.id));
    const added = incoming
        .filter(summary => !currentIds.has(summary.id))
        .sort(newestFirst('createdAt'))
        // Summaries already here always stay, and the newest others fill the space that is left
        .slice(0, MAX_SUMMARIES - current.length);
    return [...current, ...added].sort(newestFirst('createdAt'));
}

/**
 * Adds a backup to the data already here. Where both have the same thing, this device's stays.
 * @param {Object} current - Data read from `storage.local`
 * @param {NovaData} incoming - Data from parseBackup
 * @returns {NovaData}
 */
export function mergeBackup(current, incoming) {
    const here = sanitizeData(current);
    const backup = sanitizeData(incoming);
    return {
        favorites: withUniqueIds(
            uniqueBy([...here.favorites, ...backup.favorites], favorite => urlKey(favorite.url))),
        collections: mergeCollections(here.collections, backup.collections),
        frequentlyVisited: mergeVisited(here.frequentlyVisited, backup.frequentlyVisited),
        searchHistory: uniqueBy([...here.searchHistory, ...backup.searchHistory], query => query)
            .slice(0, MAX_HISTORY),
        savedSummaries: mergeSummaries(here.savedSummaries, backup.savedSummaries),
        searchMode: here.searchMode || backup.searchMode || DEFAULT_SEARCH_MODE
    };
}

/**
 * The data for a full restore. Every key is set, so nothing from before is left behind.
 * @param {NovaData} incoming - Data from parseBackup
 * @returns {NovaData}
 */
export function replaceBackup(incoming) {
    return { searchMode: DEFAULT_SEARCH_MODE, ...sanitizeData(incoming) };
}

/** What makes two records the same, for each thing the page counts. */
const COUNTED = {
    favorites: data => data.favorites.map(favorite => urlKey(favorite.url)),
    collections: data => data.collections.map(collection => collection.name),
    collectionSearches: data => data.collections.flatMap(
        ({ name, queries }) => queries.map(query => JSON.stringify([name, query.text]))),
    frequentlyVisited: data => data.frequentlyVisited.map(site => urlKey(site.url)),
    searchHistory: data => data.searchHistory,
    savedSummaries: data => data.savedSummaries.map(summary => summary.id)
};

/**
 * Counts what is in the data, by category.
 * @param {Object} data
 * @returns {Object<string, number>}
 */
export function countData(data) {
    const clean = sanitizeData(data);
    return Object.fromEntries(Object.entries(COUNTED).map(([key, keysOf]) => [key, keysOf(clean).length]));
}

/**
 * Counts what a merge would add, by category.
 * @param {Object} current - Data read from `storage.local`
 * @param {NovaData} incoming - Data from parseBackup
 * @returns {Object<string, number>}
 */
export function countAdded(current, incoming) {
    const here = sanitizeData(current);
    const merged = mergeBackup(here, incoming);
    return Object.fromEntries(Object.entries(COUNTED).map(([key, keysOf]) => {
        const known = new Set(keysOf(here));
        return [key, keysOf(merged).filter(item => !known.has(item)).length];
    }));
}
