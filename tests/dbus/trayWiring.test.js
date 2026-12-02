// SPDX-License-Identifier: GPL-3.0-or-later
//
// Phase 2 pipeline (T-012) on the private bus: real watcher, item proxies,
// ProcessInfo and identity resolver; only the Shell app lookups are faked.

import {test, assert} from './lib/harness.js';
import {waitUntil} from './lib/dbus.js';
import {startPipeline} from './lib/pipeline.js';
import {MockStatusNotifierItem} from '../mocks/statusNotifierItem.js';

test('a registered item becomes a resolved tray entry and follows changes', async () => {
    const p = startPipeline({knownApps: ['org.example.MockChat']});
    const item = new MockStatusNotifierItem({id: 'org.example.MockChat', iconName: 'mail-unread'}).start();
    try {
        await waitUntil(() => p.watcher.active, {what: 'watcher'});
        await item.register('service');
        await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});

        const [entry] = p.manager.entries();
        assert.equal(entry.desktopId, 'org.example.mockchat');
        assert.equal(entry.identityStep, 'sni-id');
        assert.equal(entry.state.icon.name, 'mail-unread');
        assert.equal(p.identity.cacheSize, 1);

        item.setStatus('NeedsAttention');
        await waitUntil(() => p.events.some(e => e[0] === 'changed'), {what: 'change'});
        assert.equal(p.manager.entries()[0].state.status, 'NeedsAttention');

        item.stop();
        await waitUntil(() => p.events.some(e => e[0] === 'removed'), {what: 'removal'});
        assert.deepEqual(p.manager.entries(), []);
        assert.equal(p.identity.cacheSize, 0, 'identity forgotten with the bus name');
    } finally {
        item.stop();
        await p.stop();
    }
});

test('an unresolvable item is still shown', async () => {
    const p = startPipeline();
    const item = new MockStatusNotifierItem({id: 'tray_icon_7', busName: null}).start();
    try {
        await waitUntil(() => p.watcher.active, {what: 'watcher'});
        await item.register('path');
        await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});
        assert.equal(p.manager.entries()[0].desktopId, null);
        assert.equal(p.manager.entries()[0].identityStep, 'unresolved');
    } finally {
        item.stop();
        await p.stop();
    }
});

test('several applications at once, removed independently', async () => {
    const p = startPipeline({knownApps: ['org.example.A', 'org.example.B']});
    const a = new MockStatusNotifierItem({id: 'org.example.A'}).start();
    const b = new MockStatusNotifierItem({id: 'org.example.B'}).start();
    try {
        await waitUntil(() => p.watcher.active, {what: 'watcher'});
        await a.register();
        await b.register();
        await waitUntil(() => p.manager.entries().length === 2, {what: 'two entries'});
        assert.deepEqual(p.manager.entries().map(e => e.desktopId).sort(), ['org.example.a', 'org.example.b']);

        a.stop();
        await waitUntil(() => p.manager.entries().length === 1, {what: 'one left'});
        assert.equal(p.manager.entries()[0].desktopId, 'org.example.b');
    } finally {
        a.stop();
        b.stop();
        await p.stop();
    }
});

test('stopping the pipeline removes everything cleanly', async () => {
    const p = startPipeline({knownApps: ['org.example.A']});
    const a = new MockStatusNotifierItem({id: 'org.example.A'}).start();
    try {
        await waitUntil(() => p.watcher.active, {what: 'watcher'});
        await a.register();
        await waitUntil(() => p.manager.entries().length === 1, {what: 'entry'});
    } finally {
        await p.stop();
        a.stop();
    }
    assert.deepEqual(p.manager.entries(), []);
    assert.ok(!p.log.records.some(r => r.level === 'error'),
        JSON.stringify(p.log.records.filter(r => r.level === 'error').map(r => r.message)));
});
