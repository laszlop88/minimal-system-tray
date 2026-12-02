// SPDX-License-Identifier: GPL-3.0-or-later
//
// The tray pipeline of extension.js without GNOME Shell, on the private bus:
// watcher → tray manager (item proxies, identity resolver) → notification
// dots. Shared by D-Bus tests of crashes, restarts and malformed items.

import GLib from 'gi://GLib';

import {captureLogger, sessionBus, waitForNameVanished, waitUntil} from './dbus.js';
import {spawnMockItem} from './mockProcess.js';
import {ApplicationIdentityResolver} from '../../../src/core/applicationIdentity.js';
import {NotificationDots} from '../../../src/core/notificationDots.js';
import {TrayManager} from '../../../src/core/trayManager.js';
import {StatusNotifierItemProxy} from '../../../src/dbus/statusNotifierItem.js';
import {StatusNotifierWatcher, WATCHER_NAME} from '../../../src/dbus/statusNotifierWatcher.js';
import {ProcessInfo} from '../../../src/system/processInfo.js';

export const APP = 'org.example.crashy';

/**
 * Watcher → manager → dots, as in extension.js. The window tracker is faked:
 * every PID in `appPids` belongs to APP, so the identity comes from the real
 * PID of the child process (step window-tracker). /proc is hidden so the
 * result does not depend on how the tests were started.
 *
 * @param {object} [options] options
 * @param {Function} [options.beforePid] awaited before each PID lookup
 * @param {number} [options.callTimeout] item call timeout in ms
 * @param {string[]} [options.knownApps] app IDs the shell can look up by name
 */
export function startPipeline({beforePid = async () => {}, callTimeout, knownApps = []} = {}) {
    const connection = sessionBus();
    const log = captureLogger();
    const events = [];
    const appPids = new Set();
    const known = new Map(knownApps.map(a => [a.toLowerCase(), `${a}.desktop`]));
    const processInfo = new ProcessInfo({connection, logger: log, procRoot: '/nonexistent'});
    const identity = new ApplicationIdentityResolver({
        processInfo: {
            getPidForBusName: async name => {
                await beforePid(name);
                return processInfo.getPidForBusName(name);
            },
            readCgroup: pid => processInfo.readCgroup(pid),
            readFlatpakInfo: pid => processInfo.readFlatpakInfo(pid),
            readParentPid: pid => processInfo.readParentPid(pid),
        },
        shellApps: {
            appIdForPid: pid => appPids.has(pid) ? `${APP}.desktop` : null,
            lookupDesktopId: c => known.get(c.toLowerCase()) ?? null,
        },
        logger: log,
    });
    let manager = null;
    const dots = new NotificationDots({
        isFocused: () => false,
        onChange: (desktopId, hasDot) => manager.setNotificationDot(desktopId, hasDot),
        logger: log,
    });
    manager = new TrayManager({
        createItemProxy: opts => new StatusNotifierItemProxy({connection, logger: log, callTimeout, ...opts}),
        identity,
        logger: log,
        onEntryAdded: e => {
            events.push(['added', e]);
            dots.trayItemAdded(e.desktopId);
        },
        onEntryChanged: (e, keys) => events.push(['changed', e, keys]),
        onEntryRemoved: e => {
            events.push(['removed', e]);
            dots.trayItemRemoved(e.desktopId);
        },
    });
    const watcher = new StatusNotifierWatcher({
        connection,
        logger: log,
        onItemAdded: item => manager.itemAdded(item),
        onItemRemoved: item => manager.itemRemoved(item),
    });
    watcher.start();

    return {
        watcher, manager, identity, dots, events, log, appPids,
        problems: (levels = ['error']) => log.records.filter(r => levels.includes(r.level))
            .map(r => `${r.level}: ${r.message}`),
        async stop() {
            watcher.destroy();
            manager.destroy();
            dots.clear();
            await waitForNameVanished(sessionBus(), WATCHER_NAME);
        },
    };
}

export function settle(ms = 100) {
    return new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        r();
        return GLib.SOURCE_REMOVE;
    }));
}

/** Run `fn` with a started pipeline; child mock items are killed afterwards. */
export async function withPipeline(options, fn) {
    const p = startPipeline(options);
    const children = [];
    p.spawn = async args => {
        const child = await spawnMockItem(args);
        children.push(child);
        return child;
    };
    try {
        await waitUntil(() => p.watcher.active, {what: 'watcher'});
        await fn(p);
    } finally {
        for (const child of children)
            await child.kill();
        await p.stop();
    }
}

