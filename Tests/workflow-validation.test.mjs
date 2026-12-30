import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = resolve(root, 'Shared (Extension)/Resources');

describe('manifest.json and GitHub Actions workflow hardening', () => {
    it('manifest.json is valid MV3 and every declared resource file exists', () => {
        const manifestPath = resolve(resourcesDir, 'manifest.json');
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

        assert.equal(manifest.manifest_version, 3);
        assert.ok(typeof manifest.name === 'string' && manifest.name.length > 0);
        assert.match(String(manifest.version), /^\d+\.\d+\.\d+$/);

        const declaredPaths = [
            ...(manifest.background?.scripts ?? []),
            ...(manifest.background?.service_worker ? [manifest.background.service_worker] : []),
            ...(manifest.action?.default_popup ? [manifest.action.default_popup] : []),
            ...(manifest.chrome_url_overrides?.newtab ? [manifest.chrome_url_overrides.newtab] : []),
            ...Object.values(manifest.icons ?? {}),
            ...(manifest.content_scripts ?? []).flatMap(entry => [
                ...(entry.js ?? []),
                ...(entry.css ?? [])
            ])
        ];

        assert.ok(declaredPaths.length > 0, 'manifest should declare extension assets');
        for (const asset of declaredPaths) {
            assert.ok(
                existsSync(resolve(resourcesDir, asset)),
                `manifest asset missing on disk: ${asset}`
            );
        }
    });

    it('CI workflows declare permissions, concurrency, and explicit timeouts on every job', () => {
        const workflows = [
            '.github/workflows/e2e.yml',
            '.github/workflows/page-summary-tests.yml',
            '.github/workflows/release-checks.yml'
        ];

        for (const workflowPath of workflows) {
            const content = readFileSync(resolve(root, workflowPath), 'utf8');
            assert.match(content, /^permissions:/m, `${workflowPath} should declare permissions`);
            assert.match(content, /^concurrency:/m, `${workflowPath} should declare concurrency`);

            const jobsIndex = content.search(/^jobs:\s*$/m);
            assert.notEqual(jobsIndex, -1, `${workflowPath} should define a jobs section`);
            const jobsBlock = content.slice(jobsIndex);
            const jobMatches = [...jobsBlock.matchAll(/^  ([a-z0-9_-]+):\s*$/gm)]
                .map(match => match[1]);
            const timeoutMatches = [...jobsBlock.matchAll(/^    timeout-minutes:\s*\d+/gm)];
            assert.ok(jobMatches.length > 0, `${workflowPath} should define at least one job`);
            assert.equal(
                timeoutMatches.length,
                jobMatches.length,
                `${workflowPath} should declare timeout-minutes on every job (${jobMatches.join(', ')})`
            );
        }
    });

    it('scripts/e2e pre-boots the ephemeral simulator before running xcodebuild', () => {
        const script = readFileSync(resolve(root, 'scripts/e2e'), 'utf8');
        const bootIndex = script.indexOf('"bootstatus"');
        const runIndex = script.lastIndexOf('run_tests(root, scratch, device)'); // the call, not the def
        assert.notEqual(bootIndex, -1, 'scripts/e2e should wait on simctl bootstatus');
        assert.notEqual(runIndex, -1, 'scripts/e2e should invoke run_tests');
        assert.ok(bootIndex < runIndex, 'scripts/e2e should pre-boot before running xcodebuild');
    });
});
