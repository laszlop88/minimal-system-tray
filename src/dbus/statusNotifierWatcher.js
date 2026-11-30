// SPDX-License-Identifier: GPL-3.0-or-later
//
// org.kde.StatusNotifierWatcher service (FR-DISC-01…07, ADR 0010).
//
// Ownership: the name is requested without replace flags. While another
// process owns it we are queued: no items, one WARN. When the name is
// acquired we emit StatusNotifierHostRegistered (applications re-register on
// the owner change) and scan the bus for KDE-style item names. When the name
// is lost, all items are dropped and we wait in line again.
//
// Registration bookkeeping is in src/core/itemRegistry.js; this module only
// translates between D-Bus and the registry.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {CleanupTracker} from '../core/cleanupTracker.js';
import {
    DEFAULT_ITEM_PATH,
    InvalidRegistrationError,
    ItemRegistry,
    parseRegistration,
} from '../core/itemRegistry.js';

export const WATCHER_NAME = 'org.kde.StatusNotifierWatcher';
export const WATCHER_PATH = '/StatusNotifierWatcher';
export const WATCHER_INTERFACE = 'org.kde.StatusNotifierWatcher';

const KDE_ITEM_NAME = /^org\.kde\.StatusNotifierItem-/;

const WATCHER_XML = `
<node>
  <interface name="org.kde.StatusNotifierWatcher">
    <method name="RegisterStatusNotifierItem"><arg name="service" type="s" direction="in"/></method>
    <method name="RegisterStatusNotifierHost"><arg name="service" type="s" direction="in"/></method>
    <property name="RegisteredStatusNotifierItems" type="as" access="read"/>
    <property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
    <property name="ProtocolVersion" type="i" access="read"/>
    <signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>
    <signal name="StatusNotifierItemUnregistered"><arg type="s"/></signal>
    <signal name="StatusNotifierHostRegistered"/>
    <signal name="StatusNotifierHostUnregistered"/>
  </interface>
</node>`;

export class StatusNotifierWatcher {
    /**
     * @param {object} options options
     * @param {Gio.DBusConnection} options.connection session bus connection
     * @param {object} options.logger logger (category SNIWatcher)
     * @param {Function} [options.onItemAdded] called with {id, busName, objectPath}
     * @param {Function} [options.onItemRemoved] called with {id, busName, objectPath}
     * @param {Function} [options.onActiveChanged] called with a boolean
     */
    constructor({connection, logger, onItemAdded, onItemRemoved, onActiveChanged}) {
        this._connection = connection;
        this._log = logger;
        this._onItemAdded = onItemAdded ?? (() => {});
        this._onItemRemoved = onItemRemoved ?? (() => {});
        this._onActiveChanged = onActiveChanged ?? (() => {});

        this._registry = new ItemRegistry();
        this._nameWatches = new Map(); // busName -> release function
        this._tracker = new CleanupTracker({logger});
        this._active = false;
        this._queuedWarned = false;
        this._started = false;
    }

    /** @returns {boolean} whether we currently own the watcher name */
    get active() {
        return this._active;
    }

    /** @returns {object[]} registered items {id, busName, objectPath} */
    get items() {
        return this._registry.items();
    }

    /** Export the watcher object and request the name. */
    start() {
        if (this._started)
            throw new Error('watcher already started');
        this._started = true;

        // Exported before requesting the name so that applications reacting to
        // the owner change never hit a missing object. Registrations arriving
        // while we are not the owner are refused.
        this._exported = Gio.DBusExportedObject.wrapJSObject(WATCHER_XML, this._makeImpl());
        this._exported.export(this._connection, WATCHER_PATH);
        this._tracker.add('watcher object', () => {
            this._exported.unexport();
            this._exported = null;
        });

        const ownerId = Gio.bus_own_name_on_connection(this._connection, WATCHER_NAME,
            Gio.BusNameOwnerFlags.NONE,
            () => this._nameAcquired(),
            () => this._nameLost());
        this._tracker.add('watcher bus name', () => Gio.bus_unown_name(ownerId));
        this._tracker.add('registered items', () => this._dropAll('shutdown'));

        this._log.info('requested watcher name', {busName: WATCHER_NAME});
    }

    /** Release the name, all watches and the exported object. */
    destroy() {
        this._tracker.disposeAll();
        this._active = false;
        this._started = false;
    }

    // --- name ownership -------------------------------------------------------------

    _nameAcquired() {
        this._active = true;
        this._queuedWarned = false;
        this._log.info('watcher name acquired', {busName: WATCHER_NAME});
        this._exported?.emit_signal('StatusNotifierHostRegistered', null);
        this._emitItemsChanged();
        this._onActiveChanged(true);
        this._scanExistingItems();
    }

    _nameLost() {
        if (this._active) {
            this._active = false;
            this._log.warn('watcher name lost; tray emptied, waiting in line',
                {busName: WATCHER_NAME});
            this._dropAll('name lost');
            this._onActiveChanged(false);
        } else if (!this._queuedWarned && this._started) {
            this._queuedWarned = true;
            this._log.warn('another process owns the watcher name; waiting in line (ADR 0010)',
                {busName: WATCHER_NAME});
        }
    }

