// SPDX-License-Identifier: GPL-3.0-or-later
//
// GTK test application (T-019, T-023, NFR-TEST-05): a real window plus an
// SNI item (the T-007 mock), for checking activation and the notification dot
// in a nested or headless shell.
//
//   gjs -m tests/mocks/gtk-app.js [--ignore-activate] [--icon NAME]
//       [--attention-icon NAME] [--notify gtk|fdo] [--stdin]
//
// --notify sends one notification once the item is registered. --stdin reads
// commands, one per line:
//   notify gtk|fdo     send a notification (GApplication / org.freedesktop.Notifications)
//   attention on|off   set NeedsAttention / Active
//   quit
// Notifications carry placeholder text only. The fdo route sets the
// `desktop-entry` hint, so the Shell attributes it even without a window.
//
// Application ID / Wayland app_id: org.example.MockTrayApp, matching
// tests/mocks/share/applications/org.example.MockTrayApp.desktop. The SNI
// item is registered once the window is mapped, so identity resolution can
// find the app through its window; its SNI Id is the same application ID.
//
// Activate(x, y): hides the window when it is shown, otherwise presents it
// (a typical "hide to tray" application). Visibility, not GTK focus, decides:
// the extension calls Activate() only when the app is focused or has no
// window, and a headless seat has no keyboard, so GTK never sees focus there.
// With --ignore-activate, or the checkbox in the window, Activate() is
// accepted and does nothing.
//
// Prints one line per event: "ready <busName>", "call Activate <x> <y>",
// "activate presented|hidden|ignored", "notified gtk|fdo <n>". Exits cleanly
// on SIGTERM / SIGINT.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';
import GLibUnix from 'gi://GLibUnix';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

import {MockStatusNotifierItem} from './statusNotifierItem.js';

export const APP_ID = 'org.example.MockTrayApp';
const REGISTER_DELAY_MS = 300; // let the Shell associate the mapped window first
const ICONS = ['dialog-information', 'emblem-favorite', 'face-smile', 'mail-unread'];

function parseArgs(argv) {
    const opts = {ignoreActivate: false, icon: ICONS[0], attentionIcon: 'dialog-warning', notify: null, stdin: false};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            if (i + 1 >= argv.length)
                throw new Error(`${arg} needs a value`);
            return argv[++i];
        };
        switch (arg) {
        case '--ignore-activate': opts.ignoreActivate = true; break;
        case '--icon': opts.icon = value(); break;
        case '--attention-icon': opts.attentionIcon = value(); break;
        case '--notify': opts.notify = value(); break;
        case '--stdin': opts.stdin = true; break;
        default: throw new Error(`unknown option ${arg}`);
        }
    }
    return opts;
}

let opts;
try {
    opts = parseArgs(ARGV);
} catch (e) {
    printerr(e.message);
    System.exit(2);
}

const app = new Gtk.Application({application_id: APP_ID, flags: Gio.ApplicationFlags.NON_UNIQUE});
let item = null;
let window = null;
let notificationCounter = 0;
let setAttention = null; // set by buildWindow: (bool) -> void

/** Send a placeholder notification through `route` (gtk or fdo). */
function sendNotification(route) {
    const n = ++notificationCounter;
    const title = `Test notification ${n}`;
    if (route === 'gtk') {
        const notification = Gio.Notification.new(title);
        notification.set_body('Placeholder text.');
        app.send_notification(`test-${n}`, notification);
    } else if (route === 'fdo') {
        Gio.DBus.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
            'org.freedesktop.Notifications', 'Notify',
            new GLib.Variant('(susssasa{sv}i)', ['Mock Tray App', 0, '', title, 'Placeholder text.', [],
                {'desktop-entry': new GLib.Variant('s', APP_ID)}, -1]),
            null, Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    printerr(`fdo notification failed: ${e.message}`);
                }
            });
    } else {
        printerr(`unknown notification route: ${route}`);
        return;
    }
    print(`notified ${route} ${n}`);
}

