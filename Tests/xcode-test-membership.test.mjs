import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const project = readFileSync(new URL('Nova.xcodeproj/project.pbxproj', root), 'utf8');
const scheme = readFileSync(
    new URL('Nova.xcodeproj/xcshareddata/xcschemes/Nova%20(macOS).xcscheme', root), 'utf8'
);

for (const target of ['NovaTests', 'NovaExtensionTests']) {
    test(`${target} runs every test file in its folder`, () => {
        const files = readdirSync(new URL(`${target}/`, root)).filter(name => name.endsWith('Tests.swift'));
        assert.ok(files.length > 0);

        const exceptions = [...project.matchAll(/membershipExceptions = \(([^)]*)\)/g)].map(match => match[1]).join();
        assert.deepEqual(files.filter(name => exceptions.includes(name)), []);

        const testable = scheme.match(/<TestableReference[\s\S]*?<\/TestableReference>/g)
            .find(entry => entry.includes(`BlueprintName = "${target}"`));
        assert.match(testable ?? '', /skipped = "NO"/);
    });
}
