// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
    changedKeys,
    normalizeProperties,
    selectPixmap,
} from '../../src/core/statusNotifierState.js';

const px = (w, h = w, fill = 0) => [w, h, new Uint8Array(w * h * 4).fill(fill)];

const FULL = {
    Id: 'chat',
    Title: 'Chat',
    Status: 'NeedsAttention',
    IconThemePath: '/opt/chat/icons',
    IconName: 'chat-icon',
    IconPixmap: [px(32), px(16)],
    OverlayIconName: 'emblem',
    OverlayIconPixmap: [],
    AttentionIconName: 'chat-urgent',
    AttentionIconPixmap: [px(22)],
};

test('a complete property set is normalized without problems', () => {
    const {state, problems} = normalizeProperties(FULL);
    assert.deepEqual(problems, []);
    assert.equal(state.id, 'chat');
    assert.equal(state.status, 'NeedsAttention');
    assert.equal(state.icon.name, 'chat-icon');
    assert.deepEqual(state.icon.pixmaps.map(p => p.width), [16, 32], 'sorted ascending');
    assert.equal(state.attentionIcon.name, 'chat-urgent');
    assert.equal(state.attentionIcon.pixmaps[0].width, 22);
    assert.equal(state.overlayIcon.name, 'emblem');
    assert.equal(state.iconThemePath, '/opt/chat/icons');
});

test('missing properties get safe defaults', () => {
    const {state, problems} = normalizeProperties({IconName: 'x'});
    assert.deepEqual(problems, []);
    assert.equal(state.status, 'Active');
    assert.equal(state.title, '');
    assert.deepEqual(state.overlayIcon, {name: '', pixmaps: []});
});

test('non-object input does not throw', () => {
    for (const raw of [null, undefined, 42, 'x']) {
        const {state, problems} = normalizeProperties(raw);
        assert.equal(state.status, 'Active');
        assert.ok(problems.some(p => /no icon/.test(p)));
    }
});

test('all three statuses are accepted; unknown status falls back to Active', () => {
    for (const s of ['Active', 'Passive', 'NeedsAttention'])
        assert.equal(normalizeProperties({IconName: 'x', Status: s}).state.status, s);
    const {state, problems} = normalizeProperties({IconName: 'x', Status: 'Bogus'});
    assert.equal(state.status, 'Active');
    assert.match(problems[0], /Status has unknown value "Bogus"/);
});

test('wrong types are corrected and reported', () => {
    const {state, problems} = normalizeProperties({
        IconName: 7, Title: ['x'], IconPixmap: px(4),
    });
    assert.equal(state.icon.name, '');
    assert.equal(state.title, '');
    for (const re of [/IconName/, /Title/, /no icon/])
        assert.ok(problems.some(p => re.test(p)), re.source);
});

test('malformed pixmaps are dropped, valid ones kept', () => {
    const {state, problems} = normalizeProperties({
        IconPixmap: [
            px(16),
            [16, 16, new Uint8Array(10)],      // wrong length
            [0, 0, new Uint8Array(0)],          // zero size
            [4096, 1, new Uint8Array(16384)],   // too large
            [16, 16, [1, 2, 3]],                 // not bytes
            'garbage',
        ],
    });
    assert.equal(state.icon.pixmaps.length, 1);
    assert.match(problems.join(), /IconPixmap: dropped 5 malformed/);
});

test('an item with only a pixmap has an icon', () => {
    const {problems} = normalizeProperties({IconPixmap: [px(16)]});
    assert.deepEqual(problems, []);
});

test('problems never contain property values other than short status text', () => {
    const {problems} = normalizeProperties({IconName: ['Secret Sender'], Title: 42});
    assert.doesNotMatch(problems.join(' '), /Secret|secret/);
});

test('selectPixmap picks the smallest sufficient pixmap, else the largest', () => {
    const {state} = normalizeProperties({IconPixmap: [px(64), px(16), px(32)]});
    const list = state.icon.pixmaps;
    assert.equal(selectPixmap(list, 16).width, 16);
    assert.equal(selectPixmap(list, 20).width, 32);
    assert.equal(selectPixmap(list, 48).width, 64);
    assert.equal(selectPixmap(list, 128).width, 64);
    assert.equal(selectPixmap([], 16), null);
    assert.equal(selectPixmap(undefined, 16), null);
});

test('changedKeys reports only what changed', () => {
    const a = normalizeProperties(FULL).state;
    const b = normalizeProperties(FULL).state;
    assert.deepEqual(changedKeys(a, b), []);

    const c = normalizeProperties({...FULL, Status: 'Active', IconName: 'other'}).state;
    assert.deepEqual(changedKeys(a, c).sort(), ['icon', 'status']);

    const d = normalizeProperties({...FULL, IconPixmap: [px(16, 16, 1), px(32)]}).state;
    assert.deepEqual(changedKeys(a, d), ['icon'], 'pixel data change detected');

    assert.deepEqual(changedKeys(null, a), Object.keys(a));
});
