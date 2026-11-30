// SPDX-License-Identifier: GPL-3.0-or-later
//
// ProcessInfo (T-010) against the fake /proc tree and the private bus.

import Gio from 'gi://Gio';

import {test, assert} from './lib/harness.js';
import {captureLogger, sessionBus} from './lib/dbus.js';
import {MockStatusNotifierItem} from '../mocks/statusNotifierItem.js';
import {ProcessInfo} from '../../src/system/processInfo.js';

const PROC = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent()
    .get_child('fixtures').get_child('proc').get_path();

function fixtureInfo() {
    return new ProcessInfo({connection: sessionBus(), logger: captureLogger(), procRoot: PROC});
}

test('PID of a bus name is its owner process', async () => {
    const item = new MockStatusNotifierItem().start();
    try {
        const info = new ProcessInfo({connection: sessionBus(), logger: captureLogger()});
        const ownPid = new Gio.Credentials().get_unix_pid();
        assert.equal(await info.getPidForBusName(item.busName), ownPid);
        assert.equal(await info.getPidForBusName(item.uniqueName), ownPid);
    } finally {
        item.stop();
    }
});

test('PID lookup for a name without owner resolves to null', async () => {
    const info = fixtureInfo();
    assert.equal(await info.getPidForBusName('org.example.NobodyHere'), null);
});

test('cgroup scopes from the fixture tree', async () => {
    const info = fixtureInfo();
    assert.deepEqual(await info.readCgroup(1001), {kind: 'app', appId: 'org.example.Editor', launcher: 'gnome'});
    assert.equal((await info.readCgroup(1002)).kind, 'flatpak');
    assert.equal((await info.readCgroup(1003)).appId, 'examplesnap_examplesnap');
    assert.equal((await info.readCgroup(1007)).appId, 'example-browser');
    assert.equal(await info.readCgroup(1004), null, 'helper scope is not an app');
    assert.equal(await info.readCgroup(1006), null, 'session service is not an app');
});

test('parent PIDs, stopping at init', async () => {
    const info = fixtureInfo();
    assert.equal(await info.readParentPid(1004), 1005);
    assert.equal(await info.readParentPid(1009), 1004, 'tricky command name');
    assert.equal(await info.readParentPid(1006), null, 'parent is init');
});

test('.flatpak-info is read when present', async () => {
    const info = fixtureInfo();
    assert.equal(await info.readFlatpakInfo(1002), 'org.example.Chat');
    assert.equal(await info.readFlatpakInfo(1008), 'org.example.Sandboxed');
    assert.equal(await info.readFlatpakInfo(1001), null);
});

test('a process that has exited yields null everywhere, without throwing', async () => {
    const log = captureLogger();
    const info = new ProcessInfo({connection: sessionBus(), logger: log, procRoot: PROC});
    assert.equal(await info.readCgroup(4242), null);
    assert.equal(await info.readParentPid(4242), null);
    assert.equal(await info.readFlatpakInfo(4242), null);
    assert.equal(await info.readCgroup(-1), null);
    assert.ok(log.records.every(r => r.level === 'debug'));
});

test('the real /proc of this process can be read', async () => {
    const info = new ProcessInfo({connection: sessionBus(), logger: captureLogger()});
    const ownPid = new Gio.Credentials().get_unix_pid();
    const ppid = await info.readParentPid(ownPid);
    assert.ok(ppid === null || ppid > 1);
    await info.readCgroup(ownPid); // may or may not be an app scope; must not throw
});
