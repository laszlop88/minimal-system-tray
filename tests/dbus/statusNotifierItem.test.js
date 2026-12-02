// SPDX-License-Identifier: GPL-3.0-or-later
//
// StatusNotifierItemProxy (T-009, T-017): initial read, signal-driven updates
// and activation calls against the mock SNI item.

import GLib from 'gi://GLib';

import {test, assert} from './lib/harness.js';
import {captureLogger, sessionBus, waitUntil} from './lib/dbus.js';
import {MockStatusNotifierItem, solidPixmap} from '../mocks/statusNotifierItem.js';
import {StatusNotifierItemProxy} from '../../src/dbus/statusNotifierItem.js';
import {Outcome, performClick} from '../../src/core/clickActivation.js';

function sleep(ms) {
    return new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        r();
        return GLib.SOURCE_REMOVE;
    }));
}

/** Start a mock item and a proxy for it; clean both up afterwards. */
async function withProxy(mockOptions, fn) {
    const item = new MockStatusNotifierItem(mockOptions).start();
    const log = captureLogger();
    const changes = [];
    const proxy = new StatusNotifierItemProxy({
        connection: sessionBus(),
        busName: item.busName,
        objectPath: item.objectPath,
        logger: log,
        onChanged: (state, keys) => changes.push({state, keys}),
    });
    try {
        await proxy.init();
        await fn({item, proxy, log, changes});
    } finally {
        proxy.destroy();
        item.stop();
    }
}

const lastKeys = changes => changes[changes.length - 1].keys;

test('initial read returns the normalized state', () => withProxy({
    id: 'chat', title: 'Chat', status: 'Passive', iconName: 'chat-icon',
    iconPixmap: [solidPixmap(32), solidPixmap(16)],
    toolTip: ['chat-icon', [], 'Chat', ''],
}, async ({proxy, log, changes}) => {
    const s = proxy.state;
    assert.equal(s.id, 'chat');
    assert.equal(s.status, 'Passive');
    assert.equal(s.icon.name, 'chat-icon');
    assert.deepEqual(s.icon.pixmaps.map(p => p.width), [16, 32]);
    assert.equal(s.toolTip.title, 'Chat');
    assert.equal(changes.length, 0, 'no change callback for the initial read');
    const info = log.records.find(r => r.message === 'item properties read');
    assert.equal(info.context.sniId, 'chat');
    assert.equal(info.context.pixmaps, 2);
}));

test('each change signal updates the matching state key', () => withProxy({}, async ({item, proxy, changes}) => {
    const steps = [
        [() => item.setStatus('NeedsAttention'), 'status', s => s.status === 'NeedsAttention'],
        [() => item.setIconName('mail-read'), 'icon', s => s.icon.name === 'mail-read'],
        [() => item.setIconPixmap([solidPixmap(24)]), 'icon', s => s.icon.pixmaps[0]?.width === 24],
        [() => item.setAttentionIconName('mail-urgent'), 'attentionIcon', s => s.attentionIcon.name === 'mail-urgent'],
        [() => item.setOverlayIconName('emblem-new'), 'overlayIcon', s => s.overlayIcon.name === 'emblem-new'],
        [() => item.setTitle('Renamed'), 'title', s => s.title === 'Renamed'],
        [() => item.setToolTip(['', [], 'Tip', 'desc']), 'toolTip', s => s.toolTip.title === 'Tip'],
    ];
    for (const [change, key, check] of steps) {
        const before = changes.length;
        change();
        await waitUntil(() => changes.length > before && check(proxy.state), {what: key});
        assert.deepEqual(lastKeys(changes), [key], key);
    }
}));

test('simultaneous signals are coalesced', () => withProxy({}, async ({item, proxy, changes}) => {
    item.setIconName('a');
    item.setTitle('b');
    item.setOverlayIconName('c');
    await waitUntil(() => proxy.state.overlayIcon.name === 'c' && proxy.state.title === 'b',
        {what: 'all updates'});
    await sleep(100);
    assert.ok(changes.length <= 3, `expected at most 3 callbacks, got ${changes.length}`);
    const keys = new Set(changes.flatMap(c => c.keys));
    assert.deepEqual([...keys].sort(), ['icon', 'overlayIcon', 'title']);
}));

test('an unchanged re-read does not trigger a callback', () => withProxy({iconName: 'same'}, async ({item, changes}) => {
    item.setIconName('same'); // signal without an actual change
    await sleep(150);
    assert.equal(changes.length, 0);
}));