    _scanExistingItems() {
        this._connection.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                let names;
                try {
                    [names] = conn.call_finish(res).deepUnpack();
                } catch (error) {
                    this._log.error('failed to list bus names', {operation: 'scan', error});
                    return;
                }
                if (!this._active)
                    return;
                const found = names.filter(n => KDE_ITEM_NAME.test(n));
                this._log.debug(() => `scan found ${found.length} KDE-style items`);
                for (const busName of found) {
                    this._addItem({
                        id: `${busName}${DEFAULT_ITEM_PATH}`,
                        busName,
                        objectPath: DEFAULT_ITEM_PATH,
                    }, 'scan');
                }
            });
    }

    // --- registration -------------------------------------------------------------

    _register(service, sender, invocation) {
        if (!this._active) {
            invocation.return_dbus_error('org.freedesktop.DBus.Error.Failed',
                'this process is not the active StatusNotifierWatcher');
            return;
        }

        let item;
        try {
            item = parseRegistration(service, sender);
        } catch (error) {
            if (!(error instanceof InvalidRegistrationError))
                throw error;
            this._log.warn('rejected malformed registration', {
                operation: 'register', caller: sender, error,
            });
            invocation.return_dbus_error('org.freedesktop.DBus.Error.InvalidArgs', error.message);
            return;
        }

        // Only accept items whose bus name currently has an owner; otherwise
        // the name watch would remove them again immediately.
        this._connection.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', [item.busName]),
            new GLib.VariantType('(b)'), Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                let owned = false;
                try {
                    [owned] = conn.call_finish(res).deepUnpack();
                } catch (error) {
                    this._log.error('NameHasOwner failed', {
                        operation: 'register', busName: item.busName, error,
                    });
                }
                if (!owned) {
                    this._log.warn('rejected registration for a name without owner', {
                        operation: 'register', caller: sender, busName: item.busName,
                    });
                    invocation.return_dbus_error('org.freedesktop.DBus.Error.InvalidArgs',
                        `${item.busName} has no owner`);
                    return;
                }
                this._addItem(item, 'register', sender);
                invocation.return_value(null);
            });
    }

    _addItem(item, source, sender) {
        if (!this._active)
            return;
        if (!this._registry.add(item)) {
            this._log.debug(() => `duplicate registration of ${item.id} ignored`);
            return;
        }
        this._watchBusName(item.busName);
        this._log.info('item registered', {
            itemId: item.id, busName: item.busName, objectPath: item.objectPath, source, caller: sender,
        });
        this._exported?.emit_signal('StatusNotifierItemRegistered',
            new GLib.Variant('(s)', [item.id]));
        this._emitItemsChanged();
        this._notify(this._onItemAdded, item, 'onItemAdded');
    }

    _watchBusName(busName) {
        if (this._nameWatches.has(busName))
            return;
        const watchId = Gio.bus_watch_name_on_connection(this._connection, busName,
            Gio.BusNameWatcherFlags.NONE, null, () => this._busNameVanished(busName));
        const release = this._tracker.add(`name watch ${busName}`, () => Gio.bus_unwatch_name(watchId));
        this._nameWatches.set(busName, release);
    }

    _unwatchBusName(busName) {
        const release = this._nameWatches.get(busName);
        this._nameWatches.delete(busName);
        release?.();
    }

    _busNameVanished(busName) {
        const removed = this._registry.removeByBusName(busName);
        this._unwatchBusName(busName);
        for (const item of removed)
            this._removed(item, 'owner vanished');
        if (removed.length > 0)
            this._emitItemsChanged();
    }

    _dropAll(reason) {
        const removed = this._registry.clear();
        for (const busName of [...this._nameWatches.keys()])
            this._unwatchBusName(busName);
        for (const item of removed)
            this._removed(item, reason);
        if (removed.length > 0)
            this._emitItemsChanged();
    }

    _removed(item, reason) {
        this._log.info('item unregistered', {itemId: item.id, busName: item.busName, reason});
        this._exported?.emit_signal('StatusNotifierItemUnregistered',
            new GLib.Variant('(s)', [item.id]));
        this._notify(this._onItemRemoved, item, 'onItemRemoved');
    }

    _notify(callback, item, operation) {
        try {
            callback({...item});
        } catch (error) {
            this._log.error('item callback failed', {operation, itemId: item.id, error});
        }
    }

    _emitItemsChanged() {
        this._exported?.emit_property_changed('RegisteredStatusNotifierItems',
            new GLib.Variant('as', this._registry.ids()));
    }

    // --- exported interface ---------------------------------------------------------

    _makeImpl() {
        const watcher = this;
        return {
            get RegisteredStatusNotifierItems() {
                return watcher._active ? watcher._registry.ids() : [];
            },
            get IsStatusNotifierHostRegistered() {
                return watcher._active; // we are the host
            },
            get ProtocolVersion() {
                return 0;
            },
            RegisterStatusNotifierItemAsync([service], invocation) {
                watcher._register(service, invocation.get_sender(), invocation);
            },
            RegisterStatusNotifierHostAsync([service], invocation) {
                // Other hosts are accepted but not tracked: we are always a host.
                watcher._log.debug(() => `host registered: ${service}`);
                watcher._exported?.emit_signal('StatusNotifierHostRegistered', null);
                invocation.return_value(null);
            },
        };
    }
}
