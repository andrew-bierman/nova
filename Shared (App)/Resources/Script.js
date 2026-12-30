function setElementText(selector, text) {
    const element = document.querySelector(selector);
    if (element) {
        element.textContent = text;
    }
}

function setRefreshing(isRefreshing) {
    const refreshButton = document.querySelector("button.refresh-status");
    const statusRegion = document.querySelector(".status-region");
    if (refreshButton) {
        refreshButton.disabled = isRefreshing;
        refreshButton.textContent = isRefreshing ? "Checking…" : "Refresh Status";
    }
    if (statusRegion) {
        statusRegion.setAttribute("aria-busy", isRefreshing ? "true" : "false");
    }
}

function show(platform, enabled, useSettingsInsteadOfPreferences) {
    document.body.classList.remove("platform-mac", "platform-ios");
    if (platform === "mac" || platform === "ios") {
        document.body.classList.add(`platform-${platform}`);
    }

    if (useSettingsInsteadOfPreferences) {
        setElementText(
            ".platform-mac.state-on",
            "Nova’s extension is currently on. You can turn it off in the Extensions section of Safari Settings."
        );
        setElementText(
            ".platform-mac.state-off",
            "Nova’s extension is currently off. You can turn it on in the Extensions section of Safari Settings."
        );
        setElementText(
            ".platform-mac.state-unknown",
            "You can turn on Nova’s extension in the Extensions section of Safari Settings."
        );
        setElementText(
            "button.open-preferences",
            "Quit and Open Safari Settings…"
        );
    }

    if (typeof enabled === "boolean") {
        document.body.classList.toggle("state-on", enabled);
        document.body.classList.toggle("state-off", !enabled);
    } else {
        document.body.classList.remove("state-on");
        document.body.classList.remove("state-off");
    }

    setRefreshing(false);
}

function postControllerMessage(message) {
    const handler = globalThis.webkit?.messageHandlers?.controller;
    if (handler && typeof handler.postMessage === "function") {
        handler.postMessage(message);
    }
}

function openPreferences() {
    postControllerMessage("open-preferences");
}

function refreshStatus() {
    setRefreshing(true);
    postControllerMessage("refresh-status");
}

document
    .querySelector("button.open-preferences")
    ?.addEventListener("click", openPreferences);

document
    .querySelector("button.refresh-status")
    ?.addEventListener("click", refreshStatus);
