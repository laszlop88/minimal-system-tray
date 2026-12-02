// SPDX-License-Identifier: GPL-3.0-or-later
//
// Fake logger for unit tests: records {level, message, context}; lazy
// (function) messages are resolved when recorded.

/** @returns {object} logger with a `records` array and one method per level */
export function fakeLogger() {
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
