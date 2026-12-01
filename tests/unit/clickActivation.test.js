// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
    Action,
    Outcome,
    decideAfterActivateFailure,
    decideClick,
    performClick,
} from '../../src/core/clickActivation.js';

function fakeLogger() {
    const records = [];
    const log = {records};
    for (const level of ['debug', 'info', 'warn', 'error'])
        log[level] = (message, context) => records.push({level, message, context});
    return log;
}

test('decision for every FR-ACT case', () => {
    // FR-ACT-01: windows, not focused -> raise
    assert.equal(decideClick({hasWindows: true, focused: false}), Action.RAISE);
    // FR-ACT-02: focused -> Activate
    assert.equal(decideClick({hasWindows: true, focused: true}), Action.ACTIVATE);
    // FR-ACT-03: no windows, or unidentified -> Activate
    assert.equal(decideClick({hasWindows: false, focused: false}), Action.ACTIVATE);
    assert.equal(decideClick(null), Action.ACTIVATE);
    assert.equal(decideClick(undefined), Action.ACTIVATE);
    // FR-ACT-04: after a failed Activate, raise only with windows
    assert.equal(decideAfterActivateFailure({hasWindows: true, focused: true}), Action.RAISE);
    assert.equal(decideAfterActivateFailure({hasWindows: false, focused: false}), null);
    assert.equal(decideAfterActivateFailure(null), null);
});

/** Run performClick with recording fakes. */
async function click(app, {activateResult = {ok: true}, raiseThrows = false} = {}) {
    const calls = [];
    const logger = fakeLogger();
    const outcome = await performClick({
        app,
        raise: () => {
            calls.push('raise');
            if (raiseThrows)
                throw new Error('no window');
        },
        activate: () => {
            calls.push('activate');
            return typeof activateResult === 'function' ? activateResult() : Promise.resolve(activateResult);
        },
        logger,
        context: {itemId: 'i', appId: 'org.example.app'},
    });
    return {outcome, calls, records: logger.records};
}

test('not focused with windows: raised, Activate not called (FR-ACT-01)', async () => {
    const {outcome, calls} = await click({hasWindows: true, focused: false});
    assert.equal(outcome, Outcome.RAISED);
    assert.deepEqual(calls, ['raise']);
});

test('focused: Activate is called, not raise (FR-ACT-02)', async () => {
    const {outcome, calls} = await click({hasWindows: true, focused: true});
    assert.equal(outcome, Outcome.ACTIVATED);
    assert.deepEqual(calls, ['activate']);
});

test('no windows or unidentified: Activate (FR-ACT-03)', async () => {
    for (const app of [{hasWindows: false, focused: false}, null]) {
        const {outcome, calls} = await click(app);
        assert.equal(outcome, Outcome.ACTIVATED);
        assert.deepEqual(calls, ['activate']);
    }
});

test('Activate failure with windows falls back to raise, logged at WARN (FR-ACT-04)', async () => {
    const error = new Error('GDBus.Error:org.freedesktop.DBus.Error.UnknownMethod: no');
    const {outcome, calls, records} = await click({hasWindows: true, focused: true},
        {activateResult: {ok: false, error, dbusError: 'org.freedesktop.DBus.Error.UnknownMethod'}});
    assert.equal(outcome, Outcome.FALLBACK_RAISED);
    assert.deepEqual(calls, ['activate', 'raise']);
    const warn = records.find(r => r.level === 'warn');
    assert.equal(warn.context.dbusError, 'org.freedesktop.DBus.Error.UnknownMethod');
    assert.equal(warn.context.fallback, 'raise');
    assert.equal(warn.context.appId, 'org.example.app');
    assert.equal(warn.context.error, error);
});

test('Activate failure without windows is failed, logged at WARN', async () => {
    const {outcome, calls, records} = await click(null, {activateResult: {ok: false, error: new Error('x')}});
    assert.equal(outcome, Outcome.FAILED);
    assert.deepEqual(calls, ['activate']);
    assert.equal(records.find(r => r.level === 'warn').context.fallback, 'none');
});

test('a throwing or rejecting activate is a failure, not an exception', async () => {
    const thrown = await click({hasWindows: true, focused: true}, {
        activateResult: () => {
            throw new Error('sync');
        },
    });
    assert.equal(thrown.outcome, Outcome.FALLBACK_RAISED);
    const rejected = await click(null, {activateResult: () => Promise.reject(new Error('async'))});
    assert.equal(rejected.outcome, Outcome.FAILED);
});

test('a failing raise is logged at ERROR and reported as failed', async () => {
    const direct = await click({hasWindows: true, focused: false}, {raiseThrows: true});
    assert.equal(direct.outcome, Outcome.FAILED);
    assert.equal(direct.records.filter(r => r.level === 'error').length, 1);
    const fallback = await click({hasWindows: true, focused: true}, {activateResult: {ok: false}, raiseThrows: true});
    assert.equal(fallback.outcome, Outcome.FAILED);
});
