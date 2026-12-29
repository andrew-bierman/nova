import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DOC_FILES = [
    'docs/ROADMAP.md',
    'docs/development.md',
    'docs/RELEASING.md'
];

const REFERENCED_WORKFLOWS = [
    '.github/workflows/e2e.yml',
    '.github/workflows/page-summary-tests.yml',
    '.github/workflows/release-checks.yml',
    '.github/workflows/testflight.yml',
    '.github/workflows/version.yml'
];

const KEY_SCRIPTS_AND_TESTS = [
    'Tests/release-preflight.test.mjs',
    'Tests/xcode-test-membership.test.mjs',
    'Tests/multi-provider.test.mjs',
    'Tests/dialogs.test.mjs',
    'Tests/markdown-renderer.test.mjs',
    'Tests/docs-links.test.mjs',
    'Tests/e2e/extension.e2e.mjs',
    'Tests/e2e/browser-shim.mjs',
    'Tests/fixtures/address-cases.json',
    'scripts/e2e',
    'scripts/resolve-asc-build-number.mjs',
    'scripts/app_store_screenshots.sh'
];

/**
 * Strips fenced code blocks (``` or ~~~) while preserving line numbers so link
 * diagnostics point to the exact line in the source file.
 */
function stripFencedCodeBlocks(markdown) {
    const lines = markdown.split(/\r?\n/);
    let fenceChar = null;
    let fenceLen = 0;

    return lines.map((line) => {
        if (fenceChar === null) {
            const open = line.match(/^\s{0,3}(`{3,}|~{3,})/);
            if (open) {
                fenceChar = open[1][0];
                fenceLen = open[1].length;
                return '';
            }
            return line;
        }

        const closePattern = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
        if (closePattern.test(line)) {
            fenceChar = null;
            fenceLen = 0;
        }
        return '';
    }).join('\n');
}

/**
 * Skips an inline code span starting at `start` (a backtick) and returns the
 * index immediately after the closing backtick run (or end of string).
 */
function skipInlineCode(text, start) {
    let ticks = 0;
    while (start + ticks < text.length && text[start + ticks] === '`') {
        ticks += 1;
    }
    const closer = '`'.repeat(ticks);
    let cursor = start + ticks;
    while (cursor < text.length) {
        const hit = text.indexOf(closer, cursor);
        if (hit === -1) return text.length;
        const after = hit + ticks;
        const prevIsTick = hit > start + ticks && text[hit - 1] === '`';
        const nextIsTick = after < text.length && text[after] === '`';
        if (!prevIsTick && !nextIsTick) return after;
        cursor = hit + 1;
    }
    return text.length;
}

/**
 * Extracts inline Markdown link targets `[label](target)` outside fenced code
 * blocks and inline code spans, preserving code spans inside link labels.
 */
function extractMarkdownLinks(markdown) {
    const cleaned = stripFencedCodeBlocks(markdown);
    const links = [];
    let line = 1;
    let i = 0;

    while (i < cleaned.length) {
        const ch = cleaned[i];
        if (ch === '\n') {
            line += 1;
            i += 1;
            continue;
        }
        if (ch === '\\') {
            i += 2;
            continue;
        }
        if (ch === '`') {
            const end = skipInlineCode(cleaned, i);
            line += cleaned.slice(i, end).split('\n').length - 1;
            i = end;
            continue;
        }
        if (ch !== '[') {
            i += 1;
            continue;
        }

        const startLine = line;
        let depth = 1;
        let j = i + 1;
        while (j < cleaned.length && depth > 0) {
            if (cleaned[j] === '\\') {
                j += 2;
                continue;
            }
            if (cleaned[j] === '`') {
                j = skipInlineCode(cleaned, j);
                continue;
            }
            if (cleaned[j] === '[') depth += 1;
            else if (cleaned[j] === ']') depth -= 1;
            j += 1;
        }

        if (depth !== 0 || cleaned[j] !== '(') {
            i += 1;
            continue;
        }

        const label = cleaned.slice(i + 1, j - 1);
        let k = j + 1;
        while (k < cleaned.length && (cleaned[k] === ' ' || cleaned[k] === '\t')) k += 1;

        let target = '';
        if (cleaned[k] === '<') {
            const closeAngle = cleaned.indexOf('>', k + 1);
            if (closeAngle !== -1) {
                target = cleaned.slice(k + 1, closeAngle).trim();
                const closeParen = cleaned.indexOf(')', closeAngle + 1);
                k = closeParen === -1 ? cleaned.length : closeParen + 1;
            } else {
                i = j + 1;
                continue;
            }
        } else {
            let parenDepth = 1;
            const targetStart = k;
            while (k < cleaned.length && parenDepth > 0) {
                if (cleaned[k] === '\\') {
                    k += 2;
                    continue;
                }
                if (cleaned[k] === '(') parenDepth += 1;
                else if (cleaned[k] === ')') parenDepth -= 1;
                k += 1;
            }
            if (parenDepth !== 0) {
                i = j + 1;
                continue;
            }
            const rawInside = cleaned.slice(targetStart, k - 1).trim();
            // Strip optional markdown link title: `path "title"` or `path 'title'`
            const titleSplit = rawInside.match(/^(\S+)(?:\s+["'(].*)?$/);
            target = titleSplit ? titleSplit[1] : rawInside;
        }

        links.push({ label, target, line: startLine });
        line += cleaned.slice(i, k).split('\n').length - 1;
        i = k;
    }

    return links;
}

function isRelativeFileLink(target) {
    if (!target || target.startsWith('#')) return false;
    if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(target)) return false;
    return true;
}

function resolveRelativeLink(docAbsPath, target) {
    const withoutAnchor = target.split('#')[0].split('?')[0];
    if (!withoutAnchor) return null;
    const decoded = decodeURIComponent(withoutAnchor);
    return resolve(dirname(docAbsPath), decoded);
}

describe('documentation link extractor', () => {
    it('ignores fenced code blocks, inline code examples, external URLs, and anchor-only links', () => {
        const sample = [
            'Check `[fake](does-not-exist.md)` inline.',
            '```markdown',
            '[fenced](also-missing.md)',
            '```',
            '~~~sh',
            '[tilde](missing-tilde.md)',
            '~~~',
            '[External](https://example.com/a) [Mail](mailto:a@b.com) [Anchor](#section)',
            '[`code-label`](../Shared%20%28Extension%29/Resources/manifest.json#top)'
        ].join('\n');

        const relativeLinks = extractMarkdownLinks(sample).filter((l) => isRelativeFileLink(l.target));
        assert.equal(relativeLinks.length, 1);
        assert.equal(relativeLinks[0].target, '../Shared%20%28Extension%29/Resources/manifest.json#top');
    });

    it('strips anchors, decodes percent-encoded paths, and strips optional link titles', () => {
        const sample = [
            '[Runbook](RELEASING.md#versions "Release Runbook")',
            '[Manifest](../Shared%20%28Extension%29/Resources/manifest.json#L1)'
        ].join('\n');

        const docPath = resolve(root, 'docs/ROADMAP.md');
        const resolved = extractMarkdownLinks(sample)
            .filter((l) => isRelativeFileLink(l.target))
            .map((l) => relative(root, resolveRelativeLink(docPath, l.target)));

        assert.deepEqual(resolved, [
            'docs/RELEASING.md',
            'Shared (Extension)/Resources/manifest.json'
        ]);
    });
});

describe('documentation relative links and referenced repository files', () => {
    for (const docRelPath of DOC_FILES) {
        it(`resolves every relative markdown link in ${docRelPath}`, () => {
            const docAbsPath = resolve(root, docRelPath);
            assert.ok(existsSync(docAbsPath), `${docRelPath} must exist`);

            const content = readFileSync(docAbsPath, 'utf8');
            const relativeLinks = extractMarkdownLinks(content).filter((l) => isRelativeFileLink(l.target));
            assert.ok(relativeLinks.length > 0, `${docRelPath} should contain relative links to verify`);

            for (const link of relativeLinks) {
                const resolved = resolveRelativeLink(docAbsPath, link.target);
                assert.ok(resolved, `${docRelPath}:${link.line} has empty link path for "${link.target}"`);
                assert.ok(
                    resolved === root || resolved.startsWith(root + sep),
                    `${docRelPath}:${link.line} link "${link.target}" escapes repository root`
                );
                assert.ok(
                    existsSync(resolved),
                    `${docRelPath}:${link.line} broken relative link [${link.label}](${link.target}) -> ${relative(root, resolved)}`
                );
                assert.ok(
                    statSync(resolved).isFile(),
                    `${docRelPath}:${link.line} relative link [${link.label}](${link.target}) must target a file`
                );
            }
        });
    }

    it('contains all referenced GitHub Actions workflow files', () => {
        for (const workflowPath of REFERENCED_WORKFLOWS) {
            const absPath = resolve(root, workflowPath);
            assert.ok(existsSync(absPath) && statSync(absPath).isFile(), `missing workflow file: ${workflowPath}`);
        }
    });

    it('contains all referenced key test files and scripts', () => {
        for (const scriptPath of KEY_SCRIPTS_AND_TESTS) {
            const absPath = resolve(root, scriptPath);
            assert.ok(existsSync(absPath) && statSync(absPath).isFile(), `missing script/test file: ${scriptPath}`);
        }
    });
});
