// SPDX-License-Identifier: GPL-3.0-or-later
//
// Registration bookkeeping for StatusNotifierItems (FR-DISC-03…07).
// Pure JavaScript (ADR 0006): no D-Bus here, only parsing and state.

export const DEFAULT_ITEM_PATH = '/StatusNotifierItem';

const MAX_NAME_LENGTH = 255;
const WELL_KNOWN_ELEMENT = /^[A-Za-z_-][A-Za-z0-9_-]*$/;
const UNIQUE_ELEMENT = /^[A-Za-z0-9_-]+$/;
const OBJECT_PATH = /^\/$|^(\/[A-Za-z0-9_]+)+$/;

/**
 * @param {string} name candidate bus name
 * @returns {boolean} whether it is a valid well-known or unique bus name
 */
export function isValidBusName(name) {
    if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NAME_LENGTH)
        return false;
    const unique = name.startsWith(':');
    const elements = (unique ? name.slice(1) : name).split('.');
    if (elements.length < 2)
        return false;
    const pattern = unique ? UNIQUE_ELEMENT : WELL_KNOWN_ELEMENT;
    return elements.every(e => pattern.test(e));
}

/**
 * @param {string} path candidate object path
 * @returns {boolean} whether it is a valid D-Bus object path
 */
export function isValidObjectPath(path) {
    return typeof path === 'string' && OBJECT_PATH.test(path);
}

export class InvalidRegistrationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'InvalidRegistrationError';
    }
}

/**
 * Interpret the argument of RegisterStatusNotifierItem.
 *
 * Forms seen in the wild:
 * - object path (Ayatana/libappindicator): the item lives on the sender
 * - bus name (KDE/Qt/Electron): the item lives at /StatusNotifierItem
 * - `busname/object/path`: both in one string
 *
 * @param {string} service the method argument
 * @param {string} sender unique name of the caller
 * @returns {{id: string, busName: string, objectPath: string}} the item
 * @throws {InvalidRegistrationError} for malformed input
 */
export function parseRegistration(service, sender) {
    if (typeof service !== 'string' || service === '')
        throw new InvalidRegistrationError('empty service');

    let busName;
    let objectPath;
    if (service.startsWith('/')) {
        busName = sender;
        objectPath = service;
    } else {
        const slash = service.indexOf('/');
        busName = slash === -1 ? service : service.slice(0, slash);
        objectPath = slash === -1 ? DEFAULT_ITEM_PATH : service.slice(slash);
    }

    if (!isValidBusName(busName))
        throw new InvalidRegistrationError(`invalid bus name: ${busName}`);
    if (!isValidObjectPath(objectPath))
        throw new InvalidRegistrationError(`invalid object path: ${objectPath}`);

    return {id: `${busName}${objectPath}`, busName, objectPath};
}

/**
 * Set of registered items, indexed by id and by bus name.
 */
export class ItemRegistry {
    constructor() {
        this._items = new Map(); // id -> item
    }

    /** @returns {number} number of registered items */
    get size() {
        return this._items.size;
    }

    /** @returns {string[]} registered item ids, in registration order */
    ids() {
        return [...this._items.keys()];
    }

    /** @returns {object[]} registered items, in registration order */
    items() {
        return [...this._items.values()];
    }

    has(id) {
        return this._items.has(id);
    }

    get(id) {
        return this._items.get(id);
    }

    /**
     * @param {{id: string, busName: string, objectPath: string}} item item
     * @returns {boolean} true if added, false if already registered
     */
    add(item) {
        if (this._items.has(item.id))
            return false;
        this._items.set(item.id, {...item});
        return true;
    }

    /** @returns {boolean} whether any item uses this bus name */
    hasBusName(busName) {
        for (const item of this._items.values()) {
            if (item.busName === busName)
                return true;
        }
        return false;
    }

    /**
     * Remove every item living on `busName` (its owner went away).
     *
     * @returns {object[]} removed items
     */
    removeByBusName(busName) {
        const removed = [];
        for (const [id, item] of this._items) {
            if (item.busName === busName) {
                this._items.delete(id);
                removed.push(item);
            }
        }
        return removed;
    }

    /** @returns {object[]} all removed items */
    clear() {
        const removed = this.items();
        this._items.clear();
        return removed;
    }
}
