// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

import {
    ApplicationIdentityResolver,
    MAX_PARENT_DEPTH,
    Step,
    canonicalDesktopId,
    nameCandidates,
} from '../../src/core/applicationIdentity.js';
import {parseCgroup, parseFlatpakInfo, parseStat} from '../../src/core/processParsers.js';

const PROC = fileURLToPath(new URL('../fixtures/proc/', import.meta.url));

/** processInfo backed by the fake /proc fixture tree, counting calls. */
function fixtureProcessInfo(pidByBus) {
    const calls = {pid: 0, cgroup: 0, flatpak: 0, parent: 0};
    const read = async (pid, file) => {
        try {
            return await readFile(`${PROC}${pid}/${file}`, 'utf8');
        } catch {
            return null; // process gone
        }
    };
    return {
        calls,
        async getPidForBusName(name) {
            calls.pid++;
            return pidByBus[name] ?? null;
        },
        async readCgroup(pid) {
            calls.cgroup++;
            const t = await read(pid, 'cgroup');
            return t === null ? null : parseCgroup(t);
        },
        async readFlatpakInfo(pid) {
            calls.flatpak++;
            const t = await read(pid, 'root/.flatpak-info');
            return t === null ? null : parseFlatpakInfo(t);
        },
        async readParentPid(pid) {
            calls.parent++;
            const t = await read(pid, 'stat');
            const s = t === null ? null : parseStat(t);
            return s && s.ppid > 1 ? s.ppid : null;
        },
    };
}

function fakeShell({windows = {}, apps = []} = {}) {
    const known = new Map(apps.map(a => [a.toLowerCase(), `${a}.desktop`]));
    return {
        appIdForPid: pid => windows[pid] ?? null,
        lookupDesktopId: candidate => known.get(candidate.toLowerCase().replace(/\.desktop$/, '')) ?? null,
    };
}

function logger() {
    const records = [];
    const make = level => (message, context) => records.push({level, message, context});
    return {records, debug: make('debug'), info: make('info'), warn: make('warn'), error: make('error')};
}

function resolver({pidByBus = {}, shell = fakeShell(), proc} = {}) {
    const log = logger();
    const processInfo = proc ?? fixtureProcessInfo(pidByBus);
    return {r: new ApplicationIdentityResolver({processInfo, shellApps: shell, logger: log}), log, processInfo};
}

// --- helpers ---------------------------------------------------------------------

test('canonicalDesktopId lowercases and strips prefix and suffix', () => {
    assert.equal(canonicalDesktopId('org.Example.App.desktop'), 'org.example.app');
    assert.equal(canonicalDesktopId('application://org.example.App.desktop'), 'org.example.app');
    assert.equal(canonicalDesktopId('  Firefox '), 'firefox');
    assert.equal(canonicalDesktopId('.desktop'), null);
    assert.equal(canonicalDesktopId(''), null);
    assert.equal(canonicalDesktopId(null), null);
});

test('nameCandidates derives distinct lookup candidates', () => {
    assert.deepEqual(nameCandidates('Example Browser'),
        ['Example Browser', 'example browser', 'example-browser', 'examplebrowser']);
    assert.deepEqual(nameCandidates('chat'), ['chat']);
    assert.deepEqual(nameCandidates('  '), []);
    assert.deepEqual(nameCandidates(undefined), []);
});

// --- resolution chain (fixtures: tests/fixtures/proc/README.md) ---------------------

const cases = [
    ['host app in app-gnome scope', 1001, 'org.example.editor', Step.CGROUP_APP, 0],
    ['Flatpak via cgroup', 1002, 'org.example.chat', Step.CGROUP_FLATPAK, 0],
    ['Snap', 1003, 'examplesnap_examplesnap', Step.CGROUP_SNAP, 0],
    ['Electron helper via parent walk', 1004, 'com.example.electron', Step.CGROUP_APP, 1],
    ['escaped dash in desktop ID', 1007, 'example-browser', Step.CGROUP_APP, 0],
    ['Flatpak via .flatpak-info only', 1008, 'org.example.sandboxed', Step.FLATPAK_INFO, 0],
    ['two-level parent walk', 1009, 'com.example.electron', Step.CGROUP_APP, 2],
];

for (const [name, pid, desktopId, step, depth] of cases) {
    test(`resolves ${name}`, async () => {
        const {r, log} = resolver({pidByBus: {':1.10': pid}});
        const result = await r.resolve(':1.10');
        assert.deepEqual(result, {desktopId, step, depth, pid});
        const info = log.records.find(x => x.message === 'application identity resolved');
        assert.equal(info.context.step, step, 'successful step is logged (FR-ID-06)');
        assert.equal(info.context.desktopId, desktopId);
    });
}

test('window tracker wins over cgroup', async () => {
    const {r} = resolver({
        pidByBus: {':1.10': 1001},
        shell: fakeShell({windows: {1001: 'org.example.Editor.desktop'}}),
    });
    assert.deepEqual(await r.resolve(':1.10'),
        {desktopId: 'org.example.editor', step: Step.WINDOW_TRACKER, depth: 0, pid: 1001});
});

test('window tracker on an ancestor is found during the parent walk', async () => {
    const {r} = resolver({
        pidByBus: {':1.10': 1006},
        shell: fakeShell({windows: {}}),
    });
    // 1006's parent is init: nothing to walk, falls through to unresolved
    assert.equal((await r.resolve(':1.10')).step, Step.UNRESOLVED);

    const {r: r2} = resolver({
        pidByBus: {':1.11': 1004},
        shell: fakeShell({windows: {1005: 'com.example.Electron'}}),
    });
    assert.deepEqual(await r2.resolve(':1.11'),
        {desktopId: 'com.example.electron', step: Step.WINDOW_TRACKER, depth: 1, pid: 1004});
});

