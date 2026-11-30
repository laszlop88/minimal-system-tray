// SPDX-License-Identifier: GPL-3.0-or-later
//
// Tray container placement in the top panel (FR-PANEL-01…03, ADR 0011).
//
// The only module that touches GNOME Shell panel internals. Normal case:
// insert the container directly before the Quick Settings actor using public
// Clutter calls. Fallback (Quick Settings missing): append to the private
// Main.panel._rightBox and warn.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const PlacementMode = Object.freeze({
    BEFORE_QUICK_SETTINGS: 'before-quick-settings',
    FALLBACK_RIGHT_BOX: 'fallback-right-box',
});

export class PanelPlacement {
    /**
     * @param {object} options options
     * @param {object} options.logger logger (category PanelPlacement)
     */
    constructor({logger}) {
        this._log = logger;
        this._container = null;
        this._mode = null;
    }

    /** @returns {St.BoxLayout|null} the tray container while inserted */
    get container() {
        return this._container;
    }

    /** @returns {string|null} one of PlacementMode while inserted */
    get mode() {
        return this._mode;
    }

    /**
     * Create the container and insert it into the panel.
     *
     * @returns {St.BoxLayout} the container
     */
    insert() {
        if (this._container)
            return this._container;

        this._container = new St.BoxLayout({
            name: 'minimal-system-tray',
            style_class: 'minimal-system-tray',
            y_align: Clutter.ActorAlign.FILL,
        });

        const anchor = Main.panel.statusArea?.quickSettings?.container ?? null;
        const parent = anchor?.get_parent() ?? null;
        if (parent) {
            parent.insert_child_below(this._container, anchor);
            this._mode = PlacementMode.BEFORE_QUICK_SETTINGS;
        } else {
            Main.panel._rightBox.add_child(this._container);
            this._mode = PlacementMode.FALLBACK_RIGHT_BOX;
            this._log.warn('Quick Settings not found; tray appended to the right panel box',
                {operation: 'insert'});
        }

        this._log.info('tray container placed', {mode: this._mode, ...this.describe()});
        return this._container;
    }

    /**
     * Where the container currently is, for logs and tests.
     *
     * @returns {{index: number, quickSettingsIndex: number, siblings: number}}
     *   positions in the parent box (-1 when absent)
     */
    describe() {
        const parent = this._container?.get_parent();
        if (!parent)
            return {index: -1, quickSettingsIndex: -1, siblings: 0};
        const children = parent.get_children();
        const anchor = Main.panel.statusArea?.quickSettings?.container;
        return {
            index: children.indexOf(this._container),
            quickSettingsIndex: anchor ? children.indexOf(anchor) : -1,
            siblings: children.length,
        };
    }

    /** Remove and destroy the container, leaving the panel as before. */
    remove() {
        if (!this._container)
            return;
        this._container.get_parent()?.remove_child(this._container);
        this._container.destroy();
        this._container = null;
        this._mode = null;
        this._log.info('tray container removed');
    }
}
