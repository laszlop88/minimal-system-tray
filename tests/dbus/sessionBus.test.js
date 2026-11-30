// SPDX-License-Identifier: GPL-3.0-or-later
//
// Smoke test: the private session bus works and names can be owned.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call');

const TEST_NAME = 'io.github.laszlop88.MinimalSystemTray.SmokeTest';

function callBus(connection, method, params, replyType) {
    return connection.call_sync(
        'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
        method, params, new GLib.VariantType(replyType),
        Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
}

test('a well-known name can be owned on the private bus', () => {
    const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);

    const [result] = callBus(bus, 'RequestName',
        new GLib.Variant('(su)', [TEST_NAME, 0]), '(u)');
    assert.equal(result, 1, 'expected DBUS_REQUEST_NAME_REPLY_PRIMARY_OWNER');

    const [hasOwner] = callBus(bus, 'NameHasOwner',
        new GLib.Variant('(s)', [TEST_NAME]), '(b)');
    assert.ok(hasOwner, 'name should have an owner');

    callBus(bus, 'ReleaseName', new GLib.Variant('(s)', [TEST_NAME]), '(u)');
    const [stillOwned] = callBus(bus, 'NameHasOwner',
        new GLib.Variant('(s)', [TEST_NAME]), '(b)');
    assert.equal(stillOwned, false, 'name should be released');
});

test('async Gio D-Bus calls complete under the harness', async () => {
    const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
    const reply = await bus.call(
        'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
        'GetId', null, new GLib.VariantType('(s)'),
        Gio.DBusCallFlags.NONE, -1, null);
    const [id] = reply.deepUnpack();
    assert.ok(id.length > 0, 'bus id should be non-empty');
});
