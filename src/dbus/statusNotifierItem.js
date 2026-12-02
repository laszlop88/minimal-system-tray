// SPDX-License-Identifier: GPL-3.0-or-later
//
// Client side of one org.kde.StatusNotifierItem (FR-ICON-02…06, FR-ATT-01,
// FR-ACT-02…04).
//
// Reads all properties once, then follows the New* signals. Signals that
// arrive together are coalesced into a single refresh on the next idle. If
// GetAll fails (some implementations are incomplete) the properties belonging
// to the received signals are read one by one instead. The raw values are
// normalized by src/core/statusNotifierState.js; consumers receive the
// normalized state and the list of changed keys.
//
// activate() / secondaryActivate() call the item's methods and resolve to a
// result object instead of rejecting, so a failing item (UnknownMethod,
// timeout, vanished name) is an ordinary outcome for the click logic.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    SIGNAL_PROPERTIES,
    changedKeys,
    normalizeProperties,
} from '../core/statusNotifierState.js';

export const SNI_INTERFACE = 'org.kde.StatusNotifierItem';
const PROPERTIES_INTERFACE = 'org.freedesktop.DBus.Properties';
const CALL_TIMEOUT_MS = 5000;

export class StatusNotifierItemProxy {
    /**
     * @param {object} options options
     * @param {Gio.DBusConnection} options.connection session bus
     * @param {string} options.busName item bus name
     * @param {string} options.objectPath item object path
     * @param {object} options.logger logger (category SNIItem)
     * @param {Function} [options.onChanged] called with (state, changedKeys)
     * @param {number} [options.callTimeout] ms before a call to an item that
     *   does not answer fails (default 5000)
     */
    constructor({connection, busName, objectPath, logger, onChanged, callTimeout = CALL_TIMEOUT_MS}) {
        this._callTimeout = callTimeout;
        this._connection = connection;
        this._busName = busName;
        this._objectPath = objectPath;
        this._log = logger;
        this._onChanged = onChanged ?? (() => {});

        this._raw = {};
        this._state = null;
        this._subscriptions = [];
        this._pendingProps = new Set();
        this._refreshSource = 0;
        this._cancellable = new Gio.Cancellable();
        this._destroyed = false;
    }

    get itemId() {
        return `${this._busName}${this._objectPath}`;
    }

    /** @returns {object|null} current normalized state */
    get state() {
        return this._state;
    }

    /**
     * Subscribe to change signals and read the initial properties.
     *
     * @returns {Promise<object>} the initial normalized state
     * @throws if the item's properties cannot be read at all
     */
    async init() {
        if (this._destroyed)
            throw new Error('item proxy destroyed before init');
        for (const signal of Object.keys(SIGNAL_PROPERTIES)) {
            this._subscriptions.push(this._connection.signal_subscribe(
                this._busName, SNI_INTERFACE, signal, this._objectPath, null,
                Gio.DBusSignalFlags.NONE,
                (_c, _s, _p, _i, member, params) => this._onSignal(member, params)));
        }

        try {
            this._raw = await this._getAll();
        } catch (error) {
            // Destroyed meanwhile (the item went away, NFR-REL-01): expected.
            if (this._destroyed || error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                this._log.debug(() => `reading properties of ${this.itemId} cancelled`);
                throw error;
            }
            this._log.warn('could not read item properties', {
                operation: 'GetAll', itemId: this.itemId, busName: this._busName,
                objectPath: this._objectPath, error,
            });
            throw error;
        }
        this._apply(this._raw, true);
        this._log.info('item properties read', {
            itemId: this.itemId,
            sniId: this._state.id,
            status: this._state.status,
            iconName: this._state.icon.name || undefined,
            pixmaps: this._state.icon.pixmaps.length,
        });
        return this._state;
    }

    /**
     * Call SNI Activate(x, y) (FR-ACT-02, FR-ACT-03).
     *
     * @param {number} x screen x of the click
     * @param {number} y screen y of the click
     * @returns {Promise<{ok: boolean, error?: Error, dbusError?: string}>} result
     */
    activate(x, y) {
        return this._callItem('Activate', x, y);
    }

    /**
     * Call SNI SecondaryActivate(x, y).
     *
     * @param {number} x screen x of the click
     * @param {number} y screen y of the click
     * @returns {Promise<{ok: boolean, error?: Error, dbusError?: string}>} result
     */
    secondaryActivate(x, y) {
        return this._callItem('SecondaryActivate', x, y);
    }

