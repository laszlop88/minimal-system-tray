// SPDX-License-Identifier: GPL-3.0-or-later
//
// Logger behaviour with real GJS GLib.Error / Gio.DBusError values, which the
// Node unit tests can only imitate.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {configureLogging, describeError, resetLogging} from '../../logger.js';

test('logger describes a real GLib.Error', () => {
    configureLogging({resolveErrorDomain: q => GLib.quark_to_string(q)});
    try {
        Gio.File.new_for_path('/nonexistent/minimal-system-tray').load_contents(null);
        assert.ok(false, 'expected load_contents to throw');
    } catch (e) {
        const d = describeError(e);
        assert.equal(d.name, 'Gio.IOErrorEnum');
        assert.equal(d.domain, 'g-io-error-quark');
        assert.equal(d.code, Gio.IOErrorEnum.NOT_FOUND);
    } finally {
        resetLogging();
    }
});

test('logger extracts the remote error of a real D-Bus failure', () => {
    configureLogging({resolveErrorDomain: q => GLib.quark_to_string(q)});
    const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
    try {
        bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'NoSuchMethod', null, null,
            Gio.DBusCallFlags.NONE, -1, null);
        assert.ok(false, 'expected call to fail');
    } catch (e) {
        const d = describeError(e);
        assert.equal(d.name, 'Gio.DBusError');
        assert.equal(d.domain, 'g-dbus-error-quark');
        assert.equal(d.dbusError, 'org.freedesktop.DBus.Error.UnknownMethod');
    } finally {
        resetLogging();
    }
});
