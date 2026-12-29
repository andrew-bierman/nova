// The AI provider table is written out by hand in JavaScript, in two Swift
// targets and in two HTML pages, and each provider's origin is listed again in
// the manifest and in the new tab page's Content Security Policy. The browser
// E2E suite mocks the network, so a copy that falls behind would only show up
// in Safari. These checks read the shipped files and compare the copies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AI_PROVIDERS, DEFAULT_AI_PROVIDER } from '../Shared (Extension)/Resources/nova-shared.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const JS_TABLE = 'Shared (Extension)/Resources/nova-shared.js';
const APP_SWIFT = 'Shared (App)/SearchService.swift';
const EXTENSION_SWIFT = 'Shared (Extension)/Services/APIService.swift';
const POPUP_HTML = 'Shared (Extension)/Resources/popup.html';
const NEWTAB_HTML = 'Shared (Extension)/Resources/newtab.html';
const MANIFEST = 'Shared (Extension)/Resources/manifest.json';

const SWIFT_FILES = [APP_SWIFT, EXTENSION_SWIFT];
const PROVIDER_IDS = Object.keys(AI_PROVIDERS);

/** The field names differ between the languages: JavaScript name, then Swift property. */
const SHARED_FIELDS = [
    ['name', 'displayName'],
    ['defaultBaseURL', 'defaultBaseURL'],
    ['defaultModel', 'defaultModel'],
    ['signupURL', 'signupURL']
];

const read = (relativePath) => readFileSync(resolve(root, relativePath), 'utf8');

/** Fail because this test can no longer find something, not because two copies disagree. */
function failMoved(file, what) {
    assert.fail(
        `${file}: could not find ${what}. It has moved or changed shape, so ` +
        'Tests/provider-parity.test.mjs needs updating to read it.'
    );
}

/** Report every disagreement at once, one per line. */
function assertNoProblems(problems) {
    assert.equal(problems.length, 0, `\n${problems.join('\n')}`);
}

// --- Swift -----------------------------------------------------------------

/** Remove comments, leaving string literals such as "https://..." alone. */
function stripSwiftComments(source) {
    return source.replace(
        /("(?:\\.|[^"\\\n])*")|\/\/[^\n]*|\/\*[^]*?\*\//g,
        (match, literal) => literal ?? ''
    );
}

/** Return the text between the brace that ends `header` and its partner, or null. */
function swiftBlock(source, header) {
    const match = source.match(header);
    if (!match) return null;

    const body = source.slice(match.index + match[0].length);
    let depth = 1;
    for (const token of body.matchAll(/"(?:\\.|[^"\\\n])*"|[{}]/g)) {
        if (token[0] === '{') depth += 1;
        if (token[0] === '}') depth -= 1;
        if (depth === 0) return body.slice(0, token.index);
    }
    return null;
}

/** Read the enum's own cases as `{ name, id }`, where `id` is the raw value. */
function parseSwiftCases(file, enumBody) {
    // Drop the computed properties so that only the declarations are left.
    let declarations = enumBody;
    let previous;
    do {
        previous = declarations;
        declarations = declarations.replace(/\{[^{}]*\}/g, '');
    } while (declarations !== previous);

    const cases = [];
    for (const [, list] of declarations.matchAll(/^\s*case\s+(.+)$/gm)) {
        for (const entry of list.split(',')) {
            const match = entry.trim().match(/^`?(\w+)`?(?:\s*=\s*"([^"]*)")?$/);
            if (!match) failMoved(file, `a plain case name in \`case ${list.trim()}\` of enum AIProvider`);
            cases.push({ name: match[1], id: match[2] ?? match[1] });
        }
    }
    if (cases.length === 0) failMoved(file, 'any case in enum AIProvider');
    return cases;
}

/** Read a string literal, `URL(string: "...")` or `nil`; undefined for anything else. */
function parseSwiftValue(expression, id) {
    if (expression === 'nil') return '';
    const literal = expression.match(/^(?:URL\(string:\s*)?"((?:\\.|[^"\\])*)"\)?!?$/);
    const value = literal?.[1].replaceAll('\\(rawValue)', id);
    return value?.includes('\\(') ? undefined : value;
}

