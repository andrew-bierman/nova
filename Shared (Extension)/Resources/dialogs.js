// Dialogs and short messages shared by the popup and the new tab

const TOAST_MS = 8000;
let toastTimer = null;
let waitingMessage = null;

/**
 * Redraws part of the page. If that replaces the focused control, focus moves to the new one
 * with the same id.
 * @param {() => void} draw
 * @returns {void}
 */
function keepFocus(draw) {
    const focused = document.activeElement;
    draw();
    if (focused?.id && !focused.isConnected) {
        document.getElementById(focused.id)?.focus();
    }
}

const FOCUSABLE_SELECTOR =
    'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Focusable controls inside a container, ignoring disabled and hidden fields.
 * @param {HTMLElement} container
 * @returns {HTMLElement[]}
 */
function focusableIn(container) {
    return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
        el => !el.disabled && el.type !== 'hidden' && el.offsetParent !== null
    );
}

/**
 * Opens a modal dialog. Focus moves into it, Tab/Shift+Tab cycle inside it, and the
 * opener gets focus back on close. The browser also closes it on Escape.
 * @param {HTMLDialogElement} dialog
 * @returns {void}
 */
function openDialog(dialog) {
    if (dialog.open) return;
    const opener = document.activeElement;
    dialog.setAttribute('aria-modal', 'true');
    dialog.showModal();

    const first = focusableIn(dialog)[0];
    (first ?? dialog).focus();

    const trap = event => {
        if (event.key !== 'Tab') return;
        const items = focusableIn(dialog);
        if (!items.length) {
            event.preventDefault();
            return;
        }
        const active = document.activeElement;
        const inside = dialog.contains(active);
        if (event.shiftKey) {
            if (!inside || active === items[0]) {
                event.preventDefault();
                items[items.length - 1].focus();
            }
        } else if (!inside || active === items[items.length - 1]) {
            event.preventDefault();
            items[0].focus();
        }
    };
    dialog.addEventListener('keydown', trap);

    dialog.addEventListener('close', () => {
        dialog.removeEventListener('keydown', trap);
        // Return focus to the opener; if that control was redrawn away, move to the
        // replacement with the same id.
        const focusLost = document.activeElement === document.body;
        if (!focusLost || !opener) return;
        if (opener.isConnected) opener.focus();
        else if (opener.id) document.getElementById(opener.id)?.focus();
    }, { once: true });
}

/**
 * Asks for confirmation, or for some text, in a dialog.
 * @param {Object} options
 * @param {string} options.title
 * @param {string} [options.message]
 * @param {string} options.submitLabel
 * @param {Array<{name: string, label: string, value?: string, placeholder?: string}>} [options.fields]
 * @param {(values: Object<string, string>) => string|null} [options.validate] - Returns what
 *     is wrong with the first field, or null
 * @returns {Promise<Object<string, string>|null>} Trimmed values by name, or null if cancelled
 */
function askForm({ title, message = '', submitLabel, fields = [], validate = () => null }) {
    const element = (tag, properties) => Object.assign(document.createElement(tag), properties);

    const dialog = element('dialog', { className: 'dialog' });
    dialog.setAttribute('aria-labelledby', 'formTitle');
    const form = element('form', { className: 'dialog-body', noValidate: true });
    form.append(element('h2', { id: 'formTitle', textContent: title }));
    if (message) form.append(element('p', { textContent: message }));

    const inputs = fields.map(({ name, label, value = '', placeholder = '' }) => {
        const input = element('input', { type: 'text', className: 'text-field', name, value, placeholder });
        const wrapper = element('label', { className: 'field', textContent: label });
        wrapper.append(input);
        form.append(wrapper);
        return input;
    });
    const problem = element('p', { id: 'formProblem', className: 'field-problem' });
    problem.setAttribute('role', 'alert');
    inputs[0]?.setAttribute('aria-describedby', 'formProblem');

    const cancel = element('button', { type: 'button', className: 'secondary-button', textContent: 'Cancel' });
    cancel.addEventListener('click', () => dialog.close());
    const submit = element('button', { type: 'submit', className: 'primary-button', textContent: submitLabel });
    const actions = element('div', { className: 'dialog-actions' });
    actions.append(cancel, submit);
    form.append(problem, actions);
    dialog.append(form);
    document.body.append(dialog);

    return new Promise(resolve => {
        let answer = null;
        form.addEventListener('submit', event => {
            event.preventDefault();
            const values = Object.fromEntries(inputs.map(input => [input.name, input.value.trim()]));
            problem.textContent = validate(values) ?? '';
            if (problem.textContent) {
                inputs[0].setAttribute('aria-invalid', 'true');
                inputs[0].focus();
                return;
            }
            answer = values;
            dialog.close();
        });
        dialog.addEventListener('close', () => {
            dialog.remove();
            resolve(answer);
        });
        openDialog(dialog);
    });
}

/**
 * Shows a short message that goes away by itself. A new message replaces the last one, except
 * that a message without Undo waits while Undo is on offer. Only the latest one waits.
 * @param {string} message
 * @param {Object} [options]
 * @param {() => Promise<HTMLElement|null|undefined>} [options.undo] - Adds an Undo button.
 *     Returns the element to focus afterwards.
 * @returns {void}
 */
function showToast(message, { undo } = {}) {
    // Undo is the only way to get a deleted item back, so it is not covered up
    if (!undo && document.getElementById('toast')?.querySelector('button')) {
        waitingMessage = message;
        return;
    }
    clearTimeout(toastTimer);
    document.getElementById('toast')?.remove();

    const toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = 'toast';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    toast.append(status);

    let undoButton = null;
    if (undo) {
        undoButton = document.createElement('button');
        undoButton.type = 'button';
        undoButton.textContent = 'Undo';
        undoButton.addEventListener('click', async () => {
            clearTimeout(toastTimer);
            toast.remove();
            try {
                (await undo())?.focus();
                showWaitingToast();
            } catch {
                showToast('Could not undo');
            }
        });
        toast.append(undoButton);
    }

    // Content outside an open modal dialog can't be seen or used, so the message goes inside,
    // and moves out when that dialog closes
    const place = () => {
        const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
        (dialog ?? document.body).append(toast);
        dialog?.addEventListener('close', () => {
            // The dialog may be gone from the page by now, with the message still in it. A
            // message that expired or was replaced is no longer in it.
            if (dialog.contains(toast)) place();
        }, { once: true });
    };
    place();

    // Screen readers announce text that arrives in a region already on the page
    requestAnimationFrame(() => { status.textContent = message; });
    // Deleting an item also removes the button that had focus
    if (document.activeElement === document.body) undoButton?.focus();

    const expire = () => {
        const inUse = toast.matches(':hover') || undoButton?.matches(':focus-visible');
        if (inUse) toastTimer = setTimeout(expire, TOAST_MS);
        else {
            toast.remove();
            showWaitingToast();
        }
    };
    toastTimer = setTimeout(expire, TOAST_MS);
}

/**
 * Shows the message that was waiting, unless another one is on the page by now.
 * @returns {void}
 */
function showWaitingToast() {
    if (!waitingMessage || document.getElementById('toast')) return;
    const message = waitingMessage;
    waitingMessage = null;
    showToast(message);
}

// A dialog's content fills it, so only the backdrop has the dialog as its target. The press must
// start there too: dragging a text selection out of a field also ends in a click on the dialog.
let pressed = null;
document.addEventListener('pointerdown', event => { pressed = event.target; });
document.addEventListener('click', event => {
    if (event.target instanceof HTMLDialogElement && event.target === pressed) event.target.close();
});
