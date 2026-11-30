// SPDX-License-Identifier: GPL-3.0-or-later
//
// Centralized logger (NFR-LOG-*).
//
// Every module logs through createLogger(category). Records are filtered by
// level before any formatting happens, then handed to one or more sinks. The
// default sink writes single entries to the GNOME Shell journal via console.
//
// This module must stay free of `gi://` and Shell imports so that it can be
// unit tested under Node (ADR 0006). GLib-specific helpers (quark lookup) are
// injected with configureLogging().

export const PREFIX = '[minimal-system-tray]';

export const Level = Object.freeze({
    DEBUG: 10,
    INFO: 20,
    WARN: 30,
    ERROR: 40,
});

const LEVEL_NAMES = Object.freeze({
    [Level.DEBUG]: 'DEBUG',
    [Level.INFO]: 'INFO',
    [Level.WARN]: 'WARN',
    [Level.ERROR]: 'ERROR',
});

export const CATEGORIES = Object.freeze([
    'Extension',
    'TrayManager',
    'PanelPlacement',
    'AppActivation',
    'AppIdentity',
    'SNIWatcher',
    'SNIItem',
    'LauncherEntry',
    'NotificationManager',
    'NotificationCounter',
    'TrayIcon',
]);

// Context keys whose values may carry notification content or process command
// lines. Their values are never written to a sink (NFR-PRIV-04).
const REDACTED_KEYS = new Set([
    'body',
    'summary',
    'title',
    'sender',
    'sendername',
    'preview',
    'message',
    'text',
    'cmdline',
    'commandline',
    'argv',
]);

export const REDACTED = '[redacted]';

const DEFAULT_LEVEL = Level.INFO;

