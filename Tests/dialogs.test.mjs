import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dialogsPath = resolve(__dirname, '../Shared (Extension)/Resources/dialogs.js');
const dialogsSource = readFileSync(dialogsPath, 'utf8');

class FakeEventTarget {
    constructor() {
        this._listeners = new Map();
    }

    addEventListener(type, listener, options = {}) {
        const list = this._listeners.get(type) ?? [];
        list.push({ listener, once: Boolean(options?.once) });
        this._listeners.set(type, list);
    }

    removeEventListener(type, listener) {
        const list = this._listeners.get(type);
        if (!list) return;
        const index = list.findIndex(entry => entry.listener === listener);
        if (index !== -1) list.splice(index, 1);
    }

    dispatchEvent(event) {
        if (typeof event === 'string') event = { type: event };
        if (!event.target) event.target = this;
        event.currentTarget = this;
        if (event.defaultPrevented === undefined) event.defaultPrevented = false;
        if (!event.preventDefault) {
            event.preventDefault = () => { event.defaultPrevented = true; };
        }
        const list = this._listeners.get(event.type);
        if (!list) return event;
        for (const entry of [...list]) {
            const index = list.indexOf(entry);
            if (index === -1) continue;
            if (entry.once) list.splice(index, 1);
            entry.listener.call(this, event);
        }
        return event;
    }

    emit(type, properties = {}) {
        return this.dispatchEvent({ type, ...properties });
    }
}

