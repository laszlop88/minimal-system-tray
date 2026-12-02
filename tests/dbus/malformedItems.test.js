// SPDX-License-Identifier: GPL-3.0-or-later
//
// Disconnects and malformed SNI data (T-030; NFR-REL-02, NFR-REL-03,
// FR-LIFE-03): items with wrong property types or none at all, registrations
// pointing at nothing, items that answer late or never, and items coming
// back after the watcher vanished and reappeared (as on a screen lock).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {call, sessionBus, waitUntil} from './lib/dbus.js';
import {settle, startPipeline, withPipeline} from './lib/pipeline.js';
import {MockStatusNotifierItem, RawStatusNotifierItem} from '../mocks/statusNotifierItem.js';
import {WATCHER_INTERFACE, WATCHER_NAME, WATCHER_PATH} from '../../src/dbus/statusNotifierWatcher.js';

const warnings = p => p.log.records.filter(r => r.level === 'warn');
const problemsOf = p => warnings(p).filter(r => r.message === 'item property problem')
    .map(r => r.context.problem).join(' | ');

function registerForeign(service) {
    return call(sessionBus(), {
        name: WATCHER_NAME, path: WATCHER_PATH, iface: WATCHER_INTERFACE,
        method: 'RegisterStatusNotifierItem', params: new GLib.Variant('(s)', [service]),
    });
}

async function withRaw(props, fn, register = item => item.register()) {
    const item = new RawStatusNotifierItem(props).start();
    try {
        await withPipeline({}, async p => {
            await register(item);
            await fn(p, item);
        });
    } finally {
        item.stop();
    }
}

test('wrong property types are corrected, reported and shown with defaults', () => withRaw({
    Id: ['s', 'raw-item'],
    Status: ['u', 7],
    Title: ['i', 3],
    IconName: ['as', ['not', 'a', 'string']],
    IconPixmap: ['a(iiai)', [[2, 2, [1, 2, 3, 4]]]],
    AttentionIconPixmap: ['a(iiay)', [[4096, 4096, new Uint8Array(4)]]],
    WindowId: ['s', 'nope'],
    ToolTip: ['s', 'tip'],
    ItemIsMenu: ['s', 'yes'],
    Menu: ['o', '/'],
}, async p => {
    await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});
    const {state} = p.manager.entries()[0];
    assert.equal(state.id, 'raw-item');
    assert.equal(state.status, 'Active');
    assert.equal(state.title, '');
    assert.deepEqual([state.icon.name, state.icon.pixmaps.length], ['', 0]);
    assert.equal(state.attentionIcon.pixmaps.length, 0);
    assert.deepEqual([state.windowId, state.itemIsMenu, state.menu], [0, false, '/NO_DBUSMENU']);
    const problems = problemsOf(p);
    for (const expected of ['Status has wrong type', 'Title has wrong type', 'IconName has wrong type',
        'IconPixmap: dropped 1', 'AttentionIconPixmap: dropped 1', 'WindowId has wrong type',
        'ToolTip is malformed', 'ItemIsMenu has wrong type', 'item has no icon'])
        assert.ok(problems.includes(expected), `missing "${expected}" in: ${problems}`);
    assert.deepEqual(p.problems(), []);
}));

test('an item without any property is shown with defaults and a warning', () => withRaw({}, async p => {
    await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});
    const {state} = p.manager.entries()[0];
    assert.deepEqual([state.id, state.status, state.icon.name], ['', 'Active', '']);
    assert.ok(problemsOf(p).includes('item has no icon'), problemsOf(p));
    assert.deepEqual(p.problems(), []);
}));

test('a registration pointing at no object is dropped with a warning', () => withRaw({Id: ['s', 'x']},
    async p => {
        await waitUntil(() => warnings(p).some(r => r.message === 'could not set up tray item'),
            {what: 'setup warning'});
        assert.equal(p.manager.size, 0);
        assert.deepEqual(p.manager.entries(), []);
        assert.equal(p.identity.cacheSize, 0);
        assert.deepEqual(p.problems(), []);
    },
    item => call(item.connection, {
        name: WATCHER_NAME, path: WATCHER_PATH, iface: WATCHER_INTERFACE,
        method: 'RegisterStatusNotifierItem', params: new GLib.Variant('(s)', ['/Nothing/Here']),
    })));

test('an item that answers late is shown once it answers', () => withPipeline({callTimeout: 2000}, async p => {
    const child = await p.spawn(['--id', 'slow', '--register', 'none']);
    child.freeze();
    await registerForeign(child.busName);
    await waitUntil(() => p.manager.size === 1, {what: 'setup started'});
    await settle(300);
    assert.deepEqual(p.manager.entries(), [], 'nothing shown while unanswered');
    child.thaw();
    await waitUntil(() => p.manager.entries().length === 1, {what: 'entry after the answer'});
    assert.equal(p.manager.entries()[0].state.id, 'slow');
    assert.deepEqual(p.problems(['warn', 'error']), []);
}));

test('an item that never answers is dropped with a warning after the timeout', () =>
    withPipeline({callTimeout: 300}, async p => {
        const child = await p.spawn(['--id', 'hung', '--register', 'none']);
        child.freeze();
        await registerForeign(child.busName);
        await waitUntil(() => p.manager.size === 1, {what: 'setup started'});
        await waitUntil(() => p.manager.size === 0, {what: 'dropped after the timeout'});
        const setup = warnings(p).find(r => r.message === 'could not set up tray item');
        assert.ok(setup, 'warning logged');
        assert.ok(setup.context.error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT),
            `timed out, got ${setup.context.error.message}`);
        assert.deepEqual(p.manager.entries(), []);
        assert.equal(p.identity.cacheSize, 0);
        assert.deepEqual(p.problems(), []);
    }));

test('items come back exactly once after the watcher vanishes and returns', async () => {
    // A KDE-style name (also found by the watcher's bus scan) and an
    // Ayatana-style registration by path on a unique name (found only
    // because it registers again); both re-register like SNI libraries.
    const kde = new MockStatusNotifierItem({id: 'org.example.Kde', reregister: true}).start();
    const ayatana = new MockStatusNotifierItem({id: 'org.example.Ayatana', busName: null, reregister: true}).start();
    const silent = new MockStatusNotifierItem({id: 'org.example.Silent', busName: null}).start();
    try {
        for (let cycle = 1; cycle <= 3; cycle++) {
            const p = startPipeline();
            try {
                await waitUntil(() => p.watcher.active, {what: `watcher, cycle ${cycle}`});
                if (cycle === 1)
                    await Promise.all([kde.register(), ayatana.register(), silent.register()]);
                const expected = cycle === 1 ? 3 : 2;
                await waitUntil(() => p.manager.entries().length === expected,
                    {what: `${expected} entries, cycle ${cycle}`});
                await settle(200); // a late duplicate would show up now
                const ids = p.manager.entries().map(e => e.state.id).sort();
                assert.deepEqual(ids, cycle === 1
                    ? ['org.example.Ayatana', 'org.example.Kde', 'org.example.Silent']
                    : ['org.example.Ayatana', 'org.example.Kde'], `cycle ${cycle}`);
                assert.equal(p.events.filter(e => e[0] === 'added').length, expected, 'no duplicates');
                assert.deepEqual(p.problems(), []);
            } finally {
                await p.stop();
            }
        }
        assert.equal(ayatana.registrations, 3, 'registered once per watcher');
    } finally {
        kde.stop();
        ayatana.stop();
        silent.stop();
    }
});
