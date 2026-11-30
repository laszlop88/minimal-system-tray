// SPDX-License-Identifier: GPL-3.0-or-later

import {test, beforeEach, afterEach, mock} from 'node:test';
import assert from 'node:assert/strict';

import {
    CATEGORIES,
    Level,
    PREFIX,
    REDACTED,
    configureLogging,
    consoleSink,
    createLogger,
    describeError,
    formatRecord,
    getLevel,
    resetLogging,
    setLevel,
    setSinks,
} from '../../logger.js';

let records;

beforeEach(() => {
    resetLogging();
    records = [];
    setSinks([r => records.push(r)]);
});

afterEach(() => {
    resetLogging();
    mock.restoreAll();
});

// --- levels ----------------------------------------------------------------

test('INFO is the default level', () => {
    resetLogging();
    assert.equal(getLevel(), Level.INFO);
});

test('messages below the level are dropped', () => {
    const log = createLogger('SNIItem');
    log.debug('hidden');
    log.info('shown');
    log.warn('shown');
    log.error('shown');
    assert.deepEqual(records.map(r => r.levelName), ['INFO', 'WARN', 'ERROR']);
});

test('setLevel(DEBUG) enables debug messages', () => {
    setLevel(Level.DEBUG);
    const log = createLogger('SNIItem');
    log.debug('visible');
    assert.equal(records.length, 1);
    assert.equal(records[0].levelName, 'DEBUG');
    assert.equal(log.isDebugEnabled(), true);
});

test('setLevel(ERROR) keeps only errors', () => {
    setLevel(Level.ERROR);
    const log = createLogger('SNIItem');
    log.info('x');
    log.warn('x');
    log.error('x');
    assert.deepEqual(records.map(r => r.levelName), ['ERROR']);
});

test('setLevel rejects invalid levels', () => {
    assert.throws(() => setLevel(15), TypeError);
    assert.throws(() => setLevel('DEBUG'), TypeError);
});

// --- lazy evaluation (NFR-LOG-09) --------------------------------------------

test('lazy message and context are not evaluated when the level is disabled', () => {
    const log = createLogger('SNIItem');
    const message = mock.fn(() => 'expensive');
    const context = mock.fn(() => ({busName: ':1.1'}));
    log.debug(message, context);
    assert.equal(message.mock.callCount(), 0);
    assert.equal(context.mock.callCount(), 0);
    assert.equal(log.isDebugEnabled(), false);
});

test('lazy message and context are evaluated when enabled', () => {
    setLevel(Level.DEBUG);
    const log = createLogger('SNIItem');
    log.debug(() => 'computed', () => ({busName: ':1.1'}));
    assert.equal(records[0].message, 'computed');
    assert.deepEqual(records[0].context, {busName: ':1.1'});
});

// --- categories and prefix (NFR-LOG-04) ------------------------------------------

test('records carry the category', () => {
    createLogger('AppIdentity').info('resolved');
    assert.equal(records[0].category, 'AppIdentity');
});

test('all documented categories are accepted silently', () => {
    for (const category of CATEGORIES)
        createLogger(category);
    assert.equal(records.length, 0);
});

test('an unknown category is flagged once', () => {
    createLogger('NoSuchCategory');
    createLogger('NoSuchCategory');
    assert.equal(records.length, 1);
    assert.equal(records[0].levelName, 'WARN');
    assert.equal(records[0].context.category, 'NoSuchCategory');
});

test('formatted lines carry the extension prefix, category and level', () => {
    createLogger('SNIWatcher').info('registered', {busName: ':1.42', objectPath: '/StatusNotifierItem'});
    assert.equal(formatRecord(records[0]),
        `${PREFIX} [SNIWatcher] INFO registered (busName=:1.42 objectPath=/StatusNotifierItem)`);
});

test('context values with spaces are quoted', () => {
    createLogger('SNIItem').info('x', {operation: 'read props', pid: 7});
    assert.match(formatRecord(records[0]), /operation="read props" pid=7/);
});

test('undefined context values are omitted', () => {
    createLogger('SNIItem').info('x', {pid: undefined, appId: 'org.example.App'});
    assert.deepEqual(records[0].context, {appId: 'org.example.App'});
});

// --- privacy (NFR-PRIV-04) ---------------------------------------------------------

test('sensitive context keys are redacted', () => {
    createLogger('NotificationManager').info('notification', {
        appId: 'org.example.Chat',
        body: 'secret text',
        Title: 'Alice',
        sender: 'Alice',
        cmdline: '/usr/bin/app --token=abc',
        count: 3,
    });
    const {context} = records[0];
    assert.equal(context.body, REDACTED);
    assert.equal(context.Title, REDACTED);
    assert.equal(context.sender, REDACTED);
    assert.equal(context.cmdline, REDACTED);
    assert.equal(context.appId, 'org.example.Chat');
    assert.equal(context.count, 3);
    assert.doesNotMatch(formatRecord(records[0]), /secret|Alice|token/);
});

