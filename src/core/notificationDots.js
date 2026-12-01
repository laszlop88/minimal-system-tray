// SPDX-License-Identifier: GPL-3.0-or-later
//
// Notification dot state (FR-NDOT-01…04, NFR-PRIV-01). Pure JavaScript
// (ADR 0006).
//
// One flag per canonical desktop ID, in memory only:
//   - set when a notification arrives for an application that has a tray
//     item and is not focused (FR-NDOT-01, FR-NDOT-02);
//   - cleared when the application gets focus (FR-NDOT-03);
//   - forgotten when its last tray item goes (FR-NDOT-04).
// Notifications for applications without a tray item are ignored. Nothing
// about the notification itself is kept.
//
// Changes are reported through onChange(desktopId, hasDot), so the tray can
// update only the affected icons.

/**
 * Which application a newly added notification belongs to, from the few
 * facts the observer reads (ADR 0013). No notification content is involved.
 *
 * @param {object} facts facts
 * @param {boolean} facts.fromApp the source belongs to one of the
 *   notification daemons, i.e. an application sent it; the Shell's own
 *   sources (window attention "is ready", mounts, …) do not count
 * @param {boolean} facts.acknowledged already acknowledged when added
 *   (restored from a previous session)
 * @param {string|null} facts.policyId the source's application policy ID, or
 *   null for a source without an application (generic policy)
 * @param {Function} facts.canonicalize (id) -> canonical desktop ID or null
 * @returns {{appId: string|null, skip: string|null}} the application, or why
 *   the notification is skipped (`shell-source`, `acknowledged`,
 *   `unattributed`)
 */
export function classifyArrival({fromApp, acknowledged, policyId, canonicalize}) {
    if (!fromApp)
        return {appId: null, skip: 'shell-source'};
    if (acknowledged)
        return {appId: null, skip: 'acknowledged'};
    const appId = typeof policyId === 'string' ? canonicalize(policyId) : null;
    if (!appId)
        return {appId: null, skip: 'unattributed'};
    return {appId, skip: null};
}

export class NotificationDots {
    /**
     * @param {object} options options
     * @param {Function} options.isFocused (desktopId) -> boolean
     * @param {Function} options.onChange (desktopId, hasDot)
     * @param {object} options.logger logger (category NotificationManager)
     */
    constructor({isFocused, onChange, logger}) {
        this._isFocused = isFocused;
        this._onChange = onChange;
        this._log = logger;
        this._trayItems = new Map(); // desktopId -> number of tray items
        this._dots = new Set(); // desktopIds with a dot
    }

    /** @param {string} desktopId canonical desktop ID */
    has(desktopId) {
        return this._dots.has(desktopId);
    }

    /**
     * A tray item of this application appeared. An existing dot is reported
     * again so the new item shows it too.
     *
     * @param {string|null} desktopId canonical desktop ID
     */
    trayItemAdded(desktopId) {
        if (!desktopId)
            return;
        this._trayItems.set(desktopId, (this._trayItems.get(desktopId) ?? 0) + 1);
        if (this._dots.has(desktopId))
            this._emit(desktopId, true);
    }

    /** @param {string|null} desktopId canonical desktop ID */
    trayItemRemoved(desktopId) {
        const count = this._trayItems.get(desktopId);
        if (!count)
            return;
        if (count > 1) {
            this._trayItems.set(desktopId, count - 1);
            return;
        }
        this._trayItems.delete(desktopId);
        if (this._dots.delete(desktopId))
            this._log.info('notification dot forgotten', {appId: desktopId, reason: 'no tray item'});
    }

    /**
     * A notification arrived.
     *
     * @param {string|null} desktopId canonical desktop ID of its application
     * @returns {string} what happened: `set`, `already-set`, `focused`,
     *   `no-tray-item` or `unidentified`
     */
    notificationArrived(desktopId) {
        if (!desktopId)
            return 'unidentified';
        if (!this._trayItems.has(desktopId))
            return 'no-tray-item';
        if (this._isFocused(desktopId))
            return 'focused';
        if (this._dots.has(desktopId))
            return 'already-set';
        this._dots.add(desktopId);
        this._log.info('notification dot set', {appId: desktopId});
        this._emit(desktopId, true);
        return 'set';
    }

    /**
     * The focused application changed (FR-NDOT-03).
     *
     * @param {string|null} desktopId canonical desktop ID now focused, or null
     */
    focusChanged(desktopId) {
        if (!desktopId || !this._dots.delete(desktopId))
            return;
        this._log.info('notification dot cleared', {appId: desktopId, reason: 'focused'});
        this._emit(desktopId, false);
    }

    /** Forget everything without reporting changes. */
    clear() {
        this._dots.clear();
        this._trayItems.clear();
    }

    _emit(desktopId, hasDot) {
        try {
            this._onChange(desktopId, hasDot);
        } catch (error) {
            this._log.error('notification dot listener failed', {appId: desktopId, error});
        }
    }
}
