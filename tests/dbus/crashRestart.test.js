// SPDX-License-Identifier: GPL-3.0-or-later
//
// Crashes, restarts and identity races (T-029; NFR-REL-01, NFR-REL-04,
// NFR-REL-05, FR-DISC-06, FR-DISC-07, FR-ID-05) with the mock item running
// as a real child process that is killed with SIGKILL.

import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {call, captureLogger, sessionBus, waitForNameVanished, waitUntil} from './lib/dbus.js';
import {spawnMockItem} from './lib/mockProcess.js';
import {ApplicationIdentityResolver} from '../../src/core/applicationIdentity.js';
import {NotificationDots} from '../../src/core/notificationDots.js';
import {TrayManager} from '../../src/core/trayManager.js';
import {StatusNotifierItemProxy} from '../../src/dbus/statusNotifierItem.js';
import {
    StatusNotifierWatcher,
    WATCHER_INTERFACE,
    WATCHER_NAME,
    WATCHER_PATH,
} from '../../src/dbus/statusNotifierWatcher.js';
import {ProcessInfo} from '../../src/system/processInfo.js';

const APP = 'org.example.crashy';

/**
 * Watcher → manager → dots, as in extension.js. The window tracker is faked:
 * every PID in `appPids` belongs to APP, so the identity comes from the real
 * PID of the child process (step window-tracker). /proc is hidden so the
 * result does not depend on how the tests were started.
 *
 * @param {object} [options] options
 * @param {Function} [options.beforePid] awaited before each PID lookup
 */
function startPipeline({beforePid = async () => {}} = {}) {
    const connection = sessionBus();
    const log = captureLogger();
    const events = [];
    const appPids = new Set();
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
            lookupDesktopId: () => null,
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
        createItemProxy: opts => new StatusNotifierItemProxy({connection, logger: log, ...opts}),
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

function settle(ms = 100) {
    return new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        r();
        return GLib.SOURCE_REMOVE;
    }));
}

async function withPipeline(options, fn) {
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

test('a crashed item is removed with its identity and dot; the restart is resolved afresh', () =>
    withPipeline({}, async p => {
        const first = await p.spawn(['--id', 'crashy']);
        p.appPids.add(first.pid);
        await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});
        const [entry] = p.manager.entries();
        assert.equal(entry.desktopId, APP);
        assert.equal(entry.identityStep, 'window-tracker');
        assert.equal((await p.identity.resolve(entry.busName)).pid, first.pid);

        assert.equal(p.dots.notificationArrived(APP), 'set');
        assert.equal(p.manager.entries()[0].notificationDot, true);

        await first.kill();
        await waitUntil(() => p.manager.size === 0, {what: 'removal after SIGKILL'});
        assert.deepEqual(p.manager.entries(), []);
        assert.equal(p.identity.cacheSize, 0, 'identity forgotten');
        assert.equal(p.dots.has(APP), false, 'dot forgotten with the last tray item');

        const second = await p.spawn(['--id', 'crashy']);
        p.appPids.add(second.pid);
        await waitUntil(() => p.manager.entries().length === 1, {what: 'entry after restart'});
        const [again] = p.manager.entries();
        assert.equal(again.desktopId, APP, 'same application');
        assert.ok(again.busName !== entry.busName, 'fresh registration');
        assert.equal((await p.identity.resolve(again.busName)).pid, second.pid, 'new PID');
        assert.equal(again.notificationDot, false, 'no stale dot');
        assert.equal(p.events.filter(e => e[0] === 'added').length, 2);
        assert.equal(p.events.filter(e => e[0] === 'removed').length, 1);
        assert.deepEqual(p.problems(['warn', 'error']), []);
    }));

test('an item that exits while its identity is resolved leaves nothing behind', async () => {
    let reached = false;
    let release;
    const gate = new Promise(r => (release = r));
    await withPipeline({
        beforePid: async () => {
            reached = true;
            await gate;
        },
    }, async p => {
        const child = await p.spawn(['--id', 'racy']);
        await waitUntil(() => reached, {what: 'identity resolution started'});
        assert.equal(p.manager.size, 1, 'item is being set up');

        await child.kill();
        await waitUntil(() => p.watcher.items.length === 0, {what: 'watcher removal'});
        assert.equal(p.manager.size, 0, 'setup abandoned');
        release(); // the PID lookup now runs against a vanished name
        await settle();

        assert.deepEqual(p.events, []);
        assert.deepEqual(p.manager.entries(), []);
        assert.equal(p.identity.cacheSize, 0);
        assert.deepEqual(p.problems(['warn', 'error']), []);
    });
});

test('an item that crashes while its properties are read leaves nothing behind', () =>
    withPipeline({}, async p => {
        const child = await p.spawn(['--id', 'frozen', '--register', 'none']);
        child.freeze(); // GetAll will never be answered
        await call(sessionBus(), {
            name: WATCHER_NAME, path: WATCHER_PATH, iface: WATCHER_INTERFACE,
            method: 'RegisterStatusNotifierItem', params: new GLib.Variant('(s)', [child.busName]),
        });
        await waitUntil(() => p.manager.size === 1, {what: 'setup started'});
        await settle(); // GetAll is pending
        assert.deepEqual(p.manager.entries(), [], 'not published while unanswered');

        await child.kill();
        await waitUntil(() => p.manager.size === 0 && p.watcher.items.length === 0, {what: 'removal'});
        await settle();
        assert.deepEqual(p.events, []);
        assert.equal(p.identity.cacheSize, 0);
        assert.deepEqual(p.problems(), [], 'failures are warnings at most');
    }));

test('an item restarting many times quickly ends with exactly one entry', () =>
    withPipeline({}, async p => {
        let child = null;
        for (let i = 0; i < 5; i++) {
            child = await p.spawn(['--id', 'flappy']);
            p.appPids.add(child.pid);
            if (i < 4)
                await child.kill();
        }
        await waitUntil(() => p.manager.size === 1 && p.manager.entries().length === 1, {what: 'one entry'});
        await settle();
        const [entry] = p.manager.entries();
        assert.equal(entry.busName, child.busName);
        assert.equal(entry.desktopId, APP);
        assert.equal(p.identity.cacheSize, 1);
        const added = p.events.filter(e => e[0] === 'added').length;
        const removed = p.events.filter(e => e[0] === 'removed').length;
        assert.equal(added - removed, 1, `added ${added}, removed ${removed}`);
        assert.deepEqual(p.problems(), []);
    }));
