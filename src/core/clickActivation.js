// SPDX-License-Identifier: GPL-3.0-or-later
//
// What a primary click on a tray icon does (FR-ACT-01…04, FR-ACT-06). Pure
// JavaScript (ADR 0006): the decision for every FR-ACT case and the sequence
// raise / Activate / fallback, with the Shell and D-Bus sides injected.
//
//   identified, has windows, not focused  -> raise         (FR-ACT-01)
//   identified, focused                   -> Activate(x,y) (FR-ACT-02)
//   no windows, or not identified         -> Activate(x,y) (FR-ACT-03)
//   Activate failed, has windows          -> raise, WARN   (FR-ACT-04)
//   Activate failed, no windows           -> failed, WARN
//
// Nothing here knows an application by name or launch command (FR-ACT-06).

export const Action = Object.freeze({
    RAISE: 'raise',
    ACTIVATE: 'activate',
});

export const Outcome = Object.freeze({
    RAISED: 'raised',
    ACTIVATED: 'activated',
    FALLBACK_RAISED: 'fallback-raised',
    FAILED: 'failed',
});

/**
 * @param {object} app what the Shell knows about the clicked item's
 *   application; null or undefined when it could not be identified
 * @param {boolean} app.hasWindows it has at least one window
 * @param {boolean} app.focused one of its windows has focus
 * @returns {string} Action.RAISE or Action.ACTIVATE
 */
export function decideClick(app) {
    if (app && app.hasWindows && !app.focused)
        return Action.RAISE;
    return Action.ACTIVATE;
}

/**
 * @param {object|null} app as for decideClick
 * @returns {string|null} Action.RAISE when raising can replace a failed
 *   Activate(), otherwise null
 */
export function decideAfterActivateFailure(app) {
    return app?.hasWindows ? Action.RAISE : null;
}

/**
 * Run one click.
 *
 * @param {object} options options
 * @param {object|null} options.app {hasWindows, focused} or null (unidentified)
 * @param {Function} options.raise () -> void; raises and focuses the app's
 *   most recent window (may throw)
 * @param {Function} options.activate async () -> {ok: true} |
 *   {ok: false, error, dbusError?}; calls SNI Activate(x, y)
 * @param {object} options.logger logger (category AppActivation)
 * @param {object} [options.context] log context (itemId, appId, busName, …)
 * @returns {Promise<string>} one of Outcome
 */
export async function performClick({app, raise, activate, logger, context = {}}) {
    if (decideClick(app) === Action.RAISE)
        return tryRaise(raise, logger, context, Outcome.RAISED);

    let result;
    try {
        result = await activate();
    } catch (error) {
        result = {ok: false, error};
    }
    if (result?.ok)
        return Outcome.ACTIVATED;

    const fallback = decideAfterActivateFailure(app);
    logger.warn('Activate() failed', {
        operation: 'activate', ...context, dbusError: result?.dbusError,
        fallback: fallback ?? 'none', error: result?.error,
    });
    if (fallback === Action.RAISE)
        return tryRaise(raise, logger, context, Outcome.FALLBACK_RAISED);
    return Outcome.FAILED;
}

function tryRaise(raise, logger, context, outcome) {
    try {
        raise();
        return outcome;
    } catch (error) {
        logger.error('raising the application failed', {operation: 'raise', ...context, error});
        return Outcome.FAILED;
    }
}
