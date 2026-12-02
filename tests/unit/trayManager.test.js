// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {TrayManager} from '../../src/core/trayManager.js';

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const STATE = Object.freeze({id: 'chat', title: 'Chat', status: 'Active'});
const item = (n, busName = `:1.${n}`) => ({id: `${busName}/StatusNotifierItem`, busName, objectPath: '/StatusNotifierItem'});

/**
 * Fake proxies: init() resolves with STATE unless the test controls it via
 * `inits[busName]` (a deferred) or `failing` (a set of bus names).
 */
function setup({inits = {}, failing = new Set(), identityFor = () => ({desktopId: 'org.example.chat', step: 'cgroup-app'})} = {}) {
    const proxies = [];
    const forgotten = [];
    const events = [];
    const records = [];
    const log = {};
    for (const level of ['debug', 'info', 'warn', 'error'])
        log[level] = (message, context) => records.push({level, message, context});

    const manager = new TrayManager({
        createItemProxy: ({busName, objectPath, onChanged}) => {
            const proxy = {
                busName, objectPath, onChanged, destroyed: false, state: null,
                async init() {
                    if (failing.has(busName))
                        throw new Error('GetAll failed');
                    this.state = inits[busName] ? await inits[busName].promise : {...STATE};
                    return this.state;
                },
                destroy() {
                    this.destroyed = true;
                },
                activations: [],
                activate(x, y) {
                    this.activations.push([x, y]);
                    if (failing.has(`activate:${busName}`))
                        throw new Error('proxy broke');
                    return Promise.resolve({ok: true});
                },
            };
            proxies.push(proxy);
            return proxy;
        },
        identity: {
            resolve: async busName => identityFor(busName),
            forget: busName => forgotten.push(busName),
        },
        logger: log,
        onEntryAdded: e => events.push(['added', e.itemId, e]),
        onEntryChanged: (e, keys) => events.push(['changed', e.itemId, keys]),
        onEntryRemoved: e => events.push(['removed', e.itemId]),
    });
    return {manager, proxies, forgotten, events, records};
}

test('an added item becomes an entry with its identity and state', async () => {
    const {manager, events, records} = setup();
    await manager.itemAdded(item(1));
    const [entry] = manager.entries();
    assert.deepEqual(entry, {
        itemId: ':1.1/StatusNotifierItem', busName: ':1.1', objectPath: '/StatusNotifierItem',
        desktopId: 'org.example.chat', identityStep: 'cgroup-app', state: {...STATE}, notificationDot: false,
    });
    assert.equal(events[0][0], 'added');
    const info = records.find(r => r.message === 'tray item added');
    assert.equal(info.context.desktopId, 'org.example.chat');
    assert.equal(info.context.step, 'cgroup-app');
});

test('unresolved identity still produces an entry', async () => {
    const {manager} = setup({identityFor: () => ({desktopId: null, step: 'unresolved'})});
    await manager.itemAdded(item(1));
    assert.equal(manager.entries()[0].desktopId, null);
    assert.equal(manager.entries()[0].identityStep, 'unresolved');
});

test('duplicate registrations are ignored', async () => {
    const {manager, proxies} = setup();
    await manager.itemAdded(item(1));
    await manager.itemAdded(item(1));
    assert.equal(proxies.length, 1);
    assert.equal(manager.entries().length, 1);
});

test('a failing proxy init drops the item with a warning', async () => {
    const {manager, proxies, events, records, forgotten} = setup({failing: new Set([':1.1'])});
    await manager.itemAdded(item(1));
    assert.deepEqual(manager.entries(), []);
    assert.deepEqual(events, []);
    assert.ok(proxies[0].destroyed);
    assert.ok(records.some(r => r.level === 'warn' && r.context.operation === 'itemAdded'));
    assert.deepEqual(forgotten, [':1.1']);
});

