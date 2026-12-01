// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {NotificationDots, classifyArrival} from '../../src/core/notificationDots.js';
import {canonicalDesktopId} from '../../src/core/applicationIdentity.js';

function setup({focused = null} = {}) {
    const changes = [];
    const records = [];
    const logger = {};
    for (const level of ['debug', 'info', 'warn', 'error'])
        logger[level] = (message, context) => records.push({level, message, context});
    const state = {focused};
    const dots = new NotificationDots({
        isFocused: id => state.focused === id,
        onChange: (id, hasDot) => changes.push([id, hasDot]),
        logger,
    });
    return {dots, changes, records, state};
}

test('a notification for an unfocused tray app sets the dot once (FR-NDOT-01)', () => {
    const {dots, changes} = setup();
    dots.trayItemAdded('chat');
    assert.equal(dots.notificationArrived('chat'), 'set');
    assert.equal(dots.notificationArrived('chat'), 'already-set');
    assert.ok(dots.has('chat'));
    assert.deepEqual(changes, [['chat', true]]);
});

test('no dot while the app is focused (FR-NDOT-02)', () => {
    const {dots, changes} = setup({focused: 'chat'});
    dots.trayItemAdded('chat');
    assert.equal(dots.notificationArrived('chat'), 'focused');
    assert.equal(dots.has('chat'), false);
    assert.deepEqual(changes, []);
});

test('focusing the app clears its dot only (FR-NDOT-03)', () => {
    const {dots, changes} = setup();
    dots.trayItemAdded('chat');
    dots.trayItemAdded('mail');
    dots.notificationArrived('chat');
    dots.notificationArrived('mail');
    dots.focusChanged('chat');
    dots.focusChanged('chat');
    dots.focusChanged(null);
    dots.focusChanged('other');
    assert.equal(dots.has('chat'), false);
    assert.ok(dots.has('mail'));
    assert.deepEqual(changes, [['chat', true], ['mail', true], ['chat', false]]);
});

test('notifications without a tray item or an identity are ignored (FR-NDOT-04)', () => {
    const {dots, changes} = setup();
    assert.equal(dots.notificationArrived('nobody'), 'no-tray-item');
    assert.equal(dots.notificationArrived(null), 'unidentified');
    assert.equal(dots.notificationArrived(''), 'unidentified');
    dots.trayItemAdded(null);
    assert.deepEqual(changes, []);
});

test('the dot is forgotten when the last tray item goes, not before (FR-NDOT-04)', () => {
    const {dots, records} = setup();
    dots.trayItemAdded('chat');
    dots.trayItemAdded('chat');
    dots.notificationArrived('chat');
    dots.trayItemRemoved('chat');
    assert.ok(dots.has('chat'), 'one item left');
    dots.trayItemRemoved('chat');
    assert.equal(dots.has('chat'), false);
    assert.ok(records.some(r => r.message === 'notification dot forgotten'));
    dots.trayItemRemoved('chat');
    // a restarted app starts clean
    dots.trayItemAdded('chat');
    assert.equal(dots.has('chat'), false);
    assert.equal(dots.notificationArrived('chat'), 'set');
});

test('a second tray item of an app with a dot gets the dot reported', () => {
    const {dots, changes} = setup();
    dots.trayItemAdded('chat');
    dots.notificationArrived('chat');
    dots.trayItemAdded('chat');
    assert.deepEqual(changes, [['chat', true], ['chat', true]]);
});

test('a failing listener is logged, not thrown', () => {
    const records = [];
    const logger = {debug() {}, info() {}, warn() {}, error: (m, c) => records.push({m, c})};
    const dots = new NotificationDots({
        isFocused: () => false,
        onChange: () => {
            throw new Error('boom');
        },
        logger,
    });
    dots.trayItemAdded('chat');
    assert.doesNotThrow(() => dots.notificationArrived('chat'));
    assert.equal(records.length, 1);
});

test('clear forgets everything silently', () => {
    const {dots, changes} = setup();
    dots.trayItemAdded('chat');
    dots.notificationArrived('chat');
    dots.clear();
    assert.equal(dots.has('chat'), false);
    assert.equal(dots.notificationArrived('chat'), 'no-tray-item');
    assert.equal(changes.length, 1);
});

test('logs carry the app ID only', () => {
    const {dots, records} = setup();
    dots.trayItemAdded('chat');
    dots.notificationArrived('chat');
    dots.focusChanged('chat');
    for (const r of records)
        assert.deepEqual(Object.keys(r.context).filter(k => !['appId', 'reason'].includes(k)), []);
});

test('arrivals are attributed by the policy ID only, canonicalized (ADR 0013)', () => {
    const c = canonicalDesktopId;
    assert.deepEqual(classifyArrival({fromApp: true, acknowledged: false, policyId: 'org.Example.Chat', canonicalize: c}),
        {appId: 'org.example.chat', skip: null});
    assert.deepEqual(classifyArrival({fromApp: true, acknowledged: true, policyId: 'org.example.chat', canonicalize: c}),
        {appId: null, skip: 'acknowledged'});
    // The Shell's own sources, e.g. "<app> is ready" after an untokened present()
    assert.deepEqual(classifyArrival({fromApp: false, acknowledged: false, policyId: 'org.example.chat', canonicalize: c}),
        {appId: null, skip: 'shell-source'});
    for (const policyId of [null, undefined, '', 42])
        assert.deepEqual(classifyArrival({fromApp: true, acknowledged: false, policyId, canonicalize: c}),
            {appId: null, skip: 'unattributed'}, String(policyId));
});
