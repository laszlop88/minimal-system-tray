// SPDX-License-Identifier: GPL-3.0-or-later
//
// StatusNotifierWatcher service (T-008, ADR 0010) against mock SNI items.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {
    call,
    captureLogger,
    getAllProperties,
    nameHasOwner,
    nextSignal,
    sessionBus,
    waitForNameVanished,
    waitUntil,
} from './lib/dbus.js';
import {MockStatusNotifierItem} from '../mocks/statusNotifierItem.js';
import {
    StatusNotifierWatcher,
    WATCHER_INTERFACE,
    WATCHER_NAME,
    WATCHER_PATH,
} from '../../src/dbus/statusNotifierWatcher.js';

function startWatcher() {
    const added = [];
    const removed = [];
    const log = captureLogger();
    const watcher = new StatusNotifierWatcher({
        connection: sessionBus(),
        logger: log,
        onItemAdded: item => added.push(item),
        onItemRemoved: item => removed.push(item),
    });
    watcher.start();
    return {watcher, added, removed, log};
}

/** Run `fn` with an active watcher and clean up everything afterwards. */
async function withWatcher(fn) {
    const ctx = startWatcher();
    const mocks = [];
    ctx.mock = options => {
        const m = new MockStatusNotifierItem(options).start();
        mocks.push(m);
        return m;
    };
    try {
        await waitUntil(() => ctx.watcher.active, {what: 'watcher to become active'});
        await fn(ctx);
    } finally {
        for (const m of mocks)
            m.stop();
        ctx.watcher.destroy();
        await waitForNameVanished(sessionBus(), WATCHER_NAME);
    }
}

function registeredIds() {
    return getAllProperties(sessionBus(), WATCHER_NAME, WATCHER_PATH, WATCHER_INTERFACE)
        .then(p => p.RegisteredStatusNotifierItems);
}

function registerRaw(service) {
    return call(sessionBus(), {
        name: WATCHER_NAME, path: WATCHER_PATH, iface: WATCHER_INTERFACE,
        method: 'RegisterStatusNotifierItem', params: new GLib.Variant('(s)', [service]),
    });
}

test('watcher owns the name and reports itself as host', () => withWatcher(async () => {
    assert.ok(await nameHasOwner(sessionBus(), WATCHER_NAME));
    const props = await getAllProperties(sessionBus(), WATCHER_NAME, WATCHER_PATH, WATCHER_INTERFACE);
    assert.equal(props.IsStatusNotifierHostRegistered, true);
    assert.equal(props.ProtocolVersion, 0);
    assert.deepEqual(props.RegisteredStatusNotifierItems, []);
}));

test('registers an item by service name and emits the signal', () => withWatcher(async ({mock, added}) => {
    const item = mock({id: 'kde'});
    const signal = await nextSignal(sessionBus(), {
        sender: WATCHER_NAME, iface: WATCHER_INTERFACE, member: 'StatusNotifierItemRegistered',
    });
    await item.register('service');
    const expected = `${item.busName}/StatusNotifierItem`;
    assert.deepEqual(await signal.promise, [expected]);
    assert.deepEqual(await registeredIds(), [expected]);
    assert.deepEqual(added, [{id: expected, busName: item.busName, objectPath: '/StatusNotifierItem'}]);
}));

test('registers an item by object path on the sender', () => withWatcher(async ({mock, added}) => {
    const item = mock({id: 'ayatana', busName: null, objectPath: '/org/ayatana/NotificationItem/demo'});
    await item.register('path');
    const expected = `${item.uniqueName}/org/ayatana/NotificationItem/demo`;
    assert.deepEqual(await registeredIds(), [expected]);
    assert.equal(added[0].busName, item.uniqueName);
}));

test('multiple items, duplicates ignored', () => withWatcher(async ({mock, added}) => {
    const a = mock({id: 'a'});
    const b = mock({id: 'b'});
    await a.register('service');
    await b.register('service');
    await a.register('service'); // duplicate
    assert.equal((await registeredIds()).length, 2);
    assert.equal(added.length, 2);
}));

test('item is removed when its owner exits', () => withWatcher(async ({mock, removed}) => {
    const item = mock({id: 'gone'});
    await item.register('service');
    const id = `${item.busName}/StatusNotifierItem`;
    const signal = await nextSignal(sessionBus(), {
        sender: WATCHER_NAME, iface: WATCHER_INTERFACE, member: 'StatusNotifierItemUnregistered',
    });
    item.stop();
    assert.deepEqual(await signal.promise, [id]);
    assert.deepEqual(await registeredIds(), []);
    assert.deepEqual(removed.map(i => i.id), [id]);
}));

test('a restarted application registers again cleanly', () => withWatcher(async ({mock, added, removed}) => {
    const busName = 'org.kde.StatusNotifierItem-424242-1';
    const first = mock({id: 'restart', busName});
    await first.register('service');
    first.stop();
    await waitUntil(() => removed.length === 1, {what: 'removal'});

    const second = mock({id: 'restart', busName});
    await second.register('service');
    assert.deepEqual(await registeredIds(), [`${busName}/StatusNotifierItem`]);
    assert.equal(added.length, 2);
}));

test('malformed registrations are rejected with InvalidArgs', () => withWatcher(async ({added}) => {
    for (const service of ['not a name', '/bad-path', 'org.example.NobodyOwnsThis']) {
        let error = null;
        try {
            await registerRaw(service);
        } catch (e) {
            error = e;
        }
        assert.ok(error, `expected ${service} to be rejected`);
        assert.equal(Gio.DBusError.get_remote_error(error),
            'org.freedesktop.DBus.Error.InvalidArgs', service);
    }
    assert.equal(added.length, 0);
    assert.deepEqual(await registeredIds(), []);
}));

test('pre-existing KDE-style items are picked up on acquisition', async () => {
    const early = new MockStatusNotifierItem({id: 'early'}).start(); // not registered
    try {
        await withWatcher(async ({added}) => {
            await waitUntil(() => added.length === 1, {what: 'scan pickup'});
            assert.equal(added[0].busName, early.busName);
        });
    } finally {
        early.stop();
    }
});

test('waits in line while another process owns the name, then takes over', async () => {
    // Another "tray" owns the watcher name on its own connection.
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null);
    const other = Gio.DBusConnection.new_for_address_sync(address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        null, null);
    other.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
        'RequestName', new GLib.Variant('(su)', [WATCHER_NAME, 4]), null,
        Gio.DBusCallFlags.NONE, -1, null);

    const {watcher, log} = startWatcher();
    try {
        await waitUntil(() => log.records.some(r => r.level === 'warn' && /waiting in line/.test(r.message)),
            {what: 'queued warning'});
        assert.equal(watcher.active, false);
        assert.equal(log.records.filter(r => r.level === 'warn').length, 1);

        other.close_sync(null); // the other tray exits
        await waitUntil(() => watcher.active, {what: 'takeover'});
        assert.ok(log.records.some(r => r.message === 'watcher name acquired'));
    } finally {
        if (!other.is_closed())
            other.close_sync(null);
        watcher.destroy();
        await waitForNameVanished(sessionBus(), WATCHER_NAME);
    }
});

test('destroy releases the name and reports removal of all items', async () => {
    const {watcher, removed} = startWatcher();
    const item = new MockStatusNotifierItem({id: 'x'}).start();
    try {
        await waitUntil(() => watcher.active, {what: 'active'});
        await item.register('service');
        watcher.destroy();
        await waitForNameVanished(sessionBus(), WATCHER_NAME);
        assert.equal(removed.length, 1);
        assert.deepEqual(watcher.items, []);
    } finally {
        item.stop();
    }
});