// --- errors (NFR-LOG-07) ------------------------------------------------------------

test('JS errors are described with name, message and stack', () => {
    const err = new TypeError('bad thing');
    createLogger('TrayManager').error('failed', {operation: 'add', error: err});
    const {error, context} = records[0];
    assert.equal(error.name, 'TypeError');
    assert.equal(error.message, 'bad thing');
    assert.match(error.stack, /logger\.test\.js/);
    assert.deepEqual(context, {operation: 'add'});

    const text = formatRecord(records[0]);
    assert.match(text, /\n {2}TypeError: bad thing/);
    assert.match(text, /\n {4}.*logger\.test\.js/);
});

test('GLib errors report type, domain and code', () => {
    // Shape of a GJS GLib.Error: no .name, constructor named Gio_IOErrorEnum,
    // numeric quark domain, numeric code.
    class Gio_IOErrorEnum { // eslint-disable-line camelcase
        constructor() {
            this.message = 'Error opening file: No such file or directory';
            this.domain = 120;
            this.code = 1;
            this.stack = '@file.js:3:47\n';
        }
    }
    configureLogging({resolveErrorDomain: q => (q === 120 ? 'g-io-error-quark' : null)});

    const described = describeError(new Gio_IOErrorEnum());
    assert.equal(described.name, 'Gio.IOErrorEnum');
    assert.equal(described.domain, 'g-io-error-quark');
    assert.equal(described.code, 1);
    assert.equal(described.stack, '@file.js:3:47');
});

test('GLib error domain stays numeric without a resolver or when it throws', () => {
    const err = {message: 'x', domain: 7, code: 2};
    assert.equal(describeError(err).domain, '7');
    configureLogging({resolveErrorDomain: () => {
        throw new Error('boom');
    }});
    assert.equal(describeError(err).domain, '7');
});

test('remote D-Bus error names are extracted', () => {
    const err = new Error('GDBus.Error:org.freedesktop.DBus.Error.UnknownMethod: No such method');
    const described = describeError(err);
    assert.equal(described.dbusError, 'org.freedesktop.DBus.Error.UnknownMethod');
    createLogger('SNIItem').warn('Activate() failed', {error: err});
    assert.match(formatRecord(records[0]), /dbusError=org\.freedesktop\.DBus\.Error\.UnknownMethod/);
});

test('error causes are included', () => {
    const err = new Error('outer', {cause: new RangeError('inner')});
    const described = describeError(err);
    assert.deepEqual(described.cause, {name: 'RangeError', message: 'inner'});
});

test('non-Error throws are described', () => {
    assert.deepEqual(describeError('oops'), {name: 'string', message: 'oops'});
    assert.deepEqual(describeError(undefined), {name: 'undefined', message: 'undefined'});
    assert.equal(describeError({}).name, 'Error');
});

// --- sink failures (NFR-LOG-09) ------------------------------------------------------

test('a failing sink does not throw and does not stop other sinks', () => {
    const consoleError = mock.method(console, 'error', () => {});
    const good = [];
    setSinks([
        () => {
            throw new Error('sink down');
        },
        r => good.push(r),
    ]);
    assert.doesNotThrow(() => createLogger('Extension').info('hello'));
    assert.equal(good.length, 1);
    assert.equal(consoleError.mock.callCount(), 1);
});

test('a throwing lazy message does not throw to the caller', () => {
    mock.method(console, 'error', () => {});
    const log = createLogger('Extension');
    assert.doesNotThrow(() => log.info(() => {
        throw new Error('bad formatter');
    }));
});

test('unserializable context values do not break formatting', () => {
    const cyclic = {};
    cyclic.self = cyclic;
    createLogger('Extension').info('x', {data: cyclic});
    assert.match(formatRecord(records[0]), /data=<unserializable>/);
});

test('setSinks validates its argument', () => {
    assert.throws(() => setSinks('nope'), TypeError);
    assert.throws(() => setSinks([42]), TypeError);
});

// --- console sink ------------------------------------------------------------

test('consoleSink maps levels to console methods', () => {
    const calls = {
        log: mock.method(console, 'log', () => {}),
        warn: mock.method(console, 'warn', () => {}),
        error: mock.method(console, 'error', () => {}),
    };
    setLevel(Level.DEBUG);
    setSinks([consoleSink]);
    const log = createLogger('Extension');
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    assert.equal(calls.log.mock.callCount(), 2);
    assert.equal(calls.warn.mock.callCount(), 1);
    assert.equal(calls.error.mock.callCount(), 1);
    assert.match(calls.error.mock.calls[0].arguments[0], /^\[minimal-system-tray\] \[Extension\] ERROR e$/);
});

test('resetLogging restores the console sink', () => {
    const consoleLog = mock.method(console, 'log', () => {});
    resetLogging();
    createLogger('Extension').info('back to console');
    assert.equal(consoleLog.mock.callCount(), 1);
});
