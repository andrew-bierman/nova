import {
    buildBackup,
    countAdded,
    countData,
    eraseNovaData,
    MAX_BACKUP_CHARACTERS,
    mergeBackup,
    parseBackup,
    readNovaData,
    replaceBackup
} from './data-transfer.js';
import { NovaStorage } from './nova-shared.js';

const CATEGORIES = [
    ['favorites', 'Favorites'],
    ['collections', 'Collections'],
    ['collectionSearches', 'Searches in collections'],
    ['frequentlyVisited', 'Frequently visited sites'],
    ['searchHistory', 'Recent searches'],
    ['savedSummaries', 'Saved summaries']
];

const RELOAD_NOTE = 'Reload any open Nova tabs to see the change.';

const byId = id => document.getElementById(id);
const defaults = new NovaStorage();

/** What Nova has now. Kept ready, because Safari only allows a copy or download right after a click. */
let currentData = null;
/** The checked backup that Merge and Replace use, from parseBackup. */
let pendingBackup = null;

/**
 * Reads Nova's data as the new tab page shows it, with the starter favorites and collections
 * until the person changes them. Without those, a merge would make them disappear.
 */
async function readCurrentData() {
    const stored = await readNovaData(browser.storage);
    return {
        ...stored,
        favorites: stored.favorites || defaults.getDefaultFavorites(),
        collections: stored.collections || defaults.getDefaultCollections()
    };
}

function showStatus(message, isProblem = false) {
    const status = byId('status');
    status.classList.toggle('problem', isProblem);
    status.textContent = message;
}

function showCounts(list, valueFor) {
    list.replaceChildren(...CATEGORIES.flatMap(([key, label]) => {
        const term = document.createElement('dt');
        term.textContent = label;
        const value = document.createElement('dd');
        value.textContent = valueFor(key);
        return [term, value];
    }));
}

function showPreview() {
    const { data, exportedAt, skipped } = pendingBackup;
    const total = countData(data);
    const added = countAdded(currentData, data);
    showCounts(byId('previewCounts'), key => `${total[key]} (${added[key]} new)`);

    byId('previewDate').textContent = exportedAt
        ? `Backed up ${new Date(exportedAt).toLocaleString()}`
        : 'This backup has no date.';
    const skippedNote = byId('previewSkipped');
    skippedNote.hidden = skipped === 0;
    skippedNote.textContent = skipped === 1
        ? "1 item can't be restored and will be left out."
        : `${skipped} items can't be restored and will be left out.`;
    byId('importPreview').hidden = false;
}

/** Rereads storage, then updates everything on the page that depends on it. */
async function refresh() {
    try {
        currentData = await readCurrentData();
    } catch (error) {
        console.error('Could not read Nova data:', error);
        currentData = null;
    }

    const ready = currentData !== null;
    byId('downloadBackup').disabled = !ready;
    byId('copyBackup').disabled = !ready;
    if (!ready) {
        showStatus("Nova couldn't read its data. Reload this page to try again.", true);
        return;
    }

    const counts = countData(currentData);
    showCounts(byId('dataCounts'), key => String(counts[key]));
    if (pendingBackup) showPreview();
}

function currentBackupText(now) {
    const { version } = browser.runtime.getManifest();
    return JSON.stringify(buildBackup(currentData, { now, appVersion: version }), null, 2);
}

