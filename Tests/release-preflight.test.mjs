// Release preflight for the macOS TestFlight upload (issue #63).
//
// The gates in issue #63 that need Apple credentials can only be closed on an
// authorized Mac. Everything around them can be checked in the open: the
// bundle IDs, the signing team, the version fields, the export options and
// the canonical metadata all travel with the source, and the repository
// already knows what they must be. These checks read the shipped files and
// fail when one of them drifts, so the credential-gated archive is the only
// thing left to do by hand.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const APP_BUNDLE_ID = 'andrewbierman.nova';
const EXTENSION_BUNDLE_ID = 'andrewbierman.nova.Extension';
const TEAM_ID = '666HGMV2LU';
const PRIVACY_POLICY_URL = 'https://biermancollective.com/privacy-policy';
const SUPPORT_URL = 'https://github.com/andrew-bierman/nova/issues';

const read = (relativePath) => readFileSync(resolve(root, relativePath), 'utf8');

// --- project.pbxproj -------------------------------------------------------

/** Read the build settings of every XCBuildConfiguration, keyed by its identifier. */
function parseBuildConfigurations(pbxproj) {
    const configurations = new Map();
    const lines = pbxproj.split('\n');

    for (let index = 0; index < lines.length; index += 1) {
        const header = lines[index].match(/^\t\t([0-9A-F]{24}) \/\* (Debug|Release) \*\/ = \{$/);
        if (!header) continue;

        const [, identifier, name] = header;
        const settings = {};
        let cursor = index + 1;
        for (; cursor < lines.length; cursor += 1) {
            const line = lines[cursor];
            if (line === '\t\t\t};') break;
            const setting = line.match(/^\t{4}([A-Za-z_][A-Za-z0-9_]*) = (.+);$/);
            if (setting) settings[setting[1]] = setting[2].replace(/^"(.*)"$/, '$1');
        }
        configurations.set(identifier, { name, settings });
        index = cursor;
    }

    return configurations;
}

/** Map every native target name to its Debug and Release build settings. */
function parseTargets(pbxproj) {
    const configurations = parseBuildConfigurations(pbxproj);
    const targets = new Map();

    // Each configuration list names the two configuration identifiers of a target.
    const lists = new Map();
    const listPattern = /^\t\t([0-9A-F]{24}) \/\* Build configuration list for PBXNativeTarget "([^"]+)" \*\/ = \{$([^]*?)\n\t\t\};$/gm;
    for (const match of pbxproj.matchAll(listPattern)) {
        const identifiers = [...match[3].matchAll(/([0-9A-F]{24}) \/\* (?:Debug|Release) \*\//g)].map(
            (entry) => entry[1]
        );
        lists.set(match[1], identifiers);
    }

    // Each native target points at one configuration list.
    const targetPattern = /^\t\t([0-9A-F]{24}) \/\* ([^*]+) \*\/ = \{\n\t\t\tisa = PBXNativeTarget;([^]*?)\n\t\t\};$/gm;
    for (const match of pbxproj.matchAll(targetPattern)) {
        const name = match[2];
        const listReference = match[3].match(/buildConfigurationList = ([0-9A-F]{24})/);
        if (!listReference) continue;
        const entries = new Map();
        for (const identifier of lists.get(listReference[1]) ?? []) {
            const configuration = configurations.get(identifier);
            if (configuration) entries.set(configuration.name, configuration.settings);
        }
        targets.set(name, entries);
    }

    return targets;
}

const pbxproj = read('Nova.xcodeproj/project.pbxproj');
const targets = parseTargets(pbxproj);

const macOSApp = targets.get('Nova (macOS)');
const macOSExtension = targets.get('Nova Extension (macOS)');

function settingsFor(target, key) {
    assert.ok(target, 'the target is in the project');
    const values = new Set();
    for (const [name, settings] of target) {
        assert.ok(settings[key], `${name} sets ${key}`);
        values.add(settings[key]);
    }
    assert.equal(values.size, 1, `${key} is the same in every configuration`);
    return [...values][0];
}

// --- plists -----------------------------------------------------------------

/** Read the simple key and value pairs of a property list. */
function parsePlist(plist) {
    const values = new Map();
    const pattern = /<key>([^<]+)<\/key>\s*<(string|true|false)>([^<]*)<\/\2>|<key>([^<]+)<\/key>\s*<(true|false)\/>/g;
    for (const match of plist.matchAll(pattern)) {
        const key = match[1] ?? match[4];
        const value = match[3] !== undefined ? match[3] : match[5];
        values.set(key, value);
    }
    return values;
}

const exportOptions = parsePlist(read('macOS (App)/ExportOptions-AppStore.plist'));
const extensionInfo = parsePlist(read('macOS (Extension)/Info.plist'));

/** Read a nested key of a property list, such as SFSafariWebExtension.BundleIdentifier. */
function nestedPlistValue(plist, path) {
    let rest = plist;
    for (const key of path) {
        const marker = `<key>${key}</key>`;
        const start = rest.indexOf(marker);
        if (start === -1) return undefined;
        rest = rest.slice(start + marker.length);
        const end = rest.indexOf('</dict>');
        const scope = end === -1 ? rest : rest.slice(0, end);
        const value = scope.match(/<(string|true|false)>([^<]*)<\/\1>|<(true|false)\/>/);
        if (!value) return undefined;
        if (path.indexOf(key) === path.length - 1) return value[2] !== undefined ? value[2] : value[3];
    }
    return undefined;
}