function createDialogsHarness() {
    let currentTime = 0;
    let nextTimerId = 1;
    const timers = new Map();
    let nextFrameId = 1;
    const frames = new Map();
    const focusHistory = [];
    const document = new FakeEventTarget();

    class FakeElement extends FakeEventTarget {
        constructor(tagName, ownerDocument) {
            super();
            this.ownerDocument = ownerDocument;
            this.tagName = tagName.toUpperCase();
            this.nodeName = this.tagName;
            this.id = '';
            this.className = '';
            this._textContent = '';
            this.children = [];
            this.parentNode = null;
            this.attributes = new Map();
            this.value = '';
            this.name = '';
            this.type = '';
            this.placeholder = '';
            this.hovered = false;
            this.focusedVisible = false;
        }

        get parentElement() {
            return this.parentNode;
        }

        get textContent() {
            return this._textContent;
        }

        set textContent(value) {
            for (const child of this.children) child.parentNode = null;
            this.children.length = 0;
            this._textContent = String(value ?? '');
        }

        get isConnected() {
            let node = this;
            while (node.parentNode) node = node.parentNode;
            return node === this.ownerDocument.body;
        }

        append(...nodes) {
            for (const node of nodes) {
                if (node.parentNode) {
                    const siblings = node.parentNode.children;
                    const index = siblings.indexOf(node);
                    if (index !== -1) siblings.splice(index, 1);
                }
                node.parentNode = this;
                this.children.push(node);
            }
        }

        remove() {
            if (this.parentNode) {
                const siblings = this.parentNode.children;
                const index = siblings.indexOf(this);
                if (index !== -1) siblings.splice(index, 1);
                this.parentNode = null;
            }
            const active = this.ownerDocument.activeElement;
            if (active && (active === this || this.contains(active))) {
                this.ownerDocument.activeElement = this.ownerDocument.body;
            }
        }

        contains(node) {
            for (let current = node; current; current = current.parentNode) {
                if (current === this) return true;
            }
            return false;
        }

        setAttribute(name, value) {
            const stringValue = String(value);
            this.attributes.set(name, stringValue);
            if (name === 'id') this.id = stringValue;
            if (name === 'class') this.className = stringValue;
            if (name === 'open') this.open = true;
        }

        removeAttribute(name) {
            this.attributes.delete(name);
            if (name === 'open') this.open = false;
        }

        getAttribute(name) {
            return this.attributes.has(name) ? this.attributes.get(name) : null;
        }

        matches(selector) {
            return selector.split(',').map(part => part.trim()).filter(Boolean).some(part => {
                if (part === ':hover') return this.hovered;
                if (part === ':focus-visible') return this.focusedVisible;
                if (part === ':focus') return this.ownerDocument.activeElement === this;
                const attribute = part.match(/^([a-z0-9-]*)\[([a-z-]+)(?:="([^"]*)")?\]$/i);
                if (attribute) {
                    const [, tagName, name, value] = attribute;
                    if (tagName && this.tagName !== tagName.toUpperCase()) return false;
                    if (name.toLowerCase() === 'open' && value === undefined) {
                        return Boolean(this.open || this.attributes.has('open'));
                    }
                    if (value === undefined) return this.attributes.has(name);
                    return this.attributes.get(name) === value;
                }
                if (part.startsWith('#')) return this.id === part.slice(1);
                if (part.startsWith('.')) return this.className.split(/\s+/).includes(part.slice(1));
                return this.tagName === part.toUpperCase();
            });
        }

        querySelectorAll(selector) {
            const matches = [];
            const visit = node => {
                for (const child of node.children) {
                    if (child.matches(selector)) matches.push(child);
                    visit(child);
                }
            };
            visit(this);
            return matches;
        }

        querySelector(selector) {
            return this.querySelectorAll(selector)[0] ?? null;
        }

        focus() {
            this.ownerDocument.activeElement = this;
            focusHistory.push({
                element: this,
                toastPresent: Boolean(this.ownerDocument.getElementById('toast'))
            });
        }

        click() {
            return this.dispatchEvent({ type: 'click', target: this });
        }
    }

    class HTMLDialogElement extends FakeElement {
        constructor(tagName, ownerDocument) {
            super(tagName, ownerDocument);
            this.open = false;
            this.showModalCount = 0;
        }

        showModal() {
            this.showModalCount += 1;
            this.open = true;
            this.setAttribute('open', '');
            this.ownerDocument.activeElement = this;
        }

        close() {
            if (!this.open) return;
            this.open = false;
            this.removeAttribute('open');
            const active = this.ownerDocument.activeElement;
            if (active && (active === this || this.contains(active))) {
                this.ownerDocument.activeElement = this.ownerDocument.body;
            }
            this.dispatchEvent({ type: 'close', target: this });
        }
    }

    document.createElement = tagName => {
        const name = String(tagName).toLowerCase();
        return name === 'dialog'
            ? new HTMLDialogElement(name, document)
            : new FakeElement(name, document);
    };
    document.body = new FakeElement('body', document);
    document.activeElement = document.body;
    document.getElementById = id => {
        if (document.body.id === id) return document.body;
        return document.body.querySelectorAll(`#${id}`)[0] ?? null;
    };
    document.querySelectorAll = selector => document.body.querySelectorAll(selector);
    document.querySelector = selector => document.querySelectorAll(selector)[0] ?? null;

    function setTimeoutCallback(callback, delay = 0) {
        const id = nextTimerId++;
        timers.set(id, {
            callback,
            at: currentTime + Math.max(0, Number(delay) || 0)
        });
        return id;
    }

    function clearTimeoutCallback(id) {
        timers.delete(id);
    }

    function requestAnimationFrameCallback(callback) {
        const id = nextFrameId++;
        frames.set(id, callback);
        return id;
    }

    function cancelAnimationFrameCallback(id) {
        frames.delete(id);
    }

    function advanceTimers(ms) {
        const target = currentTime + ms;
        while (true) {
            let dueId = null;
            let due = null;
            for (const [id, timer] of timers) {
                if (timer.at > target) continue;
                if (
                    !due ||
                    timer.at < due.at ||
                    (timer.at === due.at && id < dueId)
                ) {
                    dueId = id;
                    due = timer;
                }
            }
            if (!due) break;
            timers.delete(dueId);
            currentTime = due.at;
            due.callback();
        }
        currentTime = target;
    }

    function flushAnimationFrames() {
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(currentTime);
    }

    const context = vm.createContext({
        document,
        HTMLDialogElement,
        setTimeout: setTimeoutCallback,
        clearTimeout: clearTimeoutCallback,
        requestAnimationFrame: requestAnimationFrameCallback,
        cancelAnimationFrame: cancelAnimationFrameCallback,
        console: { log() {}, error() {}, warn() {} }
    });
    vm.runInContext(dialogsSource, context, { filename: dialogsPath });

    return {
        context,
        document,
        focusHistory,
        advanceTimers,
        flushAnimationFrames
    };
}

const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve));

describe('keepFocus', () => {
    it('restores focus by id only when the redraw detached the focused control', () => {
        const { context, document, focusHistory } = createDialogsHarness();
        const oldControl = document.createElement('input');
        oldControl.id = 'search';
        document.body.append(oldControl);
        oldControl.focus();

        const replacement = document.createElement('input');
        replacement.id = 'search';
        context.keepFocus(() => {
            oldControl.remove();
            document.body.append(replacement);
        });
        assert.equal(document.activeElement, replacement);

        const stable = document.createElement('input');
        stable.id = 'stable';
        document.body.append(stable);
        stable.focus();
        focusHistory.length = 0;

        const duplicate = document.createElement('input');
        duplicate.id = 'stable';
        context.keepFocus(() => {
            document.body.append(duplicate);
        });

        assert.equal(document.activeElement, stable);
        assert.equal(focusHistory.length, 0);
    });
});

