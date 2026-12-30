import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DOC_FILES = [
    'docs/ROADMAP.md',
    'docs/development.md',
    'docs/RELEASING.md',
    'README.md',
    'AGENTS.md',
    'PRIVACY_POLICY.md'
];

const EXTERNAL_OR_ANCHOR_RE = /^(?:https?:|mailto:|#)/i;
const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** Extracts relative file/directory targets from Markdown links outside fenced code blocks. */
function extractRelativeLinks(markdown) {
    const withoutFences = markdown.replace(/```[\s\S]*?```/g, '');
    const links = [];
    for (const match of withoutFences.matchAll(MARKDOWN_LINK_RE)) {
        const rawTarget = match[1].trim();
        if (!rawTarget || EXTERNAL_OR_ANCHOR_RE.test(rawTarget)) continue;
        const pathWithoutAnchor = rawTarget.split('#')[0].split('?')[0];
        if (!pathWithoutAnchor) continue;
        links.push({
            raw: rawTarget,
            decoded: decodeURIComponent(pathWithoutAnchor)
        });
    }
    return links;
}

describe('documentation links and referenced repository paths', () => {
    for (const relativeDocPath of DOC_FILES) {
        it(`${relativeDocPath} has only valid relative Markdown links`, () => {
            const fullDocPath = resolve(root, relativeDocPath);
            assert.ok(existsSync(fullDocPath), `expected doc to exist: ${relativeDocPath}`);
            const content = readFileSync(fullDocPath, 'utf8');
            const docDir = dirname(fullDocPath);

            for (const link of extractRelativeLinks(content)) {
                const resolvedTarget = resolve(docDir, link.decoded);
                assert.ok(
                    resolvedTarget.startsWith(root),
                    `${relativeDocPath}: link ${link.raw} escapes repository root`
                );
                assert.ok(
                    existsSync(resolvedTarget),
                    `${relativeDocPath}: broken relative link ${link.raw} -> ${resolvedTarget}`
                );
            }
        });
    }

    it('key repo paths referenced in roadmap, development, and release docs exist', () => {
        const referencedPaths = [
            '.github/version.json',
            '.github/workflows/e2e.yml',
            '.github/workflows/page-summary-tests.yml',
            '.github/workflows/release-checks.yml',
            '.github/workflows/testflight.yml',
            '.github/workflows/version.yml',
            'Nova.xcodeproj/project.pbxproj',
            'Shared (App)/AppConfig.swift',
            'Shared (App)/SearchService.swift',
            'Shared (Extension)/Models/PageSummary.swift',
            'Shared (Extension)/Resources/manifest.json',
            'Shared (Extension)/Resources/nova-shared.js',
            'Shared (Extension)/Services/APIService.swift',
            'Tests/e2e/browser-shim.mjs',
            'Tests/e2e/extension.e2e.mjs',
            'Tests/fixtures/address-cases.json',
            'Tests/release-preflight.test.mjs',
            'Tests/xcode-test-membership.test.mjs',
            'macOS (App)/ExportOptions-AppStore.plist',
            'macOS (App)/NovaExtension.entitlements',
            'macOS (Extension)/Info.plist',
            'macOS (Extension)/NovaExtension.entitlements',
            'scripts/app_store_screenshots.sh',
            'scripts/e2e',
            'scripts/resolve-asc-build-number.mjs',
            'PRIVACY_POLICY.md'
        ];

        for (const repoPath of referencedPaths) {
            assert.ok(existsSync(resolve(root, repoPath)), `referenced path missing: ${repoPath}`);
        }
    });

    it('docs/development.md documents all 6 AI providers defined in nova-shared.js', () => {
        const devDoc = readFileSync(resolve(root, 'docs/development.md'), 'utf8');
        for (const provider of ['perplexity', 'openai', 'anthropic', 'google', 'openrouter', 'custom']) {
            assert.ok(
                devDoc.includes(`\`${provider}\``),
                `docs/development.md should document provider \`${provider}\``
            );
        }
    });
});
