// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_ITEM_PATH,
    InvalidRegistrationError,
    ItemRegistry,
    isValidBusName,
    isValidObjectPath,
    parseRegistration,
} from '../../src/core/itemRegistry.js';

const SENDER = ':1.42';

test('valid and invalid bus names', () => {
    for (const ok of [':1.42', 'org.kde.StatusNotifierItem-123-1', 'a.b', 'org.example_app.x-y'])
        assert.ok(isValidBusName(ok), ok);
    for (const bad of ['', 'nodots', 'org..x', 'org.1abc', ':1', 'org.ex ample', 'a'.repeat(254) + '.b', null, 5])
        assert.ok(!isValidBusName(bad), String(bad));
});

test('valid and invalid object paths', () => {
    for (const ok of ['/', '/StatusNotifierItem', '/org/ayatana/NotificationItem/app_1'])
        assert.ok(isValidObjectPath(ok), ok);
    for (const bad of ['', 'relative', '/trailing/', '//double', '/with-dash', null])
        assert.ok(!isValidObjectPath(bad), String(bad));
});

test('object path registration lives on the sender', () => {
    assert.deepEqual(parseRegistration('/org/ayatana/NotificationItem/app', SENDER), {
        id: ':1.42/org/ayatana/NotificationItem/app',
        busName: SENDER,
        objectPath: '/org/ayatana/NotificationItem/app',
    });
});

test('bus name registration uses the default path', () => {
    assert.deepEqual(parseRegistration('org.kde.StatusNotifierItem-7-1', SENDER), {
        id: 'org.kde.StatusNotifierItem-7-1/StatusNotifierItem',
        busName: 'org.kde.StatusNotifierItem-7-1',
        objectPath: DEFAULT_ITEM_PATH,
    });
    assert.equal(parseRegistration(':1.99', SENDER).id, ':1.99/StatusNotifierItem');
});

test('combined busname/path registration is split', () => {
    assert.deepEqual(parseRegistration(':1.7/org/x/Item', SENDER), {
        id: ':1.7/org/x/Item', busName: ':1.7', objectPath: '/org/x/Item',
    });
});

test('malformed registrations are rejected', () => {
    for (const bad of ['', 'not a name', 'nodots', '/bad-path', 'org.x.y/bad path', undefined])
        assert.throws(() => parseRegistration(bad, SENDER), InvalidRegistrationError, String(bad));
});

test('registry adds items once and lists them in order', () => {
    const reg = new ItemRegistry();
    const a = parseRegistration('org.a.Item', SENDER);
    const b = parseRegistration('/Item', SENDER);
    assert.equal(reg.add(a), true);
    assert.equal(reg.add(b), true);
    assert.equal(reg.add({...a}), false);
    assert.equal(reg.size, 2);
    assert.deepEqual(reg.ids(), [a.id, b.id]);
    assert.ok(reg.has(a.id));
    assert.deepEqual(reg.get(b.id), b);
});

test('registry stores a copy of the item', () => {
    const reg = new ItemRegistry();
    const a = parseRegistration('org.a.Item', SENDER);
    reg.add(a);
    a.busName = 'mutated';
    assert.equal(reg.get(a.id).busName, 'org.a.Item');
});

test('removeByBusName removes every item of that owner only', () => {
    const reg = new ItemRegistry();
    reg.add(parseRegistration('/One', SENDER));
    reg.add(parseRegistration('/Two', SENDER));
    reg.add(parseRegistration('org.other.Item', ':1.5'));

    assert.ok(reg.hasBusName(SENDER));
    const removed = reg.removeByBusName(SENDER);
    assert.deepEqual(removed.map(i => i.objectPath), ['/One', '/Two']);
    assert.ok(!reg.hasBusName(SENDER));
    assert.deepEqual(reg.ids(), ['org.other.Item/StatusNotifierItem']);
    assert.deepEqual(reg.removeByBusName(SENDER), []);
});

test('clear removes and returns everything', () => {
    const reg = new ItemRegistry();
    reg.add(parseRegistration('/One', SENDER));
    reg.add(parseRegistration('org.other.Item', ':1.5'));
    assert.equal(reg.clear().length, 2);
    assert.equal(reg.size, 0);
});
