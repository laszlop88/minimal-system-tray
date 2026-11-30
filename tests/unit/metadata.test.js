// SPDX-License-Identifier: GPL-3.0-or-later
//
// Validates metadata.json against the decisions in ADR 0002 and ADR 0003.

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const metadata = JSON.parse(
    readFileSync(new URL('../../metadata.json', import.meta.url), 'utf8'));

test('metadata.json has the agreed UUID', () => {
    assert.equal(metadata.uuid, 'minimal-system-tray@laszlop88.github.io');
});

test('metadata.json targets GNOME Shell 51 only', () => {
    assert.deepEqual(metadata['shell-version'], ['51']);
});

test('metadata.json has a name and description', () => {
    assert.equal(metadata.name, 'Minimal System Tray');
    assert.ok(metadata.description.length > 0);
});

test('metadata.json version-name matches package.json version', () => {
    const pkg = JSON.parse(
        readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    assert.equal(metadata['version-name'], pkg.version);
});