function downloadBackup() {
    const now = new Date();
    const url = URL.createObjectURL(new Blob([currentBackupText(now)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `nova-backup-${now.toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    // Safari may still be reading the file just after the click
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showStatus('Download started. If no file appears, use Copy Backup.');
}

async function copyBackup() {
    const field = byId('backupText');
    field.value = currentBackupText(new Date());
    byId('backupTextField').hidden = false;
    try {
        await navigator.clipboard.writeText(field.value);
        showStatus('Backup copied. Paste it into a note or a file to keep it.');
    } catch {
        field.focus();
        field.select();
        showStatus("Safari didn't allow the copy. The backup text is selected, so you can copy it yourself.", true);
    }
}

function clearPreview() {
    pendingBackup = null;
    byId('importPreview').hidden = true;
    byId('importProblem').textContent = '';
}

function clearImport() {
    clearPreview();
    byId('importFile').value = '';
    byId('importText').value = '';
}

function checkBackup(text) {
    clearPreview();
    if (!currentData) {
        byId('importProblem').textContent = "Nova couldn't read its data. Reload this page to try again.";
        return;
    }
    try {
        pendingBackup = parseBackup(text);
    } catch (error) {
        byId('importProblem').textContent = error.message;
        return;
    }
    showPreview();
    byId('importPreview').focus();
}

async function checkFile() {
    const input = byId('importFile');
    const file = input.files[0];
    clearPreview();
    if (!file) return;
    byId('importText').value = '';

    // A character takes at most 3 bytes for each unit of a string's length
    if (file.size > MAX_BACKUP_CHARACTERS * 3) {
        byId('importProblem').textContent = 'This file is too large to be a Nova backup.';
        return;
    }
    let text;
    try {
        text = await file.text();
    } catch {
        byId('importProblem').textContent = "Nova couldn't open this file. Choose it again.";
        return;
    }
    // The person may have chosen another file or started to paste in the meantime
    if (input.files[0] === file) checkBackup(text);
}

/**
 * Asks before something that can't be undone. Escape and Cancel both mean no.
 * @returns {Promise<boolean>}
 */
function confirmAction({ title, message, action }) {
    const dialog = byId('confirmDialog');
    byId('confirmTitle').textContent = title;
    byId('confirmMessage').textContent = message;
    byId('confirmAction').textContent = action;
    dialog.returnValue = '';
    return new Promise(resolve => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
        dialog.showModal();
    });
}

/** Runs a change to storage with the page's buttons off, then shows how it went. */
async function change(run, { done, failed, focusAfter }) {
    const buttons = ['mergeBackup', 'replaceBackup', 'eraseData'].map(byId);
    buttons.forEach(button => { button.disabled = true; });
    let succeeded = false;
    try {
        await run();
        succeeded = true;
        clearImport();
        byId('backupText').value = '';
        byId('backupTextField').hidden = true;
        showStatus(`${done} ${RELOAD_NOTE}`);
    } catch (error) {
        console.error(failed, error);
        showStatus(failed, true);
    } finally {
        buttons.forEach(button => { button.disabled = false; });
    }
    // The button that had focus was disabled, and may be hidden now
    if (succeeded) byId(focusAfter).focus();
    await refresh();
}

async function mergePending() {
    if (!pendingBackup) return;
    const { data } = pendingBackup;
    await change(async () => {
        // Read again: another Nova tab may have saved something since the preview
        await browser.storage.local.set(mergeBackup(await readCurrentData(), data));
    }, {
        done: 'Backup merged.',
        failed: "Nova couldn't merge the backup. Nothing was changed.",
        focusAfter: 'importFile'
    });
}

async function replacePending() {
    if (!pendingBackup) return;
    const { data } = pendingBackup;
    const confirmed = await confirmAction({
        title: 'Replace all Nova data?',
        message: "Your current favorites, collections, searches and saved summaries will be removed, and only this backup's will be left. This can't be undone.",
        action: 'Replace'
    });
    if (!confirmed) return;
    await change(() => browser.storage.local.set(replaceBackup(data)), {
        done: 'Backup restored.',
        failed: "Nova couldn't restore the backup. Nothing was changed.",
        focusAfter: 'importFile'
    });
}

async function eraseAll() {
    const confirmed = await confirmAction({
        title: 'Erase all Nova data?',
        message: "Favorites, collections, searches, saved summaries and the extension's API keys will be removed from this device. This can't be undone.",
        action: 'Erase'
    });
    if (!confirmed) return;
    await change(() => eraseNovaData(browser.storage), {
        done: 'Nova data erased. The starter favorites and collections are back.',
        failed: "Nova couldn't erase everything. Try again.",
        focusAfter: 'eraseData'
    });
}

byId('downloadBackup').addEventListener('click', downloadBackup);
byId('copyBackup').addEventListener('click', copyBackup);
byId('importFile').addEventListener('change', checkFile);
byId('importText').addEventListener('input', () => {
    byId('importFile').value = '';
    clearPreview();
});
byId('checkPasted').addEventListener('click', () => checkBackup(byId('importText').value));
byId('mergeBackup').addEventListener('click', mergePending);
byId('replaceBackup').addEventListener('click', replacePending);
byId('eraseData').addEventListener('click', eraseAll);

browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') refresh();
});

refresh();
