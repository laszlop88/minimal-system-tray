// SPDX-License-Identifier: GPL-3.0-or-later
//
// GTK test application (T-019, NFR-TEST-05): a real window plus an SNI item
// (the T-007 mock), for checking activation in a nested or headless shell.
//
//   gjs -m tests/mocks/gtk-app.js [--ignore-activate] [--icon NAME]
//       [--attention-icon NAME]
//
// Application ID / Wayland app_id: org.example.MockTrayApp, matching
// tests/mocks/share/applications/org.example.MockTrayApp.desktop. The SNI
// item is registered once the window is mapped, so identity resolution can
// find the app through its window; its SNI Id is the same application ID.
//
// Activate(x, y): hides the window when it is shown, otherwise presents it
// (a typical "hide to tray" application). Visibility, not GTK focus, decides:
// the extension calls Activate() only when the app is focused or has no
// window, and a headless seat has no keyboard, so GTK never sees focus there. With --ignore-activate, or the
// checkbox in the window, Activate() is accepted and does nothing.
//
// Prints one line per event: "ready <busName>", "call Activate <x> <y>",
// "activate presented|hidden|ignored". Exits cleanly on SIGTERM / SIGINT.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

import {MockStatusNotifierItem} from './statusNotifierItem.js';

export const APP_ID = 'org.example.MockTrayApp';
const REGISTER_DELAY_MS = 300; // let the Shell associate the mapped window first
const ICONS = ['dialog-information', 'emblem-favorite', 'face-smile', 'mail-unread'];

function parseArgs(argv) {
    const opts = {ignoreActivate: false, icon: ICONS[0], attentionIcon: 'dialog-warning'};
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

function buildWindow() {
    window = new Gtk.ApplicationWindow({application: app, title: 'Mock Tray App (test)', default_width: 360});
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 8,
        margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12,
    });
    const statusLabel = new Gtk.Label({label: 'Status: Active', xalign: 0});

    const attention = new Gtk.ToggleButton({label: 'Needs attention'});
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

    for (const w of [statusLabel, attention, hasAttentionIcon, nextIcon, ignore])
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
    });
    const recordCalls = item.calls.push.bind(item.calls);
    item.calls.push = (...entries) => {
        for (const c of entries)
            print(`call ${c.method} ${c.args.join(' ')}`);
        return recordCalls(...entries);
    };
    item.start();
    item.register().then(
        () => print(`ready ${item.busName}`),
        e => printerr(`registration failed: ${e.message}`));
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

// Keep running while the window is hidden ("in the tray").
app.hold();
app.run([System.programInvocationName]);