function buildWindow() {
    window = new Gtk.ApplicationWindow({application: app, title: 'Mock Tray App (test)', default_width: 360});
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 8,
        margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
    });
    const statusLabel = new Gtk.Label({label: 'Status: Active', xalign: 0});

    const attention = new Gtk.ToggleButton({label: 'Needs attention'});
    setAttention = on => {
        attention.active = on;
    };
    attention.connect('toggled', () => {
        const status = attention.active ? 'NeedsAttention' : 'Active';
        item?.setStatus(status);
        statusLabel.label = `Status: ${status}`;
    });

    const hasAttentionIcon = new Gtk.CheckButton({label: `Provide attention icon (${opts.attentionIcon})`, active: true});
    hasAttentionIcon.connect('toggled', () =>
        item?.setAttentionIconName(hasAttentionIcon.active ? opts.attentionIcon : ''));

    let iconIndex = Math.max(0, ICONS.indexOf(opts.icon));
    const nextIcon = new Gtk.Button({label: 'Next icon'});
    nextIcon.connect('clicked', () => {
        iconIndex = (iconIndex + 1) % ICONS.length;
        item?.setIconName(ICONS[iconIndex]);
    });

    const ignore = new Gtk.CheckButton({label: 'Ignore Activate()', active: opts.ignoreActivate});
    ignore.connect('toggled', () => {
        opts.ignoreActivate = ignore.active;
    });

    const notifyGtk = new Gtk.Button({label: 'Send notification (GTK)'});
    notifyGtk.connect('clicked', () => sendNotification('gtk'));
    const notifyFdo = new Gtk.Button({label: 'Send notification (freedesktop)'});
    notifyFdo.connect('clicked', () => sendNotification('fdo'));

    for (const w of [statusLabel, attention, hasAttentionIcon, nextIcon, notifyGtk, notifyFdo, ignore])
        box.append(w);
    window.set_child(box);
    window.connect('close-request', () => {
        app.quit();
        return false;
    });
}

function onActivate(x, y) {
    let result;
    if (opts.ignoreActivate) {
        result = 'ignored';
    } else if (window.visible) {
        window.hide();
        result = 'hidden';
    } else {
        window.present();
        result = 'presented';
    }
    print(`activate ${result} ${x} ${y}`);
}

function startItem() {
    item = new MockStatusNotifierItem({
        id: APP_ID, title: 'Mock Tray App', iconName: opts.icon,
        attentionIconName: opts.attentionIcon, onActivate,
        reregister: true, // like real SNI libraries (T-030)
    });
    const recordCalls = item.calls.push.bind(item.calls);
    item.calls.push = (...entries) => {
        for (const c of entries)
            print(`call ${c.method} ${c.args.join(' ')}`);
        return recordCalls(...entries);
    };
    item.start();
    item.register().then(
        () => {
            print(`ready ${item.busName}`);
            if (opts.notify)
                sendNotification(opts.notify);
        },
        e => printerr(`registration failed: ${e.message}`));
}

const commands = {
    notify: route => sendNotification(route),
    attention: v => setAttention?.(v === 'on'),
    quit: () => app.quit(),
};

function readCommands() {
    const stdin = new Gio.DataInputStream({
        base_stream: new GioUnix.InputStream({fd: 0, close_fd: false}),
    });
    const next = () => stdin.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, res) => {
        let line;
        try {
            [line] = stream.read_line_finish_utf8(res);
        } catch (e) {
            printerr(`stdin: ${e.message}`);
            return;
        }
        if (line === null) // EOF: keep running, the window still works
            return;
        const [cmd, ...rest] = line.trim().split(/\s+/);
        if (cmd in commands)
            commands[cmd](rest.join(' '));
        else if (cmd)
            printerr(`unknown command: ${cmd}`);
        next();
    });
    next();
}

app.connect('activate', () => {
    if (window) {
        window.present();
        return;
    }
    buildWindow();
    const mapped = window.connect('map', () => {
        window.disconnect(mapped);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, REGISTER_DELAY_MS, () => {
            startItem();
            return GLib.SOURCE_REMOVE;
        });
    });
    window.present();
});

app.connect('shutdown', () => item?.stop());

for (const signal of [15 /* SIGTERM */, 2 /* SIGINT */]) {
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, signal, () => {
        app.quit();
        return GLib.SOURCE_REMOVE;
    });
}

if (opts.stdin)
    readCommands();

// Keep running while the window is hidden ("in the tray").
app.hold();
app.run([System.programInvocationName]);