const config = {
    level: DEFAULT_LEVEL,
    sinks: null, // null = [consoleSink], resolved lazily
    resolveErrorDomain: null,
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * @param {number} level one of Level.*
 */
export function setLevel(level) {
    if (!(level in LEVEL_NAMES))
        throw new TypeError(`invalid log level: ${level}`);
    config.level = level;
}

/** @returns {number} the current minimum level */
export function getLevel() {
    return config.level;
}

/**
 * Replace the output sinks. A sink is a function receiving a record:
 * {level, levelName, category, message, context, error}.
 *
 * @param {Function[]} sinks sinks to write to
 */
export function setSinks(sinks) {
    if (!Array.isArray(sinks) || sinks.some(s => typeof s !== 'function'))
        throw new TypeError('sinks must be an array of functions');
    config.sinks = [...sinks];
}

/**
 * Inject runtime helpers that the logger cannot import itself.
 *
 * @param {object} options options
 * @param {Function} [options.resolveErrorDomain] numeric GLib quark -> string
 *   (e.g. `GLib.quark_to_string`)
 */
export function configureLogging({resolveErrorDomain} = {}) {
    if (resolveErrorDomain !== undefined)
        config.resolveErrorDomain = resolveErrorDomain;
}

/** Restore defaults: INFO level, console sink, no injected helpers. */
export function resetLogging() {
    config.level = DEFAULT_LEVEL;
    config.sinks = null;
    config.resolveErrorDomain = null;
}

// ---------------------------------------------------------------------------
// Error description
// ---------------------------------------------------------------------------

function errorTypeName(err) {
    if (typeof err.name === 'string' && err.name !== '')
        return err.name;
    // GJS GLib.Error has no .name; its constructor is e.g. Gio_IOErrorEnum.
    const ctor = err.constructor?.name;
    if (ctor && ctor !== 'Object')
        return ctor.replace(/_/g, '.');
    return 'Error';
}

/**
 * Turn any thrown value into plain diagnostic data (NFR-LOG-07). Handles JS
 * exceptions, GLib/Gio errors (domain + code), D-Bus remote errors and
 * non-Error throws. Never throws.
 *
 * @param {*} err thrown value
 * @returns {{name: string, message: string, stack?: string, domain?: string,
 *   code?: number, dbusError?: string, cause?: object}}
 */
export function describeError(err) {
    try {
        if (err === null || typeof err !== 'object') {
            return {name: typeof err, message: String(err)};
        }

        const out = {
            name: errorTypeName(err),
            message: typeof err.message === 'string' ? err.message : String(err),
        };

        if (typeof err.stack === 'string' && err.stack.trim() !== '')
            out.stack = err.stack.trimEnd();

        // GLib.Error: numeric quark domain + numeric code.
        if (typeof err.code === 'number' && err.domain !== undefined) {
            out.code = err.code;
            out.domain = String(err.domain);
            if (typeof err.domain === 'number' && config.resolveErrorDomain) {
                try {
                    out.domain = config.resolveErrorDomain(err.domain) ?? out.domain;
                } catch {
                    // keep the numeric domain
                }
            }
        }

        // Remote D-Bus errors are encoded in the message by GDBus.
        const remote = /GDBus\.Error:([\w.-]+)/.exec(out.message);
        if (remote)
            out.dbusError = remote[1];

        if (err.cause !== undefined && err.cause !== err) {
            const cause = describeError(err.cause);
            delete cause.stack;
            delete cause.cause;
            out.cause = cause;
        }

        return out;
    } catch {
        return {name: 'Error', message: '<unable to describe error>'};
    }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function formatValue(value) {
    if (typeof value === 'number' || typeof value === 'boolean' || value === null)
        return String(value);
    if (typeof value === 'string')
        return /^[\w.:/@+-]+$/.test(value) ? value : JSON.stringify(value);
    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return '<unserializable>';
    }
}

/**
 * Remove sensitive values and split off the error.
 *
 * @param {object} context raw context
 * @returns {{context: object, error: *}} sanitized context and error
 */
function sanitizeContext(context) {
    if (context === undefined || context === null)
        return {context: {}, error: undefined};
    if (typeof context !== 'object')
        return {context: {detail: context}, error: undefined};

    const {error, ...rest} = context;
    const clean = {};
    for (const [key, value] of Object.entries(rest)) {
        if (value === undefined)
            continue;
        clean[key] = REDACTED_KEYS.has(key.toLowerCase()) ? REDACTED : value;
    }
    return {context: clean, error};
}

/**
 * Format a record as journal text. Pure; used by the console sink.
 *
 * @param {object} record log record
 * @returns {string} formatted text
 */
export function formatRecord(record) {
    let line = `${PREFIX} [${record.category}] ${record.levelName} ${record.message}`;

    const pairs = Object.entries(record.context ?? {})
        .map(([k, v]) => `${k}=${formatValue(v)}`);
    if (pairs.length > 0)
        line += ` (${pairs.join(' ')})`;

    const err = record.error;
    if (err) {
        const details = [];
        if (err.domain !== undefined)
            details.push(`domain=${err.domain}`);
        if (err.code !== undefined)
            details.push(`code=${err.code}`);
        if (err.dbusError)
            details.push(`dbusError=${err.dbusError}`);
        line += `\n  ${err.name}: ${err.message}`;
        if (details.length > 0)
            line += ` (${details.join(' ')})`;
        if (err.cause)
            line += `\n  caused by ${err.cause.name}: ${err.cause.message}`;
        if (err.stack)
            line += `\n${err.stack.replace(/^/gm, '    ')}`;
    }
    return line;
}

// ---------------------------------------------------------------------------
// Sinks
// ---------------------------------------------------------------------------

/**
 * Default sink: GJS routes console output to the GNOME Shell journal.
 *
 * @param {object} record log record
 */
export function consoleSink(record) {
    const text = formatRecord(record);
    if (record.level >= Level.ERROR)
        console.error(text);
    else if (record.level >= Level.WARN)
        console.warn(text);
    else
        console.log(text);
}

function emit(record) {
    for (const sink of config.sinks ?? [consoleSink]) {
        try {
            sink(record);
        } catch (sinkError) {
            // NFR-LOG-09: a failing sink must never affect the caller.
            try {
                console.error(`${PREFIX} logging sink failed: ${sinkError}`);
            } catch {
                // nothing left to report to
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Logger
// ---------------------------------------------------------------------------

const warnedCategories = new Set();

function write(category, level, message, context) {
    if (level < config.level)
        return; // NFR-LOG-09: nothing is evaluated or formatted below the level

    try {
        const text = typeof message === 'function' ? message() : message;
        const rawContext = typeof context === 'function' ? context() : context;
        const {context: clean, error} = sanitizeContext(rawContext);
        emit({
            level,
            levelName: LEVEL_NAMES[level],
            category,
            message: String(text),
            context: clean,
            error: error === undefined ? undefined : describeError(error),
        });
    } catch (e) {
        try {
            console.error(`${PREFIX} [${category}] failed to build log record: ${e}`);
        } catch {
            // ignore
        }
    }
}

/**
 * Create a logger for one category.
 *
 * Messages and contexts may be functions; they are only evaluated when the
 * level is enabled. Context is a flat object of diagnostic fields
 * (operation, appId, busName, objectPath, pid, …) and may carry `error`.
 *
 *     const log = createLogger('SNIItem');
 *     log.debug(() => `properties ${JSON.stringify(props)}`);
 *     log.warn('Activate() failed', {operation: 'activate', busName, error: e});
 *
 * @param {string} category one of CATEGORIES
 * @returns {{debug: Function, info: Function, warn: Function, error: Function,
 *   isDebugEnabled: Function, category: string}} logger
 */
export function createLogger(category) {
    if (!CATEGORIES.includes(category) && !warnedCategories.has(category)) {
        warnedCategories.add(category);
        write('Extension', Level.WARN, 'unknown logging category', {category});
    }

    return Object.freeze({
        category,
        debug: (message, context) => write(category, Level.DEBUG, message, context),
        info: (message, context) => write(category, Level.INFO, message, context),
        warn: (message, context) => write(category, Level.WARN, message, context),
        error: (message, context) => write(category, Level.ERROR, message, context),
        isDebugEnabled: () => config.level <= Level.DEBUG,
    });
}