test('an item removed while initializing is never published', async () => {
    const init = deferred();
    const {manager, proxies, events} = setup({inits: {':1.1': init}});
    const pending = manager.itemAdded(item(1));
    manager.itemRemoved(item(1));
    init.resolve({...STATE});
    await pending;
    assert.deepEqual(events, []);
    assert.deepEqual(manager.entries(), []);
    assert.ok(proxies[0].destroyed);
});

test('an item whose owner exits while its identity is resolved leaves nothing behind', async () => {
    const pending = deferred();
    const {manager, proxies, events, forgotten, records} = setup({identityFor: () => pending.promise});
    const adding = manager.itemAdded(item(1));
    await new Promise(r => setImmediate(r)); // init done, identity pending
    assert.equal(manager.size, 1, 'tracked while being set up');
    manager.itemRemoved(item(1));
    assert.equal(manager.size, 0);
    pending.resolve({desktopId: 'org.example.chat', step: 'window-tracker'});
    await adding;
    assert.deepEqual(events, []);
    assert.deepEqual(manager.entries(), []);
    assert.ok(proxies[0].destroyed);
    assert.deepEqual(forgotten, [':1.1']);
    assert.ok(!records.some(r => r.level === 'warn' || r.level === 'error'));
});

test('an init failure after removal is logged at debug only', async () => {
    const init = deferred();
    const {manager, records} = setup({inits: {':1.1': init}});
    const adding = manager.itemAdded(item(1));
    manager.itemRemoved(item(1));
    init.reject(new Error('The connection is closed'));
    await adding;
    assert.equal(manager.size, 0);
    assert.ok(!records.some(r => r.level === 'warn' || r.level === 'error'));
    assert.ok(records.some(r => r.level === 'debug' && /abandoned/.test(r.message())));
});

test('a restart under the same bus name during setup is published once, with the new identity', async () => {
    const first = deferred();
    let calls = 0;
    const {manager, events} = setup({
        identityFor: () => ++calls === 1 ? first.promise : {desktopId: 'org.example.chat', step: 'cgroup-app'},
    });
    const name = 'org.example.Chat';
    const old = manager.itemAdded(item(1, name));
    await new Promise(r => setImmediate(r));
    manager.itemRemoved(item(1, name)); // crashed
    await manager.itemAdded(item(1, name)); // restarted, same well-known name
    first.resolve({desktopId: 'stale', step: 'sni-id'});
    await old;
    assert.deepEqual(events.map(e => e[0]), ['added']);
    assert.equal(manager.entries().length, 1);
    assert.equal(manager.entries()[0].identityStep, 'cgroup-app');
});

test('removal publishes the event, destroys the proxy and forgets the identity', async () => {
    const {manager, proxies, events, forgotten} = setup();
    await manager.itemAdded(item(1));
    manager.itemRemoved(item(1));
    assert.deepEqual(events.map(e => e[0]), ['added', 'removed']);
    assert.ok(proxies[0].destroyed);
    assert.deepEqual(forgotten, [':1.1']);
    manager.itemRemoved(item(1)); // unknown now: no-op
    assert.equal(events.length, 2);
});

test('identity is forgotten only when the last item of a bus name goes', async () => {
    const {manager, forgotten} = setup();
    const a = {id: ':1.5/A', busName: ':1.5', objectPath: '/A'};
    const b = {id: ':1.5/B', busName: ':1.5', objectPath: '/B'};
    await manager.itemAdded(a);
    await manager.itemAdded(b);
    manager.itemRemoved(a);
    assert.deepEqual(forgotten, []);
    manager.itemRemoved(b);
    assert.deepEqual(forgotten, [':1.5']);
});

test('state changes are forwarded with the changed keys', async () => {
    const {manager, proxies, events} = setup();
    await manager.itemAdded(item(1));
    proxies[0].onChanged({...STATE, status: 'NeedsAttention'}, ['status']);
    assert.deepEqual(events[1].slice(0, 3), ['changed', ':1.1/StatusNotifierItem', ['status']]);
    assert.equal(manager.entries()[0].state.status, 'NeedsAttention');
});

