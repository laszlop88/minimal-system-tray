// SPDX-License-Identifier: GPL-3.0-or-later
//
// Executes a click on a tray icon (FR-ACT-01…05, FR-ACT-07 hook, NFR-LOG-05).
// The decision and the raise / Activate / fallback sequence live in
// src/core/clickActivation.js; this module supplies the GNOME Shell side:
//
//   - the application: the running Shell.App whose desktop ID matches the
//     entry's canonical ID (an application that is not running has no
//     windows, so it gets Activate() anyway);
//   - focused: Shell.WindowTracker's focus_app is that application;
//   - raise: Shell.App.activate(), which activates the most recently used
//     window and switches to its workspace; the overview is left if shown;
//   - Activate(x, y): through the tray manager, at the icon's screen
//     position (horizontal centre, bottom edge).
//
// Before acting, an open panel menu (and with it the panel's grab) is closed,
// so the raised window can take keyboard focus (FR-ACT-05). The menu manager
// of the top panel (`Main.panel.menuManager`) is used only here; it is not a
// documented API but has been stable for many releases.
//
// Every click is logged at INFO with its outcome: raised, activated,
// fallback-raised or failed.

import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';

import {canonicalDesktopId} from '../core/applicationIdentity.js';
import {performClick} from '../core/clickActivation.js';

export class AppActivation {
    /**
     * @param {object} options options
     * @param {object} options.logger logger (category AppActivation)
     * @param {Function} options.entryFor (itemId) -> tray entry or null
     * @param {Function} options.activateItem async (itemId, x, y) -> result
     * @param {Function} [options.onClicked] ({itemId, desktopId}) after every
     *   click; the hook for clearing notification counts (FR-ACT-07, phase 4)
     */
    constructor({logger, entryFor, activateItem, onClicked}) {
        this._log = logger;
        this._entryFor = entryFor;
        this._activateItem = activateItem;
        this._onClicked = onClicked ?? (() => {});
        this._tracker = Shell.WindowTracker.get_default();
        this._appSystem = Shell.AppSystem.get_default();
        this._destroyed = false;
    }

    /**
     * Handle a primary click on an item's icon. Never throws or rejects.
     *
     * @param {string} itemId item ID
     * @param {Clutter.Actor} actor the clicked icon, for the screen position
     * @returns {Promise<string|null>} the outcome, or null if ignored
     */
    async click(itemId, actor) {
        try {
            return await this._click(itemId, actor);
        } catch (error) {
            this._log.error('click handling failed', {operation: 'click', itemId, error});
            return null;
        }
    }

    destroy() {
        this._destroyed = true;
    }

    // --- internals -------------------------------------------------------------------

    async _click(itemId, actor) {
        const entry = this._destroyed ? null : this._entryFor(itemId);
        if (!entry) {
            this._log.debug(() => `click on unknown or removed item ${itemId}`);
            return null;
        }
        const desktopId = entry.desktopId ?? null;
        this._releasePanelGrab();

        const app = desktopId ? this._runningApp(desktopId) : null;
        const appInfo = app ? {
            hasWindows: app.get_windows().length > 0,
            focused: this._tracker.focus_app === app,
        } : null;
        const [x, y] = this._screenPosition(actor);
        const context = {itemId, appId: desktopId ?? undefined, busName: entry.busName};

        const outcome = await performClick({
            app: appInfo,
            raise: () => this._raise(app),
            activate: () => this._activateItem(itemId, x, y),
            logger: this._log,
            context,
        });
        this._log.info('tray icon clicked', {
            ...context,
            outcome,
            hasWindows: appInfo?.hasWindows ?? false,
            focused: appInfo?.focused ?? false,
        });

        try {
            this._onClicked({itemId, desktopId});
        } catch (error) {
            this._log.error('click hook failed', {operation: 'onClicked', itemId, error});
        }
        return outcome;
    }

    /** The running app with this canonical desktop ID (case-insensitive). */
    _runningApp(desktopId) {
        return this._appSystem.get_running().find(app =>
            !app.is_window_backed() && canonicalDesktopId(app.get_id()) === desktopId) ?? null;
    }

    _raise(app) {
        app.activate();
        if (Main.overview.visible)
            Main.overview.hide();
    }

    _releasePanelGrab() {
        const menu = Main.panel.menuManager?.activeMenu;
        if (menu) {
            menu.close(PopupAnimation.NONE);
            this._log.debug(() => 'closed the open panel menu before activating');
        }
    }

    /** Icon's horizontal centre and bottom edge, in stage coordinates. */
    _screenPosition(actor) {
        if (!actor?.get_stage())
            return [0, 0];
        const [x, y] = actor.get_transformed_position();
        const [width, height] = actor.get_transformed_size();
        return [Math.round(x + width / 2), Math.round(y + height)];
    }
}
