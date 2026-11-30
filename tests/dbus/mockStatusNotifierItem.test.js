// SPDX-License-Identifier: GPL-3.0-or-later
//
// The mock SNI item (tests/mocks) exposes properties, signals and methods on
// the bus the way a real application does (T-007).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {call, getAllProperties, nameHasOwner, nextSignal, sessionBus, waitForNameVanished} from './lib/dbus.js';
import {
    MockStatusNotifierItem,
    SNI_INTERFACE,
    WATCHER_NAME,
    WATCHER_PATH,
    solidPixmap,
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

async function withItem(options, fn) {
    const item = new MockStatusNotifierItem(options).start();
    try {
        await fn(item);
    } finally {
        item.stop();
    }
}

test('mock item exposes SNI properties under a KDE-style name', () => withItem({
    id: 'mock-chat',
    title: 'Mock Chat',
    iconName: 'mail-unread',
    iconPixmap: [solidPixmap(16), solidPixmap(32)],
    toolTip: ['mail-unread', [], 'Mock Chat', '3 unread'],
}, async item => {
    assert.ok(/^org\.kde\.StatusNotifierItem-\d+-\d+$/.test(item.busName), item.busName);
    const props = await getAllProperties(sessionBus(), item.busName, item.objectPath, SNI_INTERFACE);
    assert.equal(props.Id, 'mock-chat');
    assert.equal(props.Title, 'Mock Chat');
    assert.equal(props.Status, 'Active');
    assert.equal(props.IconName, 'mail-unread');
    assert.equal(props.Category, 'ApplicationStatus');
    assert.equal(props.Menu, '/NO_DBUSMENU');
    assert.equal(props.ItemIsMenu, false);
    assert.equal(props.IconPixmap.length, 2);
    assert.equal(props.IconPixmap[1][0], 32);
    assert.equal(props.IconPixmap[1][2].length, 32 * 32 * 4);
    assert.equal(props.ToolTip[2], 'Mock Chat');
}));

test('setters update properties and emit the matching signals', () => withItem({}, async item => {
    const bus = sessionBus();
    const cases = [
        ['NewStatus', () => item.setStatus('NeedsAttention'), 'Status', 'NeedsAttention'],
        ['NewIcon', () => item.setIconName('mail-read'), 'IconName', 'mail-read'],
        ['NewAttentionIcon', () => item.setAttentionIconName('mail-urgent'), 'AttentionIconName', 'mail-urgent'],
        ['NewOverlayIcon', () => item.setOverlayIconName('emblem-new'), 'OverlayIconName', 'emblem-new'],
        ['NewTitle', () => item.setTitle('Renamed'), 'Title', 'Renamed'],
    ];
    for (const [signal, change, prop, expected] of cases) {
        const pending = await nextSignal(bus, {sender: item.busName, iface: SNI_INTERFACE, member: signal});
        change();
        const params = await pending.promise;
        if (signal === 'NewStatus')
            assert.deepEqual(params, ['NeedsAttention']);
        const props = await getAllProperties(bus, item.busName, item.objectPath, SNI_INTERFACE);
        assert.equal(props[prop], expected, `${prop} after ${signal}`);
    }
}));

test('method calls are recorded', () => withItem({}, async item => {
    const target = {name: item.busName, path: item.objectPath, iface: SNI_INTERFACE};
    await call(sessionBus(), {...target, method: 'Activate', params: new GLib.Variant('(ii)', [10, 20])});
    await call(sessionBus(), {...target, method: 'SecondaryActivate', params: new GLib.Variant('(ii)', [1, 2])});
    assert.deepEqual(item.calls.map(c => [c.method, c.args]),
        [['Activate', [10, 20]], ['SecondaryActivate', [1, 2]]]);
    assert.equal(item.calls[0].sender, sessionBus().get_unique_name());
}));

test('Activate() can be made to fail with UnknownMethod', () => withItem({failActivate: true}, async item => {
    let error = null;
    try {
        await call(sessionBus(), {
            name: item.busName, path: item.objectPath, iface: SNI_INTERFACE,
            method: 'Activate', params: new GLib.Variant('(ii)', [0, 0]),
        });
    } catch (e) {
        error = e;
    }
    assert.ok(error, 'Activate should fail');
    assert.equal(Gio.DBusError.get_remote_error(error), 'org.freedesktop.DBus.Error.UnknownMethod');
    assert.equal(item.calls.length, 1);
}));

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
