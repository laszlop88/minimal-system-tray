// SPDX-License-Identifier: GPL-3.0-or-later
//
// Tracks every resource acquired while the extension (or a component) is
// active and releases them all, in reverse order, on disable (FR-LIFE-02/03).
//
// Pure JavaScript (ADR 0006): disposers are plain functions, so D-Bus
// subscriptions, bus-name watches, signal handlers, actors and timers are all
// tracked the same way by the module that created them.

/**
 * A LIFO stack of disposers.
 *
 *     const tracker = new CleanupTracker({logger});
 *     const id = bus.signal_subscribe(...);
 *     tracker.add('LauncherEntry signal', () => bus.signal_unsubscribe(id));
 *     ...
 *     tracker.disposeAll(); // on disable
 */
export class CleanupTracker {
    /**
     * @param {object} options options
     * @param {object} options.logger logger from createLogger()
     */
    constructor({logger}) {
        if (!logger)
            throw new TypeError('CleanupTracker requires a logger');
        this._logger = logger;
        this._entries = [];
        this._disposing = false;
    }

    /** @returns {number} number of resources not yet released */
    get size() {
        return this._entries.length;
    }

    /**
     * Register a disposer.
     *
     * @param {string} label short, non-sensitive description used in logs
     * @param {Function} dispose releases the resource; may throw
     * @returns {Function} releases this resource early (idempotent); the
     *   entry is removed from the tracker
     */
    add(label, dispose) {
        if (typeof label !== 'string' || label === '')
            throw new TypeError('label must be a non-empty string');
        if (typeof dispose !== 'function')
            throw new TypeError('dispose must be a function');

        const entry = {label, dispose};

        if (this._disposing) {
            // A disposer registered a new resource while we are tearing down:
            // release it immediately instead of leaking it.
            this._run(entry);
            return () => {};
        }

        this._entries.push(entry);
        return () => this._release(entry);
    }

    /**
     * Release every tracked resource in reverse registration order. A failing
     * disposer is logged and does not stop the others. Safe to call again;
     * the tracker can be reused afterwards.
     *
     * @returns {number} number of disposers that failed
     */
    disposeAll() {
        if (this._disposing)
            return 0;

        this._disposing = true;
        let failures = 0;
        try {
            while (this._entries.length > 0) {
                const entry = this._entries.pop();
                if (!this._run(entry))
                    failures++;
            }
        } finally {
            this._disposing = false;
        }

        if (failures > 0)
            this._logger.warn('cleanup finished with failures', {failures});
        return failures;
    }

    _release(entry) {
        const index = this._entries.indexOf(entry);
        if (index === -1)
            return; // already released or disposed
        this._entries.splice(index, 1);
        this._run(entry);
    }

    _run(entry) {
        try {
            entry.dispose();
            this._logger.debug(() => `released ${entry.label}`);
            return true;
        } catch (error) {
            this._logger.error('failed to release resource', {
                operation: 'dispose',
                resource: entry.label,
                error,
            });
            return false;
        }
    }
}
