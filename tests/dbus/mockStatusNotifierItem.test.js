// SPDX-License-Identifier: GPL-3.0-or-later
//
// The mock SNI item (tests/mocks) exposes properties, signals and methods on
// the bus the way a real application does (T-007).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {nameHasOwner, sessionBus, waitForNameVanished} from './lib/dbus.js';
import {
    MockStatusNotifierItem,
    WATCHER_NAME,
    WATCHER_PATH,
} from '../mocks/statusNotifierItem.js';

const WATCHER_XML = `
<node>
  <interface name="org.kde.StatusNotifierWatcher">
    <method name="RegisterStatusNotifierItem"><arg name="service" type="s" direction="in"/></method>
  </interface>
</node>`;

/** Minimal stand-in watcher that only records registrations. */
function startFakeWatcher() {
    const bus = sessionBus();
    const registrations = [];
    const exported = Gio.DBusExportedObject.wrapJSObject(WATCHER_XML, {
        RegisterStatusNotifierItemAsync([service], invocation) {
            registrations.push({sender: invocation.get_sender(), service});
            invocation.return_value(null);
        },
    });
    exported.export(bus, WATCHER_PATH);
    const busCall = (method, name) => bus.call_sync('org.freedesktop.DBus',
        '/org/freedesktop/DBus', 'org.freedesktop.DBus', method,
        new GLib.Variant(method === 'RequestName' ? '(su)' : '(s)',
            method === 'RequestName' ? [name, 4] : [name]),
        null, Gio.DBusCallFlags.NONE, -1, null);
    busCall('RequestName', WATCHER_NAME); // synchronous: owned before we return
    return {
        registrations,
        stop() {
            busCall('ReleaseName', WATCHER_NAME);
            exported.unexport();
        },
    };
}

test('registers with the watcher by service name and by object path', async () => {
    const watcher = startFakeWatcher();
    const kde = new MockStatusNotifierItem({id: 'kde-style'}).start();
    const ayatana = new MockStatusNotifierItem({id: 'ayatana-style', busName: null}).start();
    try {
        assert.ok(await nameHasOwner(sessionBus(), WATCHER_NAME), 'fake watcher not on bus');
        await kde.register('service');
        await ayatana.register('path');
        assert.deepEqual(watcher.registrations, [
            {sender: kde.uniqueName, service: kde.busName},
            {sender: ayatana.uniqueName, service: '/StatusNotifierItem'},
        ]);
    } finally {
        kde.stop();
        ayatana.stop();
        watcher.stop();
    }
});

test('stopping the mock makes its names vanish like an exiting app', async () => {
    const item = new MockStatusNotifierItem().start();
    const {busName, uniqueName} = item;
    assert.ok(await nameHasOwner(sessionBus(), busName));
    item.stop();
    await waitForNameVanished(sessionBus(), busName);
    await waitForNameVanished(sessionBus(), uniqueName);
});