test('changes during identity resolution are folded into the initial entry', async () => {
    const identity = deferred();
    const {manager, proxies, events} = setup({identityFor: () => identity.promise});
    const pending = manager.itemAdded(item(1));
    await new Promise(r => setImmediate(r)); // init done, identity pending
    proxies[0].state = {...STATE, status: 'Passive'};
    proxies[0].onChanged(proxies[0].state, ['status']); // not yet published: ignored
    identity.resolve({desktopId: 'org.example.chat', step: 'cgroup-app'});
    await pending;
    assert.deepEqual(events.map(e => e[0]), ['added']);
    assert.equal(manager.entries()[0].state.status, 'Passive');
});

test('destroy releases every proxy without emitting events', async () => {
    const {manager, proxies, events} = setup();
    await manager.itemAdded(item(1));
    await manager.itemAdded(item(2));
    events.length = 0;
    manager.destroy();
    assert.ok(proxies.every(p => p.destroyed));
    assert.deepEqual(events, []);
    assert.deepEqual(manager.entries(), []);
    await manager.itemAdded(item(3));
    assert.equal(proxies.length, 2, 'no new items after destroy');
});

test('a throwing listener is logged and does not break the manager', async () => {
    const {manager, records} = setup();
    manager._listeners.added = () => {
        throw new Error('ui broke');
    };
    await manager.itemAdded(item(1));
    assert.equal(manager.entries().length, 1);
    assert.ok(records.some(r => r.level === 'error' && r.message === 'tray listener failed'));
});

test('entries() returns copies', async () => {
    const {manager} = setup();
    await manager.itemAdded(item(1));
    manager.entries()[0].desktopId = 'mutated';
    assert.equal(manager.entries()[0].desktopId, 'org.example.chat');
});

test('entry() returns a copy of a published entry only', async () => {
    const {manager} = setup();
    await manager.itemAdded(item(1));
    const e = manager.entry(item(1).id);
    assert.equal(e.desktopId, 'org.example.chat');
    e.desktopId = 'changed';
    assert.equal(manager.entry(item(1).id).desktopId, 'org.example.chat');
    assert.equal(manager.entry('nope'), null);
});

test('activateItem() forwards to the proxy and never rejects', async () => {
    const {manager, proxies} = setup({failing: new Set(['activate::1.2'])});
    await manager.itemAdded(item(1));
    await manager.itemAdded(item(2));
    assert.deepEqual(await manager.activateItem(item(1).id, 10, 20), {ok: true});
    assert.deepEqual(proxies[0].activations, [[10, 20]]);
    const broken = await manager.activateItem(item(2).id, 0, 0);
    assert.equal(broken.ok, false);
    assert.equal((await manager.activateItem('unknown', 0, 0)).ok, false);
    manager.destroy();
    assert.equal((await manager.activateItem(item(1).id, 0, 0)).ok, false);
    assert.equal(proxies[0].activations.length, 1);
});

test('setNotificationDot updates every entry of the app and emits only real changes', async () => {
    const {manager, events} = setup({identityFor: busName => ({desktopId: busName === ':1.3' ? 'org.example.other' : 'org.example.chat', step: 'cgroup-app'})});
    await manager.itemAdded(item(1));
    await manager.itemAdded(item(2));
    await manager.itemAdded(item(3));
    assert.equal(manager.entry(item(1).id).notificationDot, false);
    events.length = 0;
    manager.setNotificationDot('org.example.chat', true);
    manager.setNotificationDot('org.example.chat', true);
    assert.deepEqual(events.map(e => [e[0], e[1], e[2]]), [
        ['changed', item(1).id, ['notificationDot']],
        ['changed', item(2).id, ['notificationDot']],
    ]);
    assert.equal(manager.entry(item(2).id).notificationDot, true);
    assert.equal(manager.entry(item(3).id).notificationDot, false);
    manager.setNotificationDot(null, true);
    manager.destroy();
    manager.setNotificationDot('org.example.chat', false);
    assert.equal(events.length, 2);
});
