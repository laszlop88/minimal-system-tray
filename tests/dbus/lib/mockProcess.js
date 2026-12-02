// SPDX-License-Identifier: GPL-3.0-or-later
//
// The standalone mock SNI application (tests/mocks/sni-item.js) as a real
// child process, so tests can crash it (SIGKILL) or freeze it (SIGSTOP)
// like a misbehaving application (NFR-REL-01, NFR-REL-04).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SNI_ITEM = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent()
    .get_parent().get_child('mocks').get_child('sni-item.js').get_path();

const SIGKILL = 9;
const SIGCONT = 18;
const SIGSTOP = 19;

/**
 * Start the mock item and wait for its `ready` line.
 *
 * @param {string[]} args sni-item.js options
 * @param {number} [timeout] ms to wait for `ready`
 * @returns {Promise<object>} {pid, busName, uniqueName, kill(), freeze(),
 *   thaw(), quit(), exited: Promise<void>}
 */
export async function spawnMockItem(args, timeout = 5000) {
    const proc = Gio.Subprocess.new(['gjs', '-m', SNI_ITEM, ...args],
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
    const stdout = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
    const exited = new Promise(resolve => proc.wait_async(null, () => resolve()));

    const line = await new Promise((resolve, reject) => {
        const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeout, () => {
            proc.force_exit();
            reject(new Error('mock item did not become ready'));
            return GLib.SOURCE_REMOVE;
        });
        const next = () => stdout.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            const [text] = s.read_line_finish_utf8(res);
            if (text === null) {
                GLib.source_remove(timer);
                reject(new Error('mock item exited before ready'));
            } else if (text.startsWith('ready ')) {
                GLib.source_remove(timer);
                resolve(text);
            } else {
                next();
            }
        });
        next();
    });
    const [, busName, uniqueName] = line.split(' ');

    return {
        pid: Number(proc.get_identifier()),
        busName: busName === '-' ? null : busName,
        uniqueName,
        exited,
        /** Crash: SIGKILL, no chance to clean up. */
        kill() {
            proc.send_signal(SIGCONT); // a frozen process must still die
            proc.send_signal(SIGKILL);
            return exited;
        },
        /** Stop the process: it keeps its bus names but answers nothing. */
        freeze() {
            proc.send_signal(SIGSTOP);
        },
        thaw() {
            proc.send_signal(SIGCONT);
        },
        /** Orderly exit. */
        quit() {
            proc.get_stdin_pipe().close(null);
            return exited;
        },
    };
}
