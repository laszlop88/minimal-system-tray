// SPDX-License-Identifier: GPL-3.0-or-later

import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';

import {CleanupTracker} from '../../src/core/cleanupTracker.js';

function fakeLogger() {
    const records = [];
    const make = level => (message, context) => records.push({
        level,
        message: typeof message === 'function' ? message() : message,
        context,
    });
    return {
        records,
        debug: make('debug'),
        info: make('info'),
        warn: make('warn'),
        error: make('error'),
    };
}

let logger;
let tracker;

beforeEach(() => {
    logger = fakeLogger();
    tracker = new CleanupTracker({logger});
});

test('requires a logger', () => {
    assert.throws(() => new CleanupTracker({}), TypeError);
});

test('validates label and disposer', () => {
    assert.throws(() => tracker.add('', () => {}), TypeError);
    assert.throws(() => tracker.add('x', null), TypeError);
});

test('disposes in reverse registration order', () => {
    const order = [];
    tracker.add('a', () => order.push('a'));
    tracker.add('b', () => order.push('b'));
    tracker.add('c', () => order.push('c'));
    assert.equal(tracker.size, 3);

    assert.equal(tracker.disposeAll(), 0);
    assert.deepEqual(order, ['c', 'b', 'a']);
    assert.equal(tracker.size, 0);
});

test('disposeAll twice runs each disposer once', () => {
    let calls = 0;
    tracker.add('a', () => calls++);
    tracker.disposeAll();
    tracker.disposeAll();
    assert.equal(calls, 1);
});

test('a failing disposer is logged and does not stop the others', () => {
    const order = [];
    tracker.add('a', () => order.push('a'));
    tracker.add('broken', () => {
        throw new Error('boom');
    });
    tracker.add('c', () => order.push('c'));

    assert.equal(tracker.disposeAll(), 1);
    assert.deepEqual(order, ['c', 'a']);
    assert.equal(tracker.size, 0);

    const error = logger.records.find(r => r.level === 'error');
    assert.equal(error.context.resource, 'broken');
    assert.equal(error.context.operation, 'dispose');
    assert.equal(error.context.error.message, 'boom');
    assert.ok(logger.records.some(r => r.level === 'warn' && r.context.failures === 1));
});

test('early release runs the disposer once and removes the entry', () => {
    let calls = 0;
    const release = tracker.add('a', () => calls++);
    tracker.add('b', () => {});

    release();
    release();
    assert.equal(calls, 1);
    assert.equal(tracker.size, 1);

    tracker.disposeAll();
    assert.equal(calls, 1);
});

test('release after disposeAll is a no-op', () => {
    let calls = 0;
    const release = tracker.add('a', () => calls++);
    tracker.disposeAll();
    release();
    assert.equal(calls, 1);
});

test('a failing early release is logged, not thrown', () => {
    const release = tracker.add('broken', () => {
        throw new Error('boom');
    });
    assert.doesNotThrow(release);
    assert.ok(logger.records.some(r => r.level === 'error'));
});

test('resources added during disposal are released immediately', () => {
    const order = [];
    tracker.add('outer', () => {
        order.push('outer');
        tracker.add('late', () => order.push('late'));
    });
    tracker.disposeAll();
    assert.deepEqual(order, ['outer', 'late']);
    assert.equal(tracker.size, 0);
});

test('the tracker is reusable after disposeAll (enable/disable cycles)', () => {
    let calls = 0;
    for (let cycle = 0; cycle < 3; cycle++) {
        tracker.add('a', () => calls++);
        tracker.add('b', () => calls++);
        tracker.disposeAll();
        assert.equal(tracker.size, 0);
    }
    assert.equal(calls, 6);
});

test('successful releases are logged at debug only', () => {
    tracker.add('a', () => {});
    tracker.disposeAll();
    assert.deepEqual(logger.records.map(r => r.level), ['debug']);
    assert.equal(logger.records[0].message, 'released a');
});
