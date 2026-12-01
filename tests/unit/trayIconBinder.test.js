// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {TrayIconBinder} from '../../src/core/trayIconBinder.js';

const NO_ICON = {name: '', pixmaps: []};
const state = (name, extra = {}) => ({
    status: 'Active', icon: {name, pixmaps: []}, attentionIcon: NO_ICON, overlayIcon: NO_ICON, iconThemePath: '', title: '', ...extra,
});
const entry = (itemId, s = state(itemId)) => ({itemId, state: s});

/** Fake view: a list of shown icons in panel order, like the container. */
function setup({order = [], failCreate = new Set(), failDestroy = new Set()} = {}) {
    const panel = [];
    const records = [];
    const log = {};
    for (const level of ['debug', 'info', 'warn', 'error'])
        log[level] = (message, context) => records.push({level, message, context});
    const binder = new TrayIconBinder({
        createIcon: ({itemId, index}) => {
            if (failCreate.has(itemId))
                throw new Error('boom');
            const view = {
                itemId, calls: [],
                setIcons(input) {
                    this.calls.push(input);
                },
                destroy() {
                    if (failDestroy.has(itemId))
                        throw new Error('destroy failed');
                    panel.splice(panel.indexOf(view), 1);
                },
            };
            panel.splice(index, 0, view);
            return view;
        },
        getOrder: () => order,
        logger: log,
    });
    const ids = () => panel.map(v => v.itemId);
    return {binder, panel, ids, records};
}

test('each entry gets exactly one icon with its initial state', () => {
    const {binder, panel, ids} = setup({order: ['a']});
    binder.entryAdded(entry('a'));
    binder.entryAdded(entry('a'));
    assert.deepEqual(ids(), ['a']);
    assert.equal(panel[0].calls.length, 1);
    assert.equal(panel[0].calls[0].icon.name, 'a');
    assert.equal(binder.size, 1);
});

test('Passive items are shown too', () => {
    const {binder, ids} = setup({order: ['p']});
    binder.entryAdded(entry('p', state('p', {status: 'Passive'})));
    assert.deepEqual(ids(), ['p']);
});

test('icons follow registration order even when published out of order', () => {
    const {binder, ids} = setup({order: ['a', 'b', 'c']});
    binder.entryAdded(entry('c'));
    binder.entryAdded(entry('a'));
    binder.entryAdded(entry('b'));
    assert.deepEqual(ids(), ['a', 'b', 'c']);
});

test('an entry missing from the order is appended', () => {
    const {binder, ids} = setup({order: ['a']});
    binder.entryAdded(entry('a'));
    binder.entryAdded(entry('x'));
    assert.deepEqual(ids(), ['a', 'x']);
});

test('only icon-related changes reach the view', () => {
    const {binder, panel} = setup({order: ['a']});
    binder.entryAdded(entry('a'));
    binder.entryChanged(entry('a', state('a', {title: 'new'})), ['title', 'toolTip']);
    assert.equal(panel[0].calls.length, 1, 'title change ignored');
    binder.entryChanged(entry('a', state('b')), ['icon']);
    binder.entryChanged(entry('a', state('b', {iconThemePath: '/p'})), ['iconThemePath']);
    binder.entryChanged(entry('a', state('b', {overlayIcon: {name: 'o', pixmaps: []}})), ['overlayIcon']);
    assert.equal(panel[0].calls.length, 4);
    assert.equal(panel[0].calls[3].overlayIcon.name, 'o');
});

test('status and attention icon changes reach the view immediately (FR-ATT-04)', () => {
    const {binder, panel} = setup({order: ['a']});
    binder.entryAdded(entry('a'));
    assert.equal(panel[0].calls[0].status, 'Active');
    binder.entryChanged(entry('a', state('a', {status: 'NeedsAttention'})), ['status']);
    binder.entryChanged(entry('a', state('a', {status: 'NeedsAttention', attentionIcon: {name: 'att', pixmaps: []}})),
        ['attentionIcon']);
    binder.entryChanged(entry('a', state('a')), ['status', 'attentionIcon']);
    assert.deepEqual(panel[0].calls.map(c => [c.status, c.attentionIcon.name]),
        [['Active', ''], ['NeedsAttention', ''], ['NeedsAttention', 'att'], ['Active', '']]);
});

test('notification dot changes reach the view (FR-NDOT)', () => {
    const {binder, panel} = setup({order: ['a']});
    binder.entryAdded(entry('a'));
    assert.equal(panel[0].calls[0].notificationDot, false);
    binder.entryChanged({itemId: 'a', state: state('a'), notificationDot: true}, ['notificationDot']);
    binder.entryChanged({itemId: 'a', state: state('a'), notificationDot: false}, ['notificationDot']);
    assert.deepEqual(panel[0].calls.map(c => c.notificationDot), [false, true, false]);
});

test('changes for unknown entries are ignored', () => {
    const {binder} = setup();
    assert.doesNotThrow(() => binder.entryChanged(entry('z'), ['icon']));
});

test('removed entries lose their icon; the order of the rest stays', () => {
    const {binder, ids} = setup({order: ['a', 'b', 'c']});
    for (const id of ['a', 'b', 'c'])
        binder.entryAdded(entry(id));
    binder.entryRemoved(entry('b'));
    binder.entryRemoved(entry('b'));
    assert.deepEqual(ids(), ['a', 'c']);
    assert.equal(binder.size, 2);
});

test('destroy removes every icon and ignores later callbacks', () => {
    const {binder, ids, records} = setup({order: ['a', 'b']});
    binder.entryAdded(entry('a'));
    binder.entryAdded(entry('b'));
    binder.destroy();
    assert.deepEqual(ids(), []);
    binder.entryAdded(entry('a'));
    assert.deepEqual(ids(), []);
    assert.ok(records.some(r => r.message === 'tray icons destroyed' && r.context.count === 2));
});

test('view failures are logged, never thrown', () => {
    const {binder, ids, records} = setup({order: ['a', 'b'], failCreate: new Set(['a']), failDestroy: new Set(['b'])});
    assert.doesNotThrow(() => binder.entryAdded(entry('a')));
    binder.entryAdded(entry('b'));
    assert.deepEqual(ids(), ['b']);
    assert.doesNotThrow(() => binder.destroy());
    assert.equal(binder.size, 0);
    assert.equal(records.filter(r => r.level === 'error').length, 2);
});