// --- checks -----------------------------------------------------------------

describe('macOS release preflight', () => {
    it('gives the macOS app and its extension the App Store Connect bundle IDs', () => {
        assert.equal(settingsFor(macOSApp, 'PRODUCT_BUNDLE_IDENTIFIER'), APP_BUNDLE_ID);
        assert.equal(settingsFor(macOSExtension, 'PRODUCT_BUNDLE_IDENTIFIER'), EXTENSION_BUNDLE_ID);
        assert.ok(
            EXTENSION_BUNDLE_ID.startsWith(`${APP_BUNDLE_ID}.`),
            'the extension bundle ID stays under the app bundle ID'
        );
    });

    it('signs both macOS targets automatically with the release team', () => {
        assert.equal(settingsFor(macOSApp, 'CODE_SIGN_STYLE'), 'Automatic');
        assert.equal(settingsFor(macOSExtension, 'CODE_SIGN_STYLE'), 'Automatic');
        assert.equal(settingsFor(macOSApp, 'DEVELOPMENT_TEAM'), TEAM_ID);
        assert.equal(settingsFor(macOSExtension, 'DEVELOPMENT_TEAM'), TEAM_ID);
    });

    it('keeps the extension manifest version equal to the app version', () => {
        const manifest = JSON.parse(read('Shared (Extension)/Resources/manifest.json'));
        assert.equal(manifest.version, settingsFor(macOSApp, 'MARKETING_VERSION'));
        assert.equal(manifest.version, settingsFor(macOSExtension, 'MARKETING_VERSION'));
        assert.match(manifest.version, /^\d+\.\d+\.\d+$/, 'the manifest reads a version');
    });

    it('declares both version fields so a tag cannot leave the manifest behind', () => {
        const config = JSON.parse(read('.github/version.json'));
        const files = config.files.map((entry) => entry.file);
        assert.ok(files.includes('Nova.xcodeproj/project.pbxproj'), 'the app version is declared');
        assert.ok(
            files.includes('Shared (Extension)/Resources/manifest.json'),
            'the extension manifest version is declared'
        );
    });

    it('exports to App Store Connect with automatic signing for the release team', () => {
        assert.equal(exportOptions.get('destination'), 'upload');
        assert.equal(exportOptions.get('method'), 'app-store-connect');
        assert.equal(exportOptions.get('signingStyle'), 'automatic');
        assert.equal(exportOptions.get('teamID'), TEAM_ID);
        assert.equal(exportOptions.get('uploadSymbols'), 'true');
        assert.equal(exportOptions.get('stripSwiftSymbols'), 'true');
    });

    it('identifies the Safari web extension by the built product bundle identifier', () => {
        assert.equal(nestedPlistValue(read('macOS (Extension)/Info.plist'), ['SFSafariWebExtension', 'BundleIdentifier']), '$(PRODUCT_BUNDLE_IDENTIFIER)');
        assert.equal(extensionInfo.get('NSExtensionPointIdentifier'), 'com.apple.Safari.web-extension');
    });

    it('declares export compliance on both macOS bundles', () => {
        assert.equal(settingsFor(macOSApp, 'INFOPLIST_KEY_ITSAppUsesNonExemptEncryption'), 'NO');
        assert.equal(extensionInfo.get('ITSAppUsesNonExemptEncryption'), 'false');
    });

    it('keeps the sandbox and network entitlements both targets need', () => {
        for (const path of ['macOS (App)/NovaExtension.entitlements', 'macOS (Extension)/NovaExtension.entitlements']) {
            const entitlements = parsePlist(read(path));
            assert.equal(entitlements.get('com.apple.security.app-sandbox'), 'true', `${path} sandboxes the app`);
            assert.equal(entitlements.get('com.apple.security.network.client'), 'true', `${path} allows the API calls`);
        }
    });

    it('keeps the app configuration equal to the project settings', () => {
        const appConfig = read('Shared (App)/AppConfig.swift');
        assert.ok(appConfig.includes(`bundleId = "${APP_BUNDLE_ID}"`), 'the app config names the app bundle ID');
        assert.ok(appConfig.includes(`developerTeam = "${TEAM_ID}"`), 'the app config names the signing team');
    });

    it('keeps the canonical privacy policy and support URLs in the code and the docs', () => {
        const appConfig = read('Shared (App)/AppConfig.swift');
        const releasing = read('docs/RELEASING.md');
        for (const url of [PRIVACY_POLICY_URL, SUPPORT_URL]) {
            assert.ok(appConfig.includes(url), `the app config names ${url}`);
            assert.ok(releasing.includes(url), `the release runbook names ${url}`);
        }
    });

    it('keeps the release runbook and the roadmap on the same bundle IDs', () => {
        const releasing = read('docs/RELEASING.md');
        const roadmap = read('docs/ROADMAP.md');
        assert.ok(releasing.includes(APP_BUNDLE_ID), 'the runbook names the app bundle ID');
        assert.ok(releasing.includes(EXTENSION_BUNDLE_ID), 'the runbook names the extension bundle ID');
        assert.ok(roadmap.includes(APP_BUNDLE_ID), 'the roadmap names the app bundle ID');
    });
});
