// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
    parseAppUnit,
    parseCgroup,
    parseFlatpakInfo,
    parseStat,
    unescapeUnitName,
} from '../../src/core/processParsers.js';

const SLICE = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/';

test('unescapeUnitName decodes \\xNN', () => {
    assert.equal(unescapeUnitName('google\\x2dchrome'), 'google-chrome');
    assert.equal(unescapeUnitName('plain'), 'plain');
});

test('GNOME-launched scope gives the desktop ID', () => {
    assert.deepEqual(parseAppUnit('app-gnome-org.example.Editor-4242.scope'),
        {kind: 'app', appId: 'org.example.Editor', launcher: 'gnome'});
});

test('escaped dashes in desktop IDs are restored', () => {
    assert.deepEqual(parseAppUnit('app-gnome-google\\x2dchrome-1007.scope'),
        {kind: 'app', appId: 'google-chrome', launcher: 'gnome'});
});

test('Flatpak scope gives the Flatpak app ID', () => {
    assert.deepEqual(parseAppUnit('app-flatpak-org.example.Chat-1853820572.scope'),
        {kind: 'flatpak', appId: 'org.example.Chat', launcher: 'flatpak'});
});

test('service units with and without @random, with and without launcher', () => {
    assert.deepEqual(parseAppUnit('app-gnome-org.example.Mail@abc123.service'),
        {kind: 'app', appId: 'org.example.Mail', launcher: 'gnome'});
    assert.deepEqual(parseAppUnit('app-org.example.Tool.service'),
        {kind: 'app', appId: 'org.example.Tool'});
    assert.deepEqual(parseAppUnit('app-org.example.Tool-99.scope'),
        {kind: 'app', appId: 'org.example.Tool'});
});

test('D-Bus activated service', () => {
    assert.deepEqual(parseAppUnit('app-dbus\\x2d:1.2\\x2dorg.example.Daemon@0.service'),
        {kind: 'app', appId: 'org.example.Daemon', launcher: 'dbus'});
});

test('Snap units', () => {
    assert.deepEqual(parseAppUnit('snap.examplesnap.examplesnap-0b1c2d3e-aaaa-bbbb.scope'),
        {kind: 'snap', appId: 'examplesnap_examplesnap', snapName: 'examplesnap', snapApp: 'examplesnap'});
    assert.deepEqual(parseAppUnit('snap.tools.cli.service'),
        {kind: 'snap', appId: 'tools_cli', snapName: 'tools', snapApp: 'cli'});
});

test('non-application units are ignored', () => {
    for (const unit of ['org.gnome.Shell@user.service', 'gnome-software.service',
        'ptyxis-spawn-1c8c4288.scope', 'app.slice', 'session.slice', 'app-.scope',
        'app-a-b-c-1.scope', '', null])
        assert.equal(parseAppUnit(unit), null, String(unit));
});

test('parseCgroup finds the app unit in a v2 path', () => {
    assert.deepEqual(parseCgroup(`${SLICE}app-flatpak-org.example.Chat-77.scope\n`),
        {kind: 'flatpak', appId: 'org.example.Chat', launcher: 'flatpak'});
});

test('parseCgroup picks the innermost app unit of nested paths', () => {
    const text = `${SLICE}app-gnome-org.example.Outer-1.scope/app-gnome-org.example.Inner-2.scope\n`;
    assert.equal(parseCgroup(text).appId, 'org.example.Inner');
});

test('parseCgroup supports cgroup v1 name=systemd', () => {
    const text = '12:memory:/user.slice\n1:name=systemd:/user.slice/app-gnome-org.example.Old-5.scope\n';
    assert.equal(parseCgroup(text).appId, 'org.example.Old');
});

test('parseCgroup returns null for sessions, services and garbage', () => {
    assert.equal(parseCgroup('0::/user.slice/user-1000.slice/user@1000.service/session.slice/org.gnome.Shell@user.service\n'), null);
    assert.equal(parseCgroup(''), null);
    assert.equal(parseCgroup('garbage'), null);
    assert.equal(parseCgroup(undefined), null);
});

test('parseStat handles plain and tricky command names', () => {
    assert.deepEqual(parseStat('1234 (bash) S 1200 1234 1234 0 -1'),
        {pid: 1234, comm: 'bash', state: 'S', ppid: 1200});
    assert.deepEqual(parseStat('1009 (we ird) (x)) S 1001 1 1 0'),
        {pid: 1009, comm: 'we ird) (x)', state: 'S', ppid: 1001});
    assert.deepEqual(parseStat('7 (Web Content) R 1 7 7\n'),
        {pid: 7, comm: 'Web Content', state: 'R', ppid: 1});
});

test('parseStat rejects malformed input', () => {
    for (const bad of ['', 'no parens', '(x) S 1', '12 (x)', '12 (x) S notanumber', null])
        assert.equal(parseStat(bad), null, String(bad));
});

test('parseFlatpakInfo reads [Application] name', () => {
    const text = '[Application]\nname=org.example.Chat\nruntime=runtime/x/y/z\n\n[Instance]\ninstance-id=1\n';
    assert.equal(parseFlatpakInfo(text), 'org.example.Chat');
    assert.equal(parseFlatpakInfo('# comment\n[Application]\nname = org.example.Spaced \n'), 'org.example.Spaced');
});

test('parseFlatpakInfo ignores other sections and garbage', () => {
    assert.equal(parseFlatpakInfo('[Instance]\nname=not-this\n'), null);
    assert.equal(parseFlatpakInfo(''), null);
    assert.equal(parseFlatpakInfo(null), null);
});
