// SPDX-License-Identifier: GPL-3.0-or-later
//
// The focused application, as a canonical desktop ID (FR-NDOT-02,
// FR-NDOT-03), from Shell.WindowTracker `focus-app` (libshell API). Apps
// backed only by a window (no desktop file) count as no application.

import Shell from 'gi://Shell';

import {canonicalDesktopId} from '../core/applicationIdentity.js';

export class AppFocus {
    /**
     * @param {object} options options
     * @param {Function} options.onFocusChanged (desktopId|null)
     */
    constructor({onFocusChanged}) {
        this._tracker = Shell.WindowTracker.get_default();
        this._signalId = this._tracker.connect('notify::focus-app',
            () => onFocusChanged(this.focusedDesktopId()));
    }

    /** @returns {string|null} canonical desktop ID of the focused app */
    focusedDesktopId() {
        const app = this._tracker.focus_app;
        if (!app || app.is_window_backed())
            return null;
        return canonicalDesktopId(app.get_id());
    }

    destroy() {
        if (this._signalId) {
            this._tracker.disconnect(this._signalId);
            this._signalId = 0;
        }
    }
}
