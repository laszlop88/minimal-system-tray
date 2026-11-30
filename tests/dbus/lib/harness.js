// SPDX-License-Identifier: GPL-3.0-or-later
//
// Minimal test harness for D-Bus tests running under gjs (ADR 0005).
// Test files call test(); run.js imports them and then calls run().

const tests = [];

/**
 * Register a test. The body may be async; Gio async calls complete normally
 * because gjs runs its main loop while run.js awaits run().
 *
 * @param {string} name test name
 * @param {Function} fn test body
 */
export function test(name, fn) {
    tests.push({name, fn});
}

export class AssertionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AssertionError';
    }
}

export const assert = {
    ok(value, message = 'expected value to be truthy') {
        if (!value)
            throw new AssertionError(message);
    },
    equal(actual, expected, message) {
        if (actual !== expected) {
            throw new AssertionError(message ??
                `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        }
    },
    deepEqual(actual, expected, message) {
        const a = JSON.stringify(actual);
        const e = JSON.stringify(expected);
        if (a !== e)
            throw new AssertionError(message ?? `expected ${e}, got ${a}`);
    },
    async rejects(fn, message = 'expected promise to reject') {
        try {
            await fn();
        } catch {
            return;
        }
        throw new AssertionError(message);
    },
};

/**
 * Run every registered test in order.
 *
 * Call it with top-level `await` from run.js: while a top-level await is
 * pending, gjs keeps its main loop running, so Gio async calls complete.
 * (Running an explicit GLib.MainLoop here would block promise jobs.)
 *
 * @returns {Promise<number>} the number of failed tests
 */
export async function run() {
    let failed = 0;
    for (const {name, fn} of tests) {
        try {
            await fn();
            print(`ok - ${name}`);
        } catch (e) {
            failed++;
            print(`not ok - ${name}`);
            printerr(`  ${e.name ?? 'Error'}: ${e.message}`);
            if (e.stack)
                printerr(e.stack.replace(/^/gm, '    '));
        }
    }
    print(`\n# ${tests.length - failed}/${tests.length} passed`);
    return failed;
}