/** Read one computed property as a map from provider id to the value it returns. */
function parseSwiftProperty(file, enumBody, cases, property) {
    const getter = swiftBlock(enumBody, new RegExp(`\\bvar\\s+${property}\\s*:\\s*[\\w?]+\\s*\\{`));
    const switchBody = getter === null ? null : swiftBlock(getter, /\bswitch\s+self\s*\{/);
    if (switchBody === null) failMoved(file, `the \`switch self\` in AIProvider.${property}`);

    const branches = new Map();
    let fallback;
    const branchPattern = /(?:\bcase\s+([^:]+)|\bdefault)\s*:\s*(?:return\s+)?([^]*?)\s*(?=\bcase\s+\.|\bdefault\s*:|$)/g;
    for (const [, names, expression] of switchBody.matchAll(branchPattern)) {
        if (names === undefined) {
            fallback = expression;
            continue;
        }
        for (const name of names.split(',')) branches.set(name.trim().replace(/^\./, ''), expression);
    }

    const values = new Map();
    for (const { name, id } of cases) {
        const expression = branches.get(name) ?? fallback;
        if (expression === undefined) failMoved(file, `a branch for .${name} in AIProvider.${property}`);
        const value = parseSwiftValue(expression, id);
        if (value === undefined) {
            failMoved(file, `a plain value for .${name} in AIProvider.${property} (found \`${expression}\`)`);
        }
        values.set(id, value);
    }
    return values;
}

/** Read the provider ids and the requested properties of one `enum AIProvider`. */
function parseSwiftProviders(file, properties = []) {
    const enumBody = swiftBlock(stripSwiftComments(read(file)), /\benum\s+AIProvider\b[^{]*\{/);
    if (enumBody === null) failMoved(file, 'enum AIProvider');

    const cases = parseSwiftCases(file, enumBody);
    return {
        ids: cases.map(({ id }) => id),
        fields: new Map(properties.map((property) => [
            property,
            parseSwiftProperty(file, enumBody, cases, property)
        ]))
    };
}

// --- HTML ------------------------------------------------------------------

const readHTML = (file) => read(file).replace(/<!--[^]*?-->/g, '');

/** Read the option values of the select with this id, in page order. */
function parseOptionValues(file, selectId) {
    const select = readHTML(file).match(
        new RegExp(`<select\\b[^>]*\\sid="${selectId}"[^>]*>([^]*?)</select>`)
    );
    if (!select) failMoved(file, `<select id="${selectId}">`);
    return [...select[1].matchAll(/<option\b[^>]*>/g)].map(
        ([tag]) => tag.match(/\svalue="([^"]*)"/)?.[1] ?? `(no value: ${tag})`
    );
}

// --- Provider tables -------------------------------------------------------

describe('AI provider tables', () => {
    it('files every JavaScript provider under its own id', () => {
        assertNoProblems(
            Object.entries(AI_PROVIDERS)
                .filter(([key, provider]) => provider.id !== key)
                .map(([key, provider]) => `${JS_TABLE}: AI_PROVIDERS.${key} has the id "${provider.id}"`)
        );
    });

    for (const file of SWIFT_FILES) {
        it(`lists the same providers in ${file}`, () => {
            assert.deepEqual(
                parseSwiftProviders(file).ids.toSorted(),
                PROVIDER_IDS.toSorted(),
                `enum AIProvider in ${file} and AI_PROVIDERS in ${JS_TABLE} list different providers`
            );
        });

        it(`gives every provider the same details in ${file}`, () => {
            const { fields } = parseSwiftProviders(file, SHARED_FIELDS.map(([, property]) => property));
            const problems = [];
            for (const [field, property] of SHARED_FIELDS) {
                for (const id of PROVIDER_IDS) {
                    const expected = AI_PROVIDERS[id][field];
                    const actual = fields.get(property).get(id);
                    if (actual === expected) continue;
                    problems.push(
                        `${id}: ${field} is "${expected}" in ${JS_TABLE} ` +
                        `but ${property} is "${actual ?? '(missing)'}" in ${file}`
                    );
                }
            }
            assertNoProblems(problems);
        });

        it(`falls back to the same default provider in ${file}`, () => {
            const source = stripSwiftComments(read(file));
            const defaults = [...source.matchAll(/\bprovider:\s*AIProvider\s*=\s*\.(\w+)/g)];
            const fallbacks = [
                ...source.matchAll(/\bAIProvider\(rawValue:[^()]*\)\s*\?\?\s*\.(\w+)/g),
                ...source.matchAll(/\?\?\s*AIProvider\.(\w+)\.rawValue\b/g)
            ];
            if (defaults.length === 0) failMoved(file, 'the default `provider: AIProvider = ...` argument');
            if (fallbacks.length === 0) failMoved(file, 'the fallback for an unknown saved provider');

            assertNoProblems(
                [...defaults, ...fallbacks]
                    .filter(([, name]) => name !== DEFAULT_AI_PROVIDER)
                    .map(([text, name]) =>
                        `${file}: \`${text}\` falls back to "${name}", but DEFAULT_AI_PROVIDER ` +
                        `in ${JS_TABLE} is "${DEFAULT_AI_PROVIDER}"`)
            );
        });
    }

    it('keeps Perplexity as the default provider', () => {
        // Keys saved before there was a choice of provider belong to Perplexity.
        assert.equal(DEFAULT_AI_PROVIDER, 'perplexity', `DEFAULT_AI_PROVIDER changed in ${JS_TABLE}`);
    });

    it('stores each key under the same Keychain name in the app and the extension', () => {
        const [app, extension] = SWIFT_FILES.map(
            (file) => parseSwiftProviders(file, ['keychainKey']).fields.get('keychainKey')
        );
        const problems = [];
        for (const id of new Set([...app.keys(), ...extension.keys()])) {
            if (app.get(id) === extension.get(id)) continue;
            problems.push(
                `${id}: keychainKey is "${app.get(id) ?? '(missing)'}" in ${APP_SWIFT} ` +
                `but "${extension.get(id) ?? '(missing)'}" in ${EXTENSION_SWIFT}`
            );
        }
        assertNoProblems(problems);
    });

    for (const [file, selectId] of [[POPUP_HTML, 'aiProvider'], [NEWTAB_HTML, 'providerSelect']]) {
        it(`offers every provider, in order, in #${selectId}`, () => {
            assert.deepEqual(
                parseOptionValues(file, selectId),
                PROVIDER_IDS,
                `The options of #${selectId} in ${file} differ from AI_PROVIDERS in ${JS_TABLE}`
            );
        });
    }

    it('offers each default model among the model presets', async (t) => {
        // Read dynamically: a static import of a missing export would fail the whole file.
        const { PROVIDER_MODEL_PRESETS: presets } = await import(
            '../Shared (Extension)/Resources/nova-shared.js'
        );
        if (presets === undefined) {
            t.skip('nova-shared.js does not export PROVIDER_MODEL_PRESETS');
            return;
        }

        const problems = Object.keys(presets)
            .filter((id) => !PROVIDER_IDS.includes(id))
            .map((id) => `${id}: PROVIDER_MODEL_PRESETS names a provider that AI_PROVIDERS in ${JS_TABLE} does not`);
        for (const [id, { defaultModel }] of Object.entries(AI_PROVIDERS)) {
            // A custom provider has no default model; the person types one.
            if (!defaultModel) continue;
            const models = (presets[id] ?? []).map((preset) => preset.id);
            if (models.includes(defaultModel)) continue;
            problems.push(
                `${id}: defaultModel "${defaultModel}" is not one of its PROVIDER_MODEL_PRESETS ` +
                `in ${JS_TABLE} (${models.join(', ') || 'none'})`
            );
        }
        assertNoProblems(problems);
    });
});

// --- Origins ---------------------------------------------------------------

/** Providers with a fixed address. A custom provider's address is typed by the person. */
const FIXED_PROVIDERS = Object.values(AI_PROVIDERS).filter(({ id }) => id !== 'custom');

/**
 * Whether a host pattern names this host, exactly or as `*.example.com`. A bare `*` does not
 * count: `connect-src` ends in `https://*` for custom providers, so accepting it would let any
 * provider through and this check would stop comparing anything.
 */
function namesHost(pattern, host) {
    return pattern === host || (pattern.startsWith('*.') && host.endsWith(pattern.slice(1)));
}

/** Whether a manifest match pattern such as `https://api.example.com/*` covers the URL's origin. */
function matchPatternCovers(pattern, url) {
    const [, scheme, host] = pattern.match(/^(\*|https?):\/\/([^/]+)\/\*$/) ?? [];
    if (!host) return false;
    // Unlike a CSP source, the match pattern `*.example.com` also covers example.com itself.
    return (scheme === '*' || `${scheme}:` === url.protocol)
        && (namesHost(host, url.hostname) || namesHost(host, url.host) || host === `*.${url.hostname}`);
}

/** Whether a CSP source such as `https://api.example.com` covers the URL's origin. */
function cspSourceCovers(source, url) {
    const [, scheme, host, port] = source.match(/^(https?):\/\/([^/:]+)(?::(\d+|\*))?\/?$/) ?? [];
    if (!host || `${scheme}:` !== url.protocol || !namesHost(host, url.hostname)) return false;

    const defaultPort = url.protocol === 'https:' ? '443' : '80';
    return port === '*' || (port ?? defaultPort) === (url.port || defaultPort);
}

/** Read what a page may connect to: `connect-src`, or `default-src` when it has none. */
function parseConnectSources(file) {
    const policies = [...readHTML(file).matchAll(/<meta\b[^>]*>/g)]
        .map(([tag]) => tag)
        .filter((tag) => /\shttp-equiv="Content-Security-Policy"/i.test(tag))
        .map((tag) => tag.match(/\scontent="([^"]*)"/)?.[1]);
    if (policies.length !== 1 || !policies[0]) {
        // A page that lost its policy is a regression in the page, so do not blame this test alone.
        assert.fail(
            `${file}: expected exactly one Content-Security-Policy <meta> with a content attribute, ` +
            `found ${policies.length}. The page must keep its policy; if the policy now lives ` +
            'somewhere else, Tests/provider-parity.test.mjs needs updating to read it.'
        );
    }

    const directives = new Map();
    for (const directive of policies[0].split(';')) {
        const [name, ...sources] = directive.trim().split(/\s+/);
        // Browsers keep the first of two directives with the same name.
        if (name && !directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources);
    }
    const sources = directives.get('connect-src') ?? directives.get('default-src');
    if (!sources) failMoved(file, 'a connect-src or default-src directive');
    return sources;
}

describe('AI provider origins', () => {
    it('has a host permission for every provider', () => {
        const patterns = JSON.parse(read(MANIFEST)).host_permissions ?? [];
        assertNoProblems(
            FIXED_PROVIDERS
                .filter(({ defaultBaseURL }) =>
                    !patterns.some((pattern) => matchPatternCovers(pattern, new URL(defaultBaseURL))))
                .map(({ id, defaultBaseURL }) =>
                    `${id}: defaultBaseURL "${defaultBaseURL}" in ${JS_TABLE} has no entry ` +
                    `for ${new URL(defaultBaseURL).origin} in host_permissions in ${MANIFEST}`)
        );
    });

    it('lets the new tab page connect to every provider', () => {
        const sources = parseConnectSources(NEWTAB_HTML);
        assertNoProblems(
            FIXED_PROVIDERS
                .filter(({ defaultBaseURL }) =>
                    !sources.some((source) => cspSourceCovers(source, new URL(defaultBaseURL))))
                .map(({ id, defaultBaseURL }) =>
                    `${id}: defaultBaseURL "${defaultBaseURL}" in ${JS_TABLE} has no entry ` +
                    `for ${new URL(defaultBaseURL).origin} in connect-src in ${NEWTAB_HTML}`)
        );
    });

    it('keeps the popup from connecting to anything but the extension', () => {
        // The popup asks the background script, which holds the key and makes the request.
        const wider = parseConnectSources(POPUP_HTML).filter(
            (source) => !["'self'", "'none'"].includes(source.toLowerCase())
        );
        assert.deepEqual(
            wider,
            [],
            `${POPUP_HTML} may connect to ${wider.join(' ')}; provider requests belong in background.js`
        );
    });
});
