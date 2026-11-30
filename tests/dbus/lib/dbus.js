// SPDX-License-Identifier: GPL-3.0-or-later
//
// D-Bus helpers shared by D-Bus tests.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** @returns {Gio.DBusConnection} the (private, test) session bus */
export function sessionBus() {
    return Gio.bus_get_sync(Gio.BusType.SESSION, null);
}

/**
 * Call a method and resolve with the unpacked reply.
 *
 * @param {Gio.DBusConnection} connection connection
 * @param {object} c call description
 * @returns {Promise<Array>} deep-unpacked reply tuple
 */
export function call(connection, {name, path, iface, method, params = null, replyType = null, timeout = 5000}) {
    return new Promise((resolve, reject) => {
        connection.call(name, path, iface, method, params,
            replyType ? new GLib.VariantType(replyType) : null,
            Gio.DBusCallFlags.NONE, timeout, null, (conn, res) => {
                try {
                    resolve(conn.call_finish(res)?.deepUnpack() ?? []);
                } catch (e) {
                    reject(e);
                }
            });
    });
}

/**
 * Read all properties of an interface.
 *
 * @returns {Promise<object>} property name -> recursively unpacked value
 */
export async function getAllProperties(connection, name, path, iface) {
    const reply = await new Promise((resolve, reject) => {
        connection.call(name, path, 'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', [iface]), new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
                try {
                    resolve(conn.call_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
    });
    return reply.recursiveUnpack()[0];
}

/**
 * Subscribe to the next matching signal.
 *
 * Await this before triggering the signal: signal_subscribe() sends its
 * AddMatch rule asynchronously, so this helper does one round trip to the bus
 * (which processes messages in order) to guarantee the rule is installed.
 *
 * @returns {Promise<{promise: Promise<Array>, cancel: Function}>} the pending
 *   signal; `promise` resolves with its parameters or rejects after `timeout` ms
 */
export async function nextSignal(connection, {sender = null, iface = null, member = null, path = null, timeout = 2000}) {
    const pending = subscribeOnce(connection, {sender, iface, member, path, timeout});
    await call(connection, {
        name: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus',
        iface: 'org.freedesktop.DBus', method: 'GetId', replyType: '(s)',
    });
    return pending;
}

function subscribeOnce(connection, {sender, iface, member, path, timeout}) {
    let id = 0;
    let timer = 0;
    const cleanup = () => {
        if (id)
            connection.signal_unsubscribe(id);
        if (timer)
            GLib.source_remove(timer);
        id = timer = 0;
    };
    const promise = new Promise((resolve, reject) => {
        id = connection.signal_subscribe(sender, iface, member, path, null,
            Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _m, params) => {
                cleanup();
                resolve(params?.deepUnpack() ?? []);
            });
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeout, () => {
            timer = 0;
            cleanup();
            reject(new Error(`timed out waiting for signal ${iface}.${member}`));
            return GLib.SOURCE_REMOVE;
        });
    });
    return {promise, cancel: cleanup};
}

/** @returns {Promise<boolean>} whether `name` currently has an owner */
export async function nameHasOwner(connection, name) {
    const [owned] = await call(connection, {
        name: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus',
        iface: 'org.freedesktop.DBus', method: 'NameHasOwner',
        params: new GLib.Variant('(s)', [name]), replyType: '(b)',
    });
    return owned;
}

/**
 * Resolve when `name` has no owner any more, or reject after `timeout` ms.
 */
export async function waitForNameVanished(connection, name, timeout = 2000) {
    const deadline = GLib.get_monotonic_time() + timeout * 1000;
    while (await nameHasOwner(connection, name)) {
        if (GLib.get_monotonic_time() > deadline)
            throw new Error(`${name} still owned after ${timeout} ms`);
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            r();
            return GLib.SOURCE_REMOVE;
        }));
    }
}

/**
 * Poll `predicate` (sync or async) until it is truthy, or reject after
 * `timeout` ms.
 */
export async function waitUntil(predicate, {timeout = 2000, interval = 20, what = 'condition'} = {}) {
    const deadline = GLib.get_monotonic_time() + timeout * 1000;
    for (;;) {
        if (await predicate())
            return;
        if (GLib.get_monotonic_time() > deadline)
            throw new Error(`timed out waiting for ${what}`);
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
            r();
            return GLib.SOURCE_REMOVE;
        }));
    }
}

/**
 * A logger with the createLogger() interface that records instead of printing.
 *
 * @returns {object} logger with a `records` array
 */
export function captureLogger() {
    const records = [];
    const make = level => (message, context) => records.push({
        level,
        message: typeof message === 'function' ? message() : message,
        context: typeof context === 'function' ? context() : context,
    });
    return {
        records,
        debug: make('debug'),
        info: make('info'),
        warn: make('warn'),
        error: make('error'),
        isDebugEnabled: () => true,
    };
}
