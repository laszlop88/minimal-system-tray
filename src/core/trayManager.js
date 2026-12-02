// SPDX-License-Identifier: GPL-3.0-or-later
//
// Tray manager: turns watcher registrations into tray entries
// (FR-DISC-03, FR-DISC-06, FR-ID, FR-LIFE-02). Pure JavaScript (ADR 0006).
//
// For each registered item: create an item proxy, read its properties,
// resolve its application identity, then publish one normalized entry:
//   {itemId, busName, objectPath, desktopId, identityStep, state, notificationDot}
// The UI (phase 3) consumes entries through the listener callbacks and never
// sees D-Bus details (NFR-ARCH-03).
//
// Injected:
//   createItemProxy({busName, objectPath, onChanged}) ->
//       {init(): Promise<state>, destroy()}
//   identity: {resolve(busName, {id, title}), forget(busName)}

export class TrayManager {
    /**
     * @param {object} options options
     * @param {Function} options.createItemProxy proxy factory
     * @param {object} options.identity application identity resolver
     * @param {object} options.logger logger (category TrayManager)
     * @param {Function} [options.onEntryAdded] (entry)
     * @param {Function} [options.onEntryChanged] (entry, changedKeys)
     * @param {Function} [options.onEntryRemoved] (entry)
     */
    constructor({createItemProxy, identity, logger, onEntryAdded, onEntryChanged, onEntryRemoved}) {
        this._createItemProxy = createItemProxy;
        this._identity = identity;
        this._log = logger;
        this._listeners = {
            added: onEntryAdded ?? (() => {}),
            changed: onEntryChanged ?? (() => {}),
            removed: onEntryRemoved ?? (() => {}),
        };
        this._records = new Map(); // itemId -> {item, proxy, entry|null}
        this._destroyed = false;
    }

    /** @returns {number} tracked items, including those still being set up */
    get size() {
        return this._records.size;
    }

    /** @returns {object[]} published entries, in registration order */
    entries() {
        return [...this._records.values()].filter(r => r.entry).map(r => ({...r.entry}));
    }

    /**
     * @param {string} itemId item ID
     * @returns {object|null} the published entry, or null
     */
    entry(itemId) {
        const entry = this._records.get(itemId)?.entry;
        return entry ? {...entry} : null;
    }

    /**
     * Call SNI Activate(x, y) on a published item (FR-ACT-02, FR-ACT-03).
     *
     * @param {string} itemId item ID
     * @param {number} x screen x
     * @param {number} y screen y
     * @returns {Promise<{ok: boolean, error?: Error, dbusError?: string}>}
     *   result; never rejects
     */
    async activateItem(itemId, x, y) {
        const record = this._records.get(itemId);
        if (this._destroyed || !record?.entry || !record.proxy)
            return {ok: false, error: new Error('no such tray item')};
        try {
            return await record.proxy.activate(x, y);
        } catch (error) {
            return {ok: false, error};
        }
    }

    /**
     * Show or hide the notification dot on every entry of an application
     * (FR-NDOT). Emits `changed` with the key `notificationDot` for each
     * entry whose flag actually changed.
     *
     * @param {string} desktopId canonical desktop ID
     * @param {boolean} hasDot whether the dot is shown
     */
    setNotificationDot(desktopId, hasDot) {
        if (this._destroyed || !desktopId)
            return;
        for (const record of this._records.values()) {
            if (record.entry?.desktopId !== desktopId || record.entry.notificationDot === hasDot)
                continue;
            record.entry = {...record.entry, notificationDot: hasDot};
            this._emit('changed', record.entry, ['notificationDot']);
        }
    }

    /**
     * A new item was registered with the watcher.
     *
     * @param {{id: string, busName: string, objectPath: string}} item item
     * @returns {Promise<void>} resolves once the entry is published or dropped
     */
    async itemAdded(item) {
        if (this._destroyed || this._records.has(item.id))
            return;

        const record = {item, proxy: null, entry: null};
        this._records.set(item.id, record);

        try {
            record.proxy = this._createItemProxy({
                busName: item.busName,
                objectPath: item.objectPath,
                onChanged: (state, keys) => this._stateChanged(record, state, keys),
            });
            const state = await record.proxy.init();
            if (!this._isCurrent(record))
                return;

            const identity = await this._identity.resolve(item.busName, {id: state.id, title: state.title});
            if (!this._isCurrent(record))
                return;

            record.entry = {
                itemId: item.id,
                busName: item.busName,
                objectPath: item.objectPath,
                desktopId: identity.desktopId,
                identityStep: identity.step,
                state: record.proxy.state ?? state,
                notificationDot: false,
            };
        } catch (error) {
            if (this._isCurrent(record)) {
                this._log.warn('could not set up tray item', {
                    operation: 'itemAdded', itemId: item.id, busName: item.busName, error,
                });
                this._dropRecord(record);
            } else {
                this._log.debug(() => `setup of ${item.id} abandoned (removed meanwhile): ${error.message}`);
            }
            return;
        }

        this._log.info('tray item added', {
            itemId: item.id,
            desktopId: record.entry.desktopId ?? undefined,
            step: record.entry.identityStep,
            status: record.entry.state.status,
        });
        this._emit('added', record.entry);
    }

    /**
     * An item was unregistered (owner vanished, watcher lost its name, …).
     *
     * @param {{id: string, busName: string}} item item
     */
    itemRemoved(item) {
        const record = this._records.get(item.id);
        if (!record)
            return;
        const wasPublished = record.entry !== null;
        this._dropRecord(record);
        if (wasPublished) {
            this._log.info('tray item removed', {itemId: item.id});
            this._emit('removed', record.entry);
        }
    }

    /** Release every proxy; no callbacks are emitted afterwards. */
    destroy() {
        this._destroyed = true;
        for (const record of [...this._records.values()])
            this._dropRecord(record);
    }

    // --- internals -------------------------------------------------------------------

    _isCurrent(record) {
        return !this._destroyed && this._records.get(record.item.id) === record;
    }

    _dropRecord(record) {
        this._records.delete(record.item.id);
        try {
            record.proxy?.destroy();
        } catch (error) {
            this._log.error('failed to destroy item proxy', {itemId: record.item.id, error});
        }
        // FR-ID-05: forget the identity once no item of this bus name remains.
        const busName = record.item.busName;
        if (![...this._records.values()].some(r => r.item.busName === busName))
            this._identity.forget(busName);
    }

    _stateChanged(record, state, keys) {
        if (!this._isCurrent(record) || !record.entry)
            return;
        record.entry = {...record.entry, state};
        this._log.debug(() => `tray item ${record.item.id} changed: ${keys.join(',')}`);
        this._emit('changed', record.entry, keys);
    }

    _emit(kind, entry, keys) {
        try {
            if (kind === 'changed')
                this._listeners.changed({...entry}, keys);
            else
                this._listeners[kind]({...entry});
        } catch (error) {
            this._log.error('tray listener failed', {operation: kind, itemId: entry.itemId, error});
        }
    }
}
