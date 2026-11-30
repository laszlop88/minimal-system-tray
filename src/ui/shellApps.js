// SPDX-License-Identifier: GPL-3.0-or-later
//
// GNOME Shell application lookups for identity resolution (FR-ID-01,
// FR-ID-03): implements the `shellApps` interface of
// src/core/applicationIdentity.js on top of Shell.WindowTracker and
// Shell.AppSystem (libshell API, GNOME Shell 51).

import Shell from 'gi://Shell';

/**
 * A ShellApp counts only if it is backed by a desktop file. Window-backed
 * apps have synthetic IDs such as `window:123` and identify nothing.
 */
function desktopIdOf(app) {
    if (!app || app.is_window_backed())
        return null;
    return app.get_id() ?? null;
}

/**
 * @returns {{appIdForPid: Function, lookupDesktopId: Function}} lookups
 */
export function createShellApps() {
    const tracker = Shell.WindowTracker.get_default();
    const appSystem = Shell.AppSystem.get_default();

    return {
        /**
         * Application of a process that has windows (FR-ID-01 step 2).
         *
         * @param {number} pid process ID
         * @returns {string|null} desktop ID, e.g. `org.gnome.Nautilus.desktop`
         */
        appIdForPid(pid) {
            return desktopIdOf(tracker.get_app_from_pid(pid));
        },

        /**
         * Find an installed application by a name candidate (FR-ID-03).
         *
         * @param {string} candidate desktop ID, basename or WM class
         * @returns {string|null} desktop ID
         */
        lookupDesktopId(candidate) {
            const file = candidate.endsWith('.desktop') ? candidate : `${candidate}.desktop`;
            return desktopIdOf(appSystem.lookup_app(file)) ??
                desktopIdOf(appSystem.lookup_heuristic_basename(file)) ??
                desktopIdOf(appSystem.lookup_startup_wmclass(candidate)) ??
                desktopIdOf(appSystem.lookup_desktop_wmclass(candidate));
        },
    };
}