    /** Unsubscribe, cancel pending work and forget the state. */
    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._cancellable.cancel();
        for (const id of this._subscriptions)
            this._connection.signal_unsubscribe(id);
        this._subscriptions = [];
        if (this._refreshSource) {
            GLib.source_remove(this._refreshSource);
            this._refreshSource = 0;
        }
        this._state = null;
        this._raw = {};
    }

    // --- updates -------------------------------------------------------------------

    _onSignal(member, params) {
        if (this._destroyed)
            return;
        this._log.debug(() => `${member} from ${this.itemId}`);

        // NewStatus carries the value: apply it immediately (FR-ATT-04).
        if (member === 'NewStatus') {
            const [status] = params?.deepUnpack() ?? [];
            if (typeof status === 'string')
                this._apply({...this._raw, Status: status});
        }

        for (const prop of SIGNAL_PROPERTIES[member] ?? [])
            this._pendingProps.add(prop);
        if (!this._refreshSource) {
            this._refreshSource = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._refreshSource = 0;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    async _refresh() {
        const props = [...this._pendingProps];
        this._pendingProps.clear();
        if (props.length === 0 || this._destroyed)
            return;

        let update;
        try {
            update = await this._getAll();
        } catch (error) {
            if (this._destroyed || error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._log.debug(() => `GetAll failed for ${this.itemId}, reading ${props.join(',')}`);
            update = await this._getEach(props);
        }
        if (!this._destroyed && update)
            this._apply({...this._raw, ...update});
    }

    _apply(raw, initial = false) {
        const {state, problems} = normalizeProperties(raw);
        for (const problem of problems)
            this._log.warn('item property problem', {itemId: this.itemId, problem});

        const changed = changedKeys(this._state, state);
        this._raw = raw;
        this._state = state;
        if (initial || changed.length === 0)
            return;

        this._log.debug(() => `${this.itemId} changed: ${changed.join(',')}`);
        try {
            this._onChanged(state, changed);
        } catch (error) {
            this._log.error('onChanged callback failed', {itemId: this.itemId, error});
        }
    }

    // --- D-Bus calls -------------------------------------------------------------

    _callItem(method, x, y) {
        const coords = [x, y].map(v => Number.isFinite(v) ? Math.max(-2147483648, Math.min(2147483647, Math.round(v))) : 0);
        if (this._destroyed)
            return Promise.resolve({ok: false, error: new Error(`${method}: item proxy destroyed`)});
        return new Promise(resolve => {
            this._connection.call(this._busName, this._objectPath, SNI_INTERFACE, method,
                new GLib.Variant('(ii)', coords), null, Gio.DBusCallFlags.NONE, this._callTimeout,
                null, (conn, res) => {
                    try {
                        conn.call_finish(res);
                        this._log.debug(() => `${method}(${coords.join(', ')}) on ${this.itemId} ok`);
                        resolve({ok: true});
                    } catch (error) {
                        const dbusError = Gio.DBusError.is_remote_error(error)
                            ? Gio.DBusError.get_remote_error(error) ?? undefined
                            : undefined;
                        this._log.debug(() => `${method} on ${this.itemId} failed: ${dbusError ?? error.message}`);
                        resolve({ok: false, error, dbusError});
                    }
                });
        });
    }

    _call(method, params, replyType) {
        return new Promise((resolve, reject) => {
            this._connection.call(this._busName, this._objectPath, PROPERTIES_INTERFACE,
                method, params, new GLib.VariantType(replyType),
                Gio.DBusCallFlags.NONE, this._callTimeout, this._cancellable, (conn, res) => {
                    try {
                        resolve(conn.call_finish(res));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    async _getAll() {
        const reply = await this._call('GetAll', new GLib.Variant('(s)', [SNI_INTERFACE]), '(a{sv})');
        return reply.recursiveUnpack()[0];
    }

    async _getEach(props) {
        const update = {};
        for (const prop of props) {
            try {
                const reply = await this._call('Get',
                    new GLib.Variant('(ss)', [SNI_INTERFACE, prop]), '(v)');
                update[prop] = reply.recursiveUnpack()[0];
            } catch (error) {
                if (this._destroyed)
                    return null;
                this._log.warn('could not read item property', {
                    operation: 'Get', itemId: this.itemId, property: prop, error,
                });
            }
        }
        return update;
    }
}
