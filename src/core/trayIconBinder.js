// SPDX-License-Identifier: GPL-3.0-or-later
//
// Keeps exactly one panel icon per tray entry (FR-ICON-01, FR-ICON-06,
// FR-DISC-06, FR-LIFE-02, FR-LIFE-03). Pure JavaScript (ADR 0006).
//
// Consumes the TrayManager listener callbacks. Every entry is shown, Passive
// ones included. Icons are kept in registration order (as given by
// `getOrder`), even when entries are published out of order because identity
// resolution finished at different times. Changes reach the view only when an
// icon-related key changed (NFR-PERF-02).
//
// Injected view factory:
//   createIcon({itemId, index}) -> {setIcons(input), destroy()}
// with `input` from iconInput().
// where `index` is the position among the icons shown at that moment.

/** Changed keys that affect what an icon draws (status: FR-ATT-04; notificationDot: FR-NDOT). */
export const ICON_KEYS = Object.freeze(['icon', 'attentionIcon', 'overlayIcon', 'iconThemePath', 'status', 'notificationDot']);

/**
 * @param {object} entry tray entry
 * @returns {object} input for the view's setIcons()
 */
export function iconInput(entry) {
    const state = entry.state;
    return {
        icon: state.icon,
        attentionIcon: state.attentionIcon,
        overlayIcon: state.overlayIcon,
        iconThemePath: state.iconThemePath,
        status: state.status,
        notificationDot: entry.notificationDot === true,
    };
}

export class TrayIconBinder {
    /**
     * @param {object} options options
     * @param {Function} options.createIcon view factory, see above
     * @param {Function} options.getOrder () -> itemIds in registration order
     * @param {object} options.logger logger (category TrayIcon)
     */
    constructor({createIcon, getOrder, logger}) {
        this._createIcon = createIcon;
        this._getOrder = getOrder;
        this._log = logger;
        this._icons = new Map(); // itemId -> view
        this._destroyed = false;
    }

    /** @returns {number} icons currently shown */
    get size() {
        return this._icons.size;
    }

    /** @param {object} entry tray entry */
    entryAdded(entry) {
        if (this._destroyed || this._icons.has(entry.itemId))
            return;
        const index = this._indexFor(entry.itemId);
        let view;
        try {
            view = this._createIcon({itemId: entry.itemId, index});
            this._icons.set(entry.itemId, view);
            view.setIcons(iconInput(entry));
        } catch (error) {
            this._log.error('failed to show tray icon', {operation: 'entryAdded', itemId: entry.itemId, error});
            if (view)
                this._release(entry.itemId);
            return;
        }
        this._log.info('tray icon shown', {itemId: entry.itemId, index, icons: this._icons.size});
    }

    /**
     * @param {object} entry tray entry
     * @param {string[]} keys changed state keys
     */
    entryChanged(entry, keys) {
        const view = this._icons.get(entry.itemId);
        if (!view || !keys.some(k => ICON_KEYS.includes(k)))
            return;
        try {
            view.setIcons(iconInput(entry));
        } catch (error) {
            this._log.error('failed to update tray icon', {operation: 'entryChanged', itemId: entry.itemId, error});
        }
    }

    /** @param {object} entry tray entry */
    entryRemoved(entry) {
        if (!this._icons.has(entry.itemId))
            return;
        this._release(entry.itemId);
        this._log.info('tray icon removed', {itemId: entry.itemId, icons: this._icons.size});
    }

    /** Destroy every icon; later callbacks are ignored. */
    destroy() {
        this._destroyed = true;
        const count = this._icons.size;
        for (const itemId of [...this._icons.keys()])
            this._release(itemId);
        this._log.info('tray icons destroyed', {count});
    }

    // --- internals -------------------------------------------------------------------

    _indexFor(itemId) {
        const order = this._getOrder();
        const position = order.indexOf(itemId);
        if (position < 0)
            return this._icons.size; // unknown: append
        return order.slice(0, position).filter(id => this._icons.has(id)).length;
    }

    _release(itemId) {
        const view = this._icons.get(itemId);
        this._icons.delete(itemId);
        try {
            view.destroy();
        } catch (error) {
            this._log.error('failed to destroy tray icon', {operation: 'destroy', itemId, error});
        }
    }
}