describe('openDialog', () => {
    it('skips already-open dialogs', () => {
        const { context, document } = createDialogsHarness();
        const dialog = document.createElement('dialog');
        document.body.append(dialog);
        dialog.showModal();
        assert.equal(dialog.showModalCount, 1);

        context.openDialog(dialog);

        assert.equal(dialog.open, true);
        assert.equal(dialog.showModalCount, 1);
    });

    it('returns focus to a replacement control with the opener id when the opener was detached', () => {
        const { context, document } = createDialogsHarness();
        const opener = document.createElement('button');
        opener.id = 'open-settings';
        document.body.append(opener);
        opener.focus();

        const dialog = document.createElement('dialog');
        document.body.append(dialog);
        context.openDialog(dialog);
        assert.equal(dialog.open, true);

        opener.remove();
        const replacement = document.createElement('button');
        replacement.id = 'open-settings';
        document.body.append(replacement);

        dialog.close();

        assert.equal(document.activeElement, replacement);
    });

    it('marks the dialog modal and moves focus to its first focusable control', () => {
        const { context, document } = createDialogsHarness();
        const opener = document.createElement('button');
        document.body.append(opener);
        opener.focus();

        const dialog = document.createElement('dialog');
        const cancel = document.createElement('button');
        const submit = document.createElement('button');
        dialog.append(cancel, submit);
        document.body.append(dialog);

        context.openDialog(dialog);

        assert.equal(dialog.getAttribute('aria-modal'), 'true');
        assert.equal(document.activeElement, cancel);
    });

    it('traps Tab and Shift+Tab inside the dialog', () => {
        const { context, document } = createDialogsHarness();
        const opener = document.createElement('button');
        document.body.append(opener);
        opener.focus();

        const dialog = document.createElement('dialog');
        const first = document.createElement('button');
        const input = document.createElement('input');
        const last = document.createElement('button');
        dialog.append(first, input, last);
        document.body.append(dialog);

        context.openDialog(dialog);
        assert.equal(document.activeElement, first);

        // Tab on the last control wraps back to the first.
        last.focus();
        dialog.dispatchEvent({ type: 'keydown', key: 'Tab' });
        assert.equal(document.activeElement, first);

        // Shift+Tab on the first control wraps back to the last.
        dialog.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
        assert.equal(document.activeElement, last);
    });

    it('restores focus to the opener when it stays connected', () => {
        const { context, document } = createDialogsHarness();
        const opener = document.createElement('button');
        opener.id = 'keep-me';
        document.body.append(opener);
        opener.focus();

        const dialog = document.createElement('dialog');
        document.body.append(dialog);
        context.openDialog(dialog);
        dialog.close();

        assert.equal(document.activeElement, opener);
    });
});

