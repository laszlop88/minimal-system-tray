// SPDX-License-Identifier: GPL-3.0-or-later
//
// Entry point for D-Bus tests. Must be started through dbus-run-session
// (`make test-dbus`) so tests never touch the user's desktop session bus.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {run} from './lib/harness.js';

const address = GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ?? '';
const userBus = `/run/user/${new Gio.Credentials().get_unix_user()}/bus`;
if (address === '' || address.includes(userBus)) {
    printerr('Refusing to run: D-Bus tests must run on a private bus.');
    printerr('Use `make test-dbus` (dbus-run-session -- gjs -m tests/dbus/run.js).');
    System.exit(2);
}

const dir = Gio.File.new_for_uri(import.meta.url).get_parent();
const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
const files = [];
for (let info; (info = enumerator.next_file(null));) {
    if (info.get_name().endsWith('.test.js'))
        files.push(info.get_name());
}
files.sort();

for (const file of files)
    await import(`./${file}`);

const failed = await run();
System.exit(failed > 0 ? 1 : 0);
