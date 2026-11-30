// SPDX-License-Identifier: GPL-3.0-or-later
//
// Centralized logger: STUB.
//
// This is a placeholder so that the extension skeleton has a single logging
// entry point from day one. The real implementation (levels, categories,
// structured error reporting, privacy rules, pluggable sinks) is ticket T-002.
//
// This module must stay free of `gi://` and Shell imports so that it can be
// unit tested under Node (see ADR 0006).

export const PREFIX = '[minimal-system-tray]';

/**
 * Create a logger for one category (e.g. 'Extension', 'SNIWatcher').
 *
 * @param {string} category logging category, see docs/requirements/non-functional.md
 * @returns {{debug: Function, info: Function, warn: Function, error: Function}}
 */
export function createLogger(category) {
    const tag = `${PREFIX} [${category}]`;
    return {
        debug: () => {},
        info: message => console.log(`${tag} INFO ${message}`),
        warn: message => console.warn(`${tag} WARN ${message}`),
        error: (message, err) =>
            console.error(`${tag} ERROR ${message}${err ? `: ${err}` : ''}`),
    };
}
