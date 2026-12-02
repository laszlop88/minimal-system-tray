// SPDX-License-Identifier: GPL-3.0-or-later
//
// Standalone mock SNI application (T-007), for manual testing in a nested
// shell and for integration tests.
//
//   gjs -m tests/mocks/sni-item.js [--id ID] [--title T] [--icon NAME]
//       [--status Active|Passive|NeedsAttention] [--register service|path|none]
//       [--no-bus-name] [--fail-activate] [--reregister] [--pixmaps 16,32,64]
//   gjs -m tests/mocks/sni-item.js --malformed
//
// --reregister registers again whenever the watcher reappears (as SNI
// libraries do after a screen lock or a GNOME Shell restart).
// --malformed exports an item with wrong property types and no usable icon
// (T-030), registered by path; it ignores the other options and commands.
// --pixmaps publishes solid square IconPixmaps of those sizes; combine with
// --icon '' to make the pixmap the only icon.
//
// Then type commands on stdin (one per line):
//   status <Active|Passive|NeedsAttention>   icon <name>      title <text>
//   attention <icon-name>                    overlay <name>   calls
//   quit
//
// Prints "ready <busName> <uniqueName>" once registered, and one line per
// received method call ("call Activate 10 20").

import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import System from 'system';

import {MockStatusNotifierItem, RawStatusNotifierItem, solidPixmap} from './statusNotifierItem.js';

function parseArgs(argv) {
    const opts = {register: 'auto'};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            if (i + 1 >= argv.length)
                throw new Error(`${arg} needs a value`);
            return argv[++i];
        };
        switch (arg) {
        case '--id': opts.id = value(); break;
        case '--title': opts.title = value(); break;
        case '--icon': opts.iconName = value(); break;
        case '--status': opts.status = value(); break;
        case '--register': opts.register = value(); break;
        case '--no-bus-name': opts.busName = null; break;
        case '--fail-activate': opts.failActivate = true; break;
        case '--reregister': opts.reregister = true; break;
        case '--malformed': opts.malformed = true; break;
        case '--pixmaps': opts.iconPixmap = value().split(',').map(n => solidPixmap(Number(n))); break;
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

if (opts.malformed) {
    const raw = new RawStatusNotifierItem({
        Id: ['s', 'org.example.Malformed'],
        Status: ['u', 7],
        Title: ['i', 3],
        IconName: ['as', ['not', 'a', 'name']],
        IconPixmap: ['a(iiay)', [[64, 64, new Uint8Array(3)]]],
        OverlayIconName: ['s', 'no-such-overlay-icon'],
        ToolTip: ['s', 'malformed'],
    }).start();
    try {
        await raw.register();
    } catch (e) {
        printerr(`registration failed: ${e.message}`);
    }
    print(`ready - ${raw.uniqueName}`);
    const stdin = new Gio.DataInputStream({
        base_stream: new GioUnix.InputStream({fd: 0, close_fd: false}),
    });
    const loop = new GLib.MainLoop(null, false);
    const drain = () => stdin.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
        const [line] = s.read_line_finish_utf8(res);
        if (line === null || line.trim() === 'quit')
            loop.quit();
        else
            drain();
    });
    drain();
    loop.run();
    raw.stop();
    System.exit(0);
}

const {register, ...itemOptions} = opts;
const item = new MockStatusNotifierItem(itemOptions).start();

const recordCalls = item.calls.push.bind(item.calls);
item.calls.push = (...entries) => {
    for (const c of entries)
        print(`call ${c.method} ${c.args.join(' ')}`);
    return recordCalls(...entries);
};

if (register !== 'none') {
    try {
        await item.register(register === 'auto' ? undefined : register);
    } catch (e) {
        printerr(`registration failed: ${e.message}`);
    }
}
print(`ready ${item.busName ?? '-'} ${item.uniqueName}`);

const loop = new GLib.MainLoop(null, false);
const stdin = new Gio.DataInputStream({
    base_stream: new GioUnix.InputStream({fd: 0, close_fd: false}),
});

const commands = {
    status: v => item.setStatus(v),
    icon: v => item.setIconName(v),
    title: v => item.setTitle(v),
    attention: v => item.setAttentionIconName(v),
    overlay: v => item.setOverlayIconName(v),
    calls: () => print(JSON.stringify(item.calls.map(c => [c.method, c.args]))),
    quit: () => loop.quit(),
};

function readLine() {
    stdin.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, res) => {
        const [bytes] = stream.read_line_finish_utf8(res);
        if (bytes === null) { // EOF
            loop.quit();
            return;
        }
        const [cmd, ...rest] = bytes.trim().split(/\s+/);
        if (cmd in commands)
            commands[cmd](rest.join(' '));
        else if (cmd)
            printerr(`unknown command: ${cmd}`);
        readLine();
    });
}

readLine();
loop.run();
item.stop();