describe('askForm', () => {
    it('builds labeled fields and trims submitted values', async () => {
        const { context, document } = createDialogsHarness();
        let validated = null;
        const promise = context.askForm({
            title: 'Rename collection',
            message: 'Choose a new name.',
            submitLabel: 'Save changes',
            fields: [
                { name: 'name', label: 'Name', value: '  Nova  ', placeholder: 'Collection name' },
                { name: 'note', label: 'Note', value: '   ', placeholder: 'Optional note' }
            ],
            validate: values => {
                validated = { ...values };
                return null;
            }
        });

        const dialog = document.querySelector('dialog');
        assert.ok(dialog);
        assert.equal(dialog.open, true);
        assert.equal(dialog.getAttribute('aria-labelledby'), 'formTitle');

        const form = dialog.querySelector('form');
        assert.ok(form);
        assert.equal(form.noValidate, true);
        assert.equal(dialog.querySelector('h2').textContent, 'Rename collection');
        assert.equal(dialog.querySelector('p').textContent, 'Choose a new name.');

        const labels = dialog.querySelectorAll('label');
        const inputs = dialog.querySelectorAll('input');
        assert.equal(labels.length, 2);
        assert.equal(inputs.length, 2);
        for (const [index, label] of labels.entries()) {
            assert.equal(label.className, 'field');
            assert.equal(label.children[0], inputs[index]);
        }
        assert.equal(labels[0].textContent, 'Name');
        assert.equal(inputs[0].name, 'name');
        assert.equal(inputs[0].value, '  Nova  ');
        assert.equal(inputs[0].placeholder, 'Collection name');
        assert.equal(inputs[0].getAttribute('aria-describedby'), 'formProblem');
        assert.equal(labels[1].textContent, 'Note');
        assert.equal(inputs[1].name, 'note');
        assert.equal(inputs[1].value, '   ');
        assert.equal(inputs[1].placeholder, 'Optional note');

        const buttons = dialog.querySelectorAll('button');
        assert.equal(buttons.length, 2);
        assert.equal(buttons[0].textContent, 'Cancel');
        assert.equal(buttons[1].textContent, 'Save changes');
        assert.equal(buttons[1].type, 'submit');

        form.dispatchEvent({ type: 'submit' });
        const result = await promise;

        assert.deepEqual(validated, { name: 'Nova', note: '' });
        assert.deepEqual(structuredClone(result), { name: 'Nova', note: '' });
        assert.equal(dialog.parentNode, null);
    });

    it('blocks submit and marks and focuses the first field when validate returns a problem', async () => {
        const { context, document } = createDialogsHarness();
        let validateCalls = 0;
        const promise = context.askForm({
            title: 'Rename',
            submitLabel: 'Save',
            fields: [{ name: 'title', label: 'Title', value: '  ' }],
            validate: values => {
                validateCalls += 1;
                assert.deepEqual({ ...values }, { title: '' });
                return 'Title is required';
            }
        });

        const dialog = document.querySelector('dialog');
        const form = dialog.querySelector('form');
        const input = dialog.querySelector('input');
        const problem = document.getElementById('formProblem');
        assert.equal(problem.getAttribute('role'), 'alert');

        const event = form.dispatchEvent({ type: 'submit' });

        assert.equal(event.defaultPrevented, true);
        assert.equal(validateCalls, 1);
        assert.equal(problem.textContent, 'Title is required');
        assert.equal(input.getAttribute('aria-invalid'), 'true');
        assert.equal(document.activeElement, input);
        assert.equal(dialog.open, true);
        assert.equal(dialog.parentNode, document.body);

        dialog.querySelector('button').click();
        assert.equal(await promise, null);
    });

    it('resolves null on Cancel and removes the dialog on close', async () => {
        const { context, document } = createDialogsHarness();
        const promise = context.askForm({
            title: 'Confirm',
            submitLabel: 'Continue'
        });

        const dialog = document.querySelector('dialog');
        assert.ok(dialog);
        assert.equal(dialog.open, true);
        const cancel = dialog.querySelector('button');
        assert.equal(cancel.textContent, 'Cancel');

        cancel.click();

        assert.equal(await promise, null);
        assert.equal(dialog.open, false);
        assert.equal(dialog.parentNode, null);
        assert.equal(document.getElementById('formProblem'), null);
    });
});

