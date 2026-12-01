// SPDX-License-Identifier: GPL-3.0-or-later
//
// Observes desktop notification arrivals through GNOME Shell's message tray
// (FR-NOTIF-01…04, ADR 0013). The only module touching Shell notification
// internals (FR-NOTIF-03); none of them is a documented API:
//
//   - Main.messageTray signals `source-added` / `source-removed` and
//     getSources();
//   - the source classes FdoNotificationDaemonSource and
//     GtkNotificationDaemonAppSource exported by notificationDaemon.js: only
//     their notifications were sent by applications. The Shell's own sources
//     (for example WindowAttentionSource, "<app> is ready" after a window was
//     presented without an activation token, which a tray Activate() often
//     causes) are ignored;
//   - MessageTray.Source signal `notification-added(notification)`;
//   - source.policy, a MessageTray.NotificationApplicationPolicy whose `id` is
//     the desktop ID the Shell matched for every route (fdo: sender PID,
//     `desktop-entry` hint or app name; GTK and portal: application ID);
//   - notification.acknowledged.
//
// Nothing else is read from a notification or a source: no title, body,
// sender or icon (NFR-PRIV-04). Notifications present before start() are not
// reported; neither are restored (acknowledged) ones nor those without an
// application.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as NotificationDaemon from 'resource:///org/gnome/shell/ui/notificationDaemon.js';

import {canonicalDesktopId} from '../core/applicationIdentity.js';
import {classifyArrival} from '../core/notificationDots.js';

export class NotificationObserver {
    /**
     * @param {object} options options
     * @param {object} options.logger logger (category NotificationManager)
     * @param {Function} options.onArrival (desktopId) -> outcome string, for
     *   the log line
     */
    constructor({logger, onArrival}) {
        this._log = logger;
        this._onArrival = onArrival;
        this._sources = new Map(); // source -> signal id
        this._trayIds = [];
    }

    start() {
        const tray = Main.messageTray;
        this._trayIds = [
            tray.connect('source-added', (_tray, source) => this._watch(source)),
            tray.connect('source-removed', (_tray, source) => this._unwatch(source)),
        ];
        const existing = tray.getSources();
        for (const source of existing)
            this._watch(source);
        this._log.info('notification observer started', {sources: existing.length});
    }

    destroy() {
        for (const id of this._trayIds)
            Main.messageTray.disconnect(id);
        this._trayIds = [];
        for (const source of [...this._sources.keys()])
            this._unwatch(source);
        this._log.info('notification observer stopped');
    }

    // --- internals -------------------------------------------------------------------

    _watch(source) {
        if (this._sources.has(source))
            return;
        const id = source.connect('notification-added', (_source, notification) => {
            try {
                this._onAdded(source, notification);
            } catch (error) {
                this._log.error('failed to handle a notification', {operation: 'notification-added', error});
            }
        });
        this._sources.set(source, id);
    }

    _unwatch(source) {
        const id = this._sources.get(source);
        if (id === undefined)
            return;
        this._sources.delete(source);
        try {
            source.disconnect(id);
        } catch (error) {
            this._log.debug(() => `source already gone: ${error.message}`);
        }
    }

    _onAdded(source, notification) {
        const policy = source.policy;
        const {appId, skip} = classifyArrival({
            fromApp: source instanceof NotificationDaemon.FdoNotificationDaemonSource ||
                source instanceof NotificationDaemon.GtkNotificationDaemonAppSource,
            acknowledged: notification.acknowledged === true,
            policyId: policy instanceof MessageTray.NotificationApplicationPolicy ? policy.id : null,
            canonicalize: canonicalDesktopId,
        });
        const route = source.constructor.name;
        if (skip) {
            this._log.debug(() => `notification skipped (${skip}) from ${route}`);
            return;
        }
        const outcome = this._onArrival(appId);
        this._log.info('notification arrived', {appId, route, dot: outcome});
    }
}