test('malformed properties are normalized and reported', () => withProxy({
    status: 'Bogus', iconPixmap: [[16, 16, new Uint8Array(10)], solidPixmap(16)],
}, async ({proxy, log}) => {
    assert.equal(proxy.state.status, 'Active');
    assert.equal(proxy.state.icon.pixmaps.length, 1);
    const warnings = log.records.filter(r => r.message === 'item property problem')
        .map(r => r.context.problem).join(' | ');
    assert.ok(/Status has unknown value/.test(warnings), warnings);
    assert.ok(/IconPixmap: dropped 1/.test(warnings), warnings);
}));

test('falls back to per-property reads when GetAll fails', () => withProxy({}, async ({item, proxy}) => {
    proxy._getAll = () => Promise.reject(new Error('GetAll not supported'));
    item.setTitle('via Get');
    await waitUntil(() => proxy.state.title === 'via Get', {what: 'fallback read'});
}));

test('init fails for an item that is not on the bus', async () => {
    const log = captureLogger();
    const proxy = new StatusNotifierItemProxy({
        connection: sessionBus(),
        busName: 'org.kde.StatusNotifierItem-0-404',
        objectPath: '/StatusNotifierItem',
        logger: log,
    });
    try {
        await assert.rejects(() => proxy.init());
        assert.ok(log.records.some(r => r.level === 'warn' && r.context.operation === 'GetAll'));
    } finally {
        proxy.destroy();
    }
});

test('destroy during init cancels quietly; init after destroy subscribes nothing', async () => {
    const item = new MockStatusNotifierItem({id: 'gone'}).start();
    const log = captureLogger();
    const make = () => new StatusNotifierItemProxy({
        connection: sessionBus(), busName: item.busName, objectPath: item.objectPath, logger: log,
    });
    try {
        const proxy = make();
        const pending = proxy.init();
        proxy.destroy(); // the item went away while GetAll was in flight
        await assert.rejects(() => pending);

        const late = make();
        late.destroy();
        await assert.rejects(() => late.init());
        assert.equal(late._subscriptions.length, 0);
        assert.deepEqual(log.records.filter(r => r.level !== 'debug').map(r => r.message), []);
    } finally {
        item.stop();
    }
});

test('no callbacks after destroy', () => withProxy({}, async ({item, proxy, changes}) => {
    proxy.destroy();
    item.setStatus('NeedsAttention');
    item.setTitle('ignored');
    await sleep(150);
    assert.equal(changes.length, 0);
    assert.equal(proxy.state, null);
}));

test('item exiting during a refresh is handled quietly', () => withProxy({}, async ({item, log}) => {
    item.setTitle('bye');
    item.stop();
    await sleep(200);
    assert.ok(!log.records.some(r => r.level === 'error'),
        JSON.stringify(log.records.filter(r => r.level === 'error').map(r => r.message)));
}));

// --- activation (T-017) -------------------------------------------------------------

test('Activate and SecondaryActivate arrive with their coordinates', () => withProxy({}, async ({item, proxy}) => {
    assert.deepEqual(await proxy.activate(120, 14), {ok: true});
    assert.deepEqual(await proxy.secondaryActivate(-5, 3.6), {ok: true});
    assert.deepEqual(item.calls.map(c => [c.method, c.args]), [['Activate', [120, 14]], ['SecondaryActivate', [-5, 4]]]);
}));

test('a failing Activate yields UnknownMethod as a result, not an exception', () => withProxy({failActivate: true},
    async ({item, proxy}) => {
        const result = await proxy.activate(1, 2);
        assert.equal(result.ok, false);
        assert.equal(result.dbusError, 'org.freedesktop.DBus.Error.UnknownMethod');
        assert.ok(result.error?.message, 'error described'); // a GLib.Error, not a JS Error
        assert.deepEqual(item.calls.map(c => c.method), ['Activate'], 'the call reached the item');
    }));

test('a failed Activate falls back to raising when the app has windows', () => withProxy({failActivate: true},
    async ({proxy}) => {
        const log = captureLogger();
        const raised = [];
        const outcome = await performClick({
            app: {hasWindows: true, focused: true},
            raise: () => raised.push(true),
            activate: () => proxy.activate(0, 0),
            logger: log,
            context: {itemId: proxy.itemId},
        });
        assert.equal(outcome, Outcome.FALLBACK_RAISED);
        assert.equal(raised.length, 1);
        const warn = log.records.find(r => r.level === 'warn');
        assert.equal(warn.context.dbusError, 'org.freedesktop.DBus.Error.UnknownMethod');
    }));

test('Activate on a vanished item or a destroyed proxy is a failed result', () => withProxy({}, async ({item, proxy}) => {
    item.stop();
    await sleep(50);
    const gone = await proxy.activate(0, 0);
    assert.equal(gone.ok, false);
    assert.ok(gone.error?.message, 'error described');
    proxy.destroy();
    assert.equal((await proxy.activate(0, 0)).ok, false);
}));
