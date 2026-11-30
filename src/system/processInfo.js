// SPDX-License-Identifier: GPL-3.0-or-later
//
// Process information for application identity resolution (FR-ID-01/02).
//
// Reads only /proc/<pid>/cgroup, /proc/<pid>/stat and
// /proc/<pid>/root/.flatpak-info; never the command line (NFR-PRIV-04/05).
// The /proc root is injectable so tests can use a fixture tree. Every method
// resolves to null instead of throwing: processes may exit at any moment
// (NFR-REL-04). Data is used in memory only.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {parseCgroup, parseFlatpakInfo, parseStat} from '../core/processParsers.js';

const CALL_TIMEOUT_MS = 5000;

export class ProcessInfo {
    /**
     * @param {object} options options
     * @param {Gio.DBusConnection} options.connection session bus
     * @param {object} options.logger logger (category AppIdentity)
     * @param {string} [options.procRoot] default `/proc`
     */
    constructor({connection, logger, procRoot = '/proc'}) {
        this._connection = connection;
        this._log = logger;
        this._procRoot = procRoot;
    }

    /**
     * @param {string} busName unique or well-known bus name
     * @returns {Promise<number|null>} PID of the name's owner
     */
    getPidForBusName(busName) {
        return new Promise(resolve => {
            this._connection.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
                'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
                new GLib.Variant('(s)', [busName]), new GLib.VariantType('(u)'),
                Gio.DBusCallFlags.NONE, CALL_TIMEOUT_MS, null, (conn, res) => {
                    try {
                        const [pid] = conn.call_finish(res).deepUnpack();
                        resolve(pid > 0 ? pid : null);
                    } catch (error) {
                        this._log.debug(() => `no PID for ${busName}: ${error.message}`);
                        resolve(null);
                    }
                });
        });
    }

    /** @returns {Promise<object|null>} application unit from the cgroup */
    async readCgroup(pid) {
        const text = await this._read(pid, 'cgroup');
        return text === null ? null : parseCgroup(text);
    }

    /** @returns {Promise<number|null>} parent PID, null at init/kthreadd or on error */
    async readParentPid(pid) {
        const text = await this._read(pid, 'stat');
        const stat = text === null ? null : parseStat(text);
        if (!stat || stat.ppid <= 1)
            return null;
        return stat.ppid;
    }

    /** @returns {Promise<string|null>} Flatpak app ID from .flatpak-info */
    async readFlatpakInfo(pid) {
        const text = await this._read(pid, 'root/.flatpak-info');
        return text === null ? null : parseFlatpakInfo(text);
    }

    _read(pid, relative) {
        if (!Number.isInteger(pid) || pid <= 0)
            return Promise.resolve(null);
        const path = `${this._procRoot}/${pid}/${relative}`;
        return new Promise(resolve => {
            Gio.File.new_for_path(path).load_contents_async(null, (file, res) => {
                try {
                    const [, bytes] = file.load_contents_finish(res);
                    resolve(new TextDecoder().decode(bytes));
                } catch (error) {
                    // Process gone, permission denied, not a Flatpak, …
                    this._log.debug(() => `cannot read ${relative} of pid ${pid}: ${error.message}`);
                    resolve(null);
                }
            });
        });
    }
}