test('unresolvable process falls back to the SNI Id', async () => {
    const {r} = resolver({
        pidByBus: {':1.10': 1006},
        shell: fakeShell({apps: ['org.example.Daemon']}),
    });
    assert.deepEqual(await r.resolve(':1.10', {id: 'org.example.daemon', title: 'Whatever'}),
        {desktopId: 'org.example.daemon', step: Step.SNI_ID, depth: 0, pid: 1006});
});

test('then to the SNI Title, normalized', async () => {
    const {r} = resolver({
        pidByBus: {':1.10': 1006},
        shell: fakeShell({apps: ['example-daemon']}),
    });
    assert.deepEqual(await r.resolve(':1.10', {id: 'tray_icon_1', title: 'Example Daemon'}),
        {desktopId: 'example-daemon', step: Step.SNI_TITLE, depth: 0, pid: 1006});
});

test('completely unresolvable gives null and is logged', async () => {
    const {r, log} = resolver({pidByBus: {':1.10': 1006}});
    assert.deepEqual(await r.resolve(':1.10', {id: 'x', title: 'y'}),
        {desktopId: null, step: Step.UNRESOLVED, depth: 0, pid: 1006});
    assert.ok(log.records.some(x => x.message === 'application identity unresolved'));
});

test('a bus name without PID goes straight to the name fallback', async () => {
    const {r, processInfo} = resolver({shell: fakeShell({apps: ['org.example.Chat']})});
    assert.deepEqual(await r.resolve(':1.99', {id: 'org.example.Chat'}),
        {desktopId: 'org.example.chat', step: Step.SNI_ID, depth: 0, pid: null});
    assert.equal(processInfo.calls.cgroup, 0);
});

test('a process that exits mid-resolution does not throw', async () => {
    // PID 4242 has no fixture files: every read returns null.
    const {r} = resolver({pidByBus: {':1.10': 4242}, shell: fakeShell({apps: ['org.example.Chat']})});
    assert.deepEqual(await r.resolve(':1.10', {id: 'org.example.Chat'}),
        {desktopId: 'org.example.chat', step: Step.SNI_ID, depth: 0, pid: 4242});
});

test('failing lookups are logged and skipped', async () => {
    const proc = fixtureProcessInfo({':1.10': 1001});
    proc.readCgroup = async () => {
        throw new Error('EACCES');
    };
    const shell = fakeShell();
    shell.appIdForPid = () => {
        throw new Error('shell not ready');
    };
    const {r, log} = resolver({proc, shell});
    const result = await r.resolve(':1.10');
    assert.equal(result.step, Step.UNRESOLVED, '1001 has no .flatpak-info and its parent has no fixture');
    const ops = log.records.filter(x => x.level === 'warn').map(x => x.context.operation);
    assert.ok(ops.includes('readCgroup') && ops.includes('appIdForPid'), ops.join());
});

test('a parent cycle terminates', async () => {
    const proc = fixtureProcessInfo({':1.10': 5000});
    proc.readCgroup = async () => null;
    proc.readFlatpakInfo = async () => null;
    proc.readParentPid = async pid => (pid === 5000 ? 5001 : 5000);
    const {r} = resolver({proc});
    assert.equal((await r.resolve(':1.10')).step, Step.UNRESOLVED);
    assert.ok(proc.calls.cgroup <= 2);
});

test('the parent walk is bounded', async () => {
    const proc = fixtureProcessInfo({':1.10': 10});
    proc.readCgroup = async () => null;
    proc.readFlatpakInfo = async () => null;
    let calls = 0;
    proc.readParentPid = async pid => {
        calls++;
        return pid + 1;
    };
    const {r} = resolver({proc});
    await r.resolve(':1.10');
    assert.equal(calls, MAX_PARENT_DEPTH + 1);
});

// --- caching (FR-ID-05, NFR-PERF-03) -----------------------------------------------

test('results are cached per bus name; /proc is read once', async () => {
    const {r, processInfo} = resolver({pidByBus: {':1.10': 1002}});
    const a = await r.resolve(':1.10');
    const b = await r.resolve(':1.10');
    assert.equal(a, b);
    assert.equal(processInfo.calls.pid, 1);
    assert.equal(processInfo.calls.cgroup, 1);
    assert.equal(r.cacheSize, 1);
});

test('concurrent resolutions of one bus name share the work', async () => {
    const {r, processInfo} = resolver({pidByBus: {':1.10': 1004}});
    const [a, b] = await Promise.all([r.resolve(':1.10'), r.resolve(':1.10')]);
    assert.equal(a, b);
    assert.equal(processInfo.calls.pid, 1);
});

test('forget drops the cache so a restarted app is re-resolved', async () => {
    const pidByBus = {'org.kde.StatusNotifierItem-1-1': 1001};
    const {r, processInfo} = resolver({pidByBus});
    assert.equal((await r.resolve('org.kde.StatusNotifierItem-1-1')).desktopId, 'org.example.editor');

    r.forget('org.kde.StatusNotifierItem-1-1');
    pidByBus['org.kde.StatusNotifierItem-1-1'] = 1002; // same name, new process
    assert.equal((await r.resolve('org.kde.StatusNotifierItem-1-1')).desktopId, 'org.example.chat');
    assert.equal(processInfo.calls.pid, 2);

    r.clear();
    assert.equal(r.cacheSize, 0);
});

test('logs contain no SNI Title', async () => {
    const {r, log} = resolver({pidByBus: {':1.10': 1006}});
    await r.resolve(':1.10', {id: 'x', title: 'Private Title'});
    assert.doesNotMatch(JSON.stringify(log.records), /Private Title/);
});
