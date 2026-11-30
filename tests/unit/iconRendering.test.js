// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
    argb32ToRgba,
    chooseIconSource,
    physicalIconSize,
    sameIconSource,
} from '../../src/core/iconRendering.js';

const pixmap = (w, fill = 0) => ({width: w, height: w, data: new Uint8Array(w * w * 4).fill(fill)});
const noNames = () => null;
const themed = name => ({kind: 'themed', name});

test('ARGB32 network order is converted to RGBA', () => {
    const argb = Uint8Array.from([
        0xff, 0x10, 0x20, 0x30, // opaque
        0x80, 0x01, 0x02, 0x03, // half transparent
    ]);
    assert.deepEqual([...argb32ToRgba(argb)], [
        0x10, 0x20, 0x30, 0xff,
        0x01, 0x02, 0x03, 0x80,
    ]);
});

test('conversion returns a new buffer and ignores a trailing partial pixel', () => {
    const argb = Uint8Array.from([1, 2, 3, 4, 9, 9]);
    const rgba = argb32ToRgba(argb);
    assert.notEqual(rgba, argb);
    assert.deepEqual([...rgba], [2, 3, 4, 1]);
    assert.deepEqual([...argb], [1, 2, 3, 4, 9, 9], 'input untouched');
});

test('physical size follows integer and fractional scales', () => {
    assert.equal(physicalIconSize(16, 1), 16);
    assert.equal(physicalIconSize(16, 2), 32);
    assert.equal(physicalIconSize(16, 1.25), 20);
    assert.equal(physicalIconSize(16, 1.5), 24);
    assert.equal(physicalIconSize(17.456, 1.75), 31, 'rounded up, never down');
    assert.equal(physicalIconSize(16.0000001, 1), 16, 'floating point noise ignored');
});

test('physical size tolerates bad input', () => {
    assert.equal(physicalIconSize(0, 2), 2);
    assert.equal(physicalIconSize(16, 0), 16);
    assert.equal(physicalIconSize(NaN, NaN), 1);
});

test('a resolvable name wins over pixmaps', () => {
    const src = chooseIconSource({name: 'app', pixmaps: [pixmap(16)]}, 16, themed);
    assert.deepEqual(src, {kind: 'themed', name: 'app'});
});

test('a file found in the item theme path is used as is', () => {
    const resolve = name => ({kind: 'file', path: `/opt/app/icons/${name}.png`});
    assert.deepEqual(chooseIconSource({name: 'app', pixmaps: []}, 16, resolve),
        {kind: 'file', path: '/opt/app/icons/app.png'});
});

test('pixmaps are used when the name does not resolve or is empty', () => {
    const icon = {name: 'unknown', pixmaps: [pixmap(16), pixmap(32), pixmap(64)]};
    assert.equal(chooseIconSource(icon, 20, noNames).pixmap.width, 32, 'smallest at least as large');
    assert.equal(chooseIconSource({...icon, name: ''}, 100, noNames).pixmap.width, 64, 'else the largest');
});

test('the resolver is not asked for an empty name', () => {
    let asked = false;
    chooseIconSource({name: '', pixmaps: [pixmap(16)]}, 16, () => {
        asked = true;
        return null;
    });
    assert.equal(asked, false);
});

test('an unresolvable name without pixmaps falls back', () => {
    assert.equal(chooseIconSource({name: 'missing', pixmaps: []}, 16, noNames).kind, 'fallback');
});

test('an icon that was not provided at all yields none', () => {
    assert.deepEqual(chooseIconSource({name: '', pixmaps: []}, 16, noNames), {kind: 'none'});
    assert.deepEqual(chooseIconSource(undefined, 16, noNames), {kind: 'none'});
});

test('sources are compared by what they draw', () => {
    assert.ok(sameIconSource(themed('a'), themed('a')));
    assert.ok(!sameIconSource(themed('a'), themed('b')));
    assert.ok(!sameIconSource(themed('a'), {kind: 'file', path: 'a'}));
    assert.ok(sameIconSource({kind: 'file', path: '/x'}, {kind: 'file', path: '/x'}));
    assert.ok(sameIconSource({kind: 'pixmap', pixmap: pixmap(16, 7)}, {kind: 'pixmap', pixmap: pixmap(16, 7)}),
        'equal pixels in different objects');
    assert.ok(!sameIconSource({kind: 'pixmap', pixmap: pixmap(16, 7)}, {kind: 'pixmap', pixmap: pixmap(16, 8)}));
    assert.ok(sameIconSource({kind: 'none'}, {kind: 'none'}));
    assert.ok(!sameIconSource(null, {kind: 'none'}));
});