describe('showToast', () => {
    it('replaces an existing toast', () => {
        const { context, document, flushAnimationFrames } = createDialogsHarness();
        context.showToast('First message');
        flushAnimationFrames();
        const first = document.getElementById('toast');
        assert.equal(first.querySelector('span').textContent, 'First message');

        context.showToast('Second message');
        flushAnimationFrames();
        const second = document.getElementById('toast');

        assert.notEqual(second, first);
        assert.equal(first.parentNode, null);
        assert.equal(second.querySelector('span').textContent, 'Second message');
        assert.equal(document.body.querySelectorAll('#toast, .toast').length, 1);
    });

    it('queues a non-Undo message while a toast with Undo is on screen', () => {
        const { context, document, advanceTimers, flushAnimationFrames } = createDialogsHarness();
        context.showToast('Deleted item', { undo: async () => null });
        flushAnimationFrames();
        const undoToast = document.getElementById('toast');
        assert.equal(undoToast.querySelector('span').textContent, 'Deleted item');
        assert.equal(undoToast.querySelector('button').textContent, 'Undo');

        context.showToast('Saved');
        flushAnimationFrames();

        assert.equal(document.getElementById('toast'), undoToast);
        assert.equal(undoToast.querySelector('span').textContent, 'Deleted item');
        assert.ok(undoToast.querySelector('button'));

        advanceTimers(8000);
        flushAnimationFrames();
        const waiting = document.getElementById('toast');

        assert.notEqual(waiting, undoToast);
        assert.equal(undoToast.parentNode, null);
        assert.equal(waiting.querySelector('span').textContent, 'Saved');
        assert.equal(waiting.querySelector('button'), null);
    });

    it('runs undo and focuses its returned element before showing the waiting message', async () => {
        const { context, document, focusHistory, flushAnimationFrames } = createDialogsHarness();
        const restored = document.createElement('button');
        restored.id = 'restored-item';
        document.body.append(restored);
        let undoCalls = 0;

        context.showToast('Deleted item', {
            undo: async () => {
                undoCalls += 1;
                return restored;
            }
        });
        flushAnimationFrames();
        context.showToast('Saved');
        focusHistory.length = 0;

        document.getElementById('toast').querySelector('button').click();
        await flushMicrotasks();

        assert.equal(undoCalls, 1);
        assert.equal(document.activeElement, restored);
        assert.equal(focusHistory.length, 1);
        assert.equal(focusHistory[0].element, restored);
        assert.equal(focusHistory[0].toastPresent, false);

        const waiting = document.getElementById('toast');
        assert.ok(waiting);
        assert.equal(waiting.querySelector('button'), null);
        flushAnimationFrames();
        assert.equal(waiting.querySelector('span').textContent, 'Saved');
    });

    it("shows 'Could not undo' when undo rejects", async () => {
        const { context, document, flushAnimationFrames } = createDialogsHarness();
        context.showToast('Deleted item', {
            undo: async () => {
                throw new Error('undo failed');
            }
        });
        flushAnimationFrames();

        document.getElementById('toast').querySelector('button').click();
        await flushMicrotasks();
        flushAnimationFrames();

        const toast = document.getElementById('toast');
        assert.ok(toast);
        assert.equal(toast.querySelector('span').textContent, 'Could not undo');
        assert.equal(toast.querySelector('button'), null);
    });

    it('places a toast inside the last open modal dialog and moves it out when that dialog closes', () => {
        const { context, document, flushAnimationFrames } = createDialogsHarness();
        const firstDialog = document.createElement('dialog');
        const secondDialog = document.createElement('dialog');
        document.body.append(firstDialog, secondDialog);
        firstDialog.showModal();
        secondDialog.showModal();

        context.showToast('Inside dialog');
        flushAnimationFrames();
        const toast = document.getElementById('toast');

        assert.equal(toast.parentNode, secondDialog);
        assert.equal(secondDialog.contains(toast), true);

        secondDialog.close();

        assert.equal(secondDialog.contains(toast), false);
        assert.equal(toast.parentNode, firstDialog);

        firstDialog.close();

        assert.equal(firstDialog.contains(toast), false);
        assert.equal(secondDialog.contains(toast), false);
        assert.equal(toast.parentNode, document.body);
    });

    it('keeps a toast alive while hovered until it expires', () => {
        const { context, document, advanceTimers, flushAnimationFrames } = createDialogsHarness();
        context.showToast('Hover to keep');
        flushAnimationFrames();
        const toast = document.getElementById('toast');
        toast.hovered = true;

        advanceTimers(8000);
        assert.equal(document.getElementById('toast'), toast);

        advanceTimers(8000);
        assert.equal(document.getElementById('toast'), toast);

        toast.hovered = false;
        advanceTimers(7999);
        assert.equal(document.getElementById('toast'), toast);

        advanceTimers(1);
        assert.equal(document.getElementById('toast'), null);
        assert.equal(toast.parentNode, null);
    });

    it('keeps a toast alive while its Undo button has focus-visible until focus leaves', () => {
        const { context, document, advanceTimers, flushAnimationFrames } = createDialogsHarness();
        context.showToast('Focus to keep', { undo: async () => null });
        flushAnimationFrames();
        const toast = document.getElementById('toast');
        const undoButton = toast.querySelector('button');
        undoButton.focusedVisible = true;

        advanceTimers(8000);
        assert.equal(document.getElementById('toast'), toast);

        undoButton.focusedVisible = false;
        advanceTimers(8000);
        assert.equal(document.getElementById('toast'), null);
    });

    it('closes a dialog only when both pointerdown and click target the dialog backdrop', () => {
        const { document } = createDialogsHarness();
        const dialog = document.createElement('dialog');
        const input = document.createElement('input');
        dialog.append(input);
        document.body.append(dialog);
        dialog.showModal();

        // Dragging text selection from inside an input onto the backdrop must not close the dialog.
        document.emit('pointerdown', { target: input });
        document.emit('click', { target: dialog });
        assert.equal(dialog.open, true);

        // Clicking directly on the backdrop closes the dialog.
        document.emit('pointerdown', { target: dialog });
        document.emit('click', { target: dialog });
        assert.equal(dialog.open, false);
    });
});
