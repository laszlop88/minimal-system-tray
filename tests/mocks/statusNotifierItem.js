// SPDX-License-Identifier: GPL-3.0-or-later
//
// Scriptable mock StatusNotifierItem for D-Bus and integration tests (T-007).
//
// Exports org.kde.StatusNotifierItem on its own bus connection, so stopping it
// makes its unique name vanish exactly like an exiting application. Property
// setters emit the matching New* signals; method calls are recorded and
// Activate() can be made to fail.
//
//     const item = new MockStatusNotifierItem({id: 'mock-chat', iconName: 'mail-unread'});
//     item.start();
//     item.register();                 // with org.kde.StatusNotifierWatcher
//     item.setStatus('NeedsAttention');
//     item.calls;                      // [{method: 'Activate', args: [x, y]}, ...]
//     item.stop();

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const SNI_INTERFACE = 'org.kde.StatusNotifierItem';
export const WATCHER_NAME = 'org.kde.StatusNotifierWatcher';
export const WATCHER_PATH = '/StatusNotifierWatcher';
export const DEFAULT_ITEM_PATH = '/StatusNotifierItem';

export const SNI_XML = `
<node>
  <interface name="org.kde.StatusNotifierItem">
    <property name="Category" type="s" access="read"/>
    <property name="Id" type="s" access="read"/>
    <property name="Title" type="s" access="read"/>
    <property name="Status" type="s" access="read"/>
    <property name="WindowId" type="i" access="read"/>
    <property name="IconThemePath" type="s" access="read"/>
    <property name="IconName" type="s" access="read"/>
    <property name="IconPixmap" type="a(iiay)" access="read"/>
    <property name="OverlayIconName" type="s" access="read"/>
    <property name="OverlayIconPixmap" type="a(iiay)" access="read"/>
    <property name="AttentionIconName" type="s" access="read"/>
    <property name="AttentionIconPixmap" type="a(iiay)" access="read"/>
    <property name="AttentionMovieName" type="s" access="read"/>
    <property name="ToolTip" type="(sa(iiay)ss)" access="read"/>
    <property name="ItemIsMenu" type="b" access="read"/>
    <property name="Menu" type="o" access="read"/>
    <method name="ContextMenu"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="Activate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="SecondaryActivate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="Scroll"><arg name="delta" type="i" direction="in"/><arg name="orientation" type="s" direction="in"/></method>
    <signal name="NewTitle"/>
    <signal name="NewIcon"/>
    <signal name="NewAttentionIcon"/>
    <signal name="NewOverlayIcon"/>
    <signal name="NewToolTip"/>
    <signal name="NewIconThemePath"><arg name="icon_theme_path" type="s"/></signal>
    <signal name="NewMenu"/>
    <signal name="NewStatus"><arg name="status" type="s"/></signal>
  </interface>
</node>`;

const DEFAULTS = Object.freeze({
    category: 'ApplicationStatus',
    id: 'mock-item',
    title: 'Mock Item',
    status: 'Active',
    windowId: 0,
    iconThemePath: '',
    iconName: 'dialog-information',
    iconPixmap: [],
    overlayIconName: '',
    overlayIconPixmap: [],
    attentionIconName: '',
    attentionIconPixmap: [],
    attentionMovieName: '',
    toolTip: ['', [], '', ''],
    itemIsMenu: false,
    menu: '/NO_DBUSMENU',
});

let nameCounter = 0;

/**
 * A solid-colour ARGB32 pixmap (network byte order), as SNI expects.
 *
 * @param {number} size width and height in pixels
 * @param {number[]} argb [a, r, g, b] bytes
 * @returns {Array} [width, height, Uint8Array]
 */
export function solidPixmap(size, argb = [255, 255, 0, 0]) {
    const bytes = new Uint8Array(size * size * 4);
    for (let i = 0; i < bytes.length; i += 4)
        bytes.set(argb, i);
    return [size, size, bytes];
}

function openPrivateConnection() {
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null);
    return Gio.DBusConnection.new_for_address_sync(address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
        Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        null, null);
}

function busCall(connection, method, params, replyType) {
    return connection.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
        'org.freedesktop.DBus', method, params,
        replyType ? new GLib.VariantType(replyType) : null,
        Gio.DBusCallFlags.NONE, -1, null);
}

export class MockStatusNotifierItem {
    /**
     * @param {object} [options] initial property values (camelCase SNI names)
     *   plus:
     * @param {string|null} [options.busName] well-known name to own; default
     *   KDE style `org.kde.StatusNotifierItem-<pid>-<n>`; null = unique name only
     * @param {string} [options.objectPath] default `/StatusNotifierItem`
     * @param {boolean} [options.failActivate] Activate() replies UnknownMethod
     * @param {Function} [options.onActivate] (x, y) after a successful
     *   Activate() reply, e.g. to show or hide a window
     * @param {boolean} [options.reregister] once registered, register again
     *   whenever a watcher (re)appears, as SNI libraries do (the watcher
     *   vanishes and returns on a screen lock or an extension restart)
     */
    constructor(options = {}) {
        const {busName, objectPath, failActivate, onActivate, reregister, ...props} = options;
        this.reregister = reregister ?? false;
        this.registrations = 0;
        this._registerForm = null;
        this._watcherWatch = 0;
        this._watcherGone = false;
        this.busName = busName === undefined
            ? `org.kde.StatusNotifierItem-${new Gio.Credentials().get_unix_pid()}-${++nameCounter}`
            : busName;
        this.objectPath = objectPath ?? DEFAULT_ITEM_PATH;
        this.failActivate = failActivate ?? false;
        this.onActivate = onActivate ?? null;
        this.props = {...DEFAULTS, ...props};
        this.calls = [];
        this.connection = null;
        this._exported = null;
    }

    /** @returns {string} the unique bus name of the mock's connection */
    get uniqueName() {
        return this.connection?.get_unique_name() ?? null;
    }

    /** Open a private connection, export the item and own its bus name. */
    start() {
        if (this.connection)
            throw new Error('mock item already started');
        this.connection = openPrivateConnection();
        this._exported = Gio.DBusExportedObject.wrapJSObject(SNI_XML, this._makeImpl());
        this._exported.export(this.connection, this.objectPath);

        if (this.busName) {
            const [reply] = busCall(this.connection, 'RequestName',
                new GLib.Variant('(su)', [this.busName, 4 /* DO_NOT_QUEUE */]), '(u)').deepUnpack();
            if (reply !== 1)
                throw new Error(`could not own ${this.busName} (reply ${reply})`);
        }
        if (this.reregister) {
            this._watcherWatch = Gio.bus_watch_name_on_connection(this.connection, WATCHER_NAME,
                Gio.BusNameWatcherFlags.NONE,
                () => {
                    if (!this._watcherGone || !this._registerForm)
                        return;
                    this._watcherGone = false;
                    this.register(this._registerForm).catch(e => printerr(`re-registration failed: ${e.message}`));
                },
                () => {
                    this._watcherGone = true;
                });
        }
        return this;
    }

    /**
     * Register with the watcher.
     *
     * @param {'service'|'path'} form `service` sends the bus name (KDE
     *   style); `path` sends the object path (Ayatana style)
     * @returns {Promise<void>} resolves when the watcher replied
     */
    register(form = this.busName ? 'service' : 'path') {
        this._registerForm = form;
        this.registrations++;
        const arg = form === 'service' ? this.busName ?? this.uniqueName : this.objectPath;
        return new Promise((resolve, reject) => {
            this.connection.call(WATCHER_NAME, WATCHER_PATH, WATCHER_NAME,
                'RegisterStatusNotifierItem', new GLib.Variant('(s)', [arg]),
                null, Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
                    try {
                        conn.call_finish(res);
                        resolve();
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    /** Unexport, release the name and close the connection (= app exit). */
    stop() {
        if (!this.connection)
            return;
        if (this._watcherWatch) {
            Gio.bus_unwatch_name(this._watcherWatch);
            this._watcherWatch = 0;
        }
        this._exported?.unexport();
        this._exported = null;
        this.connection.close_sync(null);
        this.connection = null;
    }

    // --- property setters emitting the matching signals ---------------------

    setTitle(title) {
        this.props.title = title;
        this._emit('NewTitle');
    }

    setStatus(status) {
        this.props.status = status;
        this._emit('NewStatus', new GLib.Variant('(s)', [status]));
    }

    setIconName(name) {
        this.props.iconName = name;
        this._emit('NewIcon');
    }

    setIconPixmap(pixmaps) {
        this.props.iconPixmap = pixmaps;
        this._emit('NewIcon');
    }

    setAttentionIconName(name) {
        this.props.attentionIconName = name;
        this._emit('NewAttentionIcon');
    }

    setAttentionIconPixmap(pixmaps) {
        this.props.attentionIconPixmap = pixmaps;
        this._emit('NewAttentionIcon');
    }

    setOverlayIconName(name) {
        this.props.overlayIconName = name;
        this._emit('NewOverlayIcon');
    }

    setOverlayIconPixmap(pixmaps) {
        this.props.overlayIconPixmap = pixmaps;
        this._emit('NewOverlayIcon');
    }

    setToolTip(toolTip) {
        this.props.toolTip = toolTip;
        this._emit('NewToolTip');
    }

    // --- internals ---------------------------------------------------------------

    _emit(signal, params = null) {
        this._exported?.emit_signal(signal, params);
    }

    _record(method, params, invocation) {
        this.calls.push({method, args: params, sender: invocation.get_sender()});
    }

    _makeImpl() {
        const p = this.props;
        const impl = {
            get Category() { return p.category; },
            get Id() { return p.id; },
            get Title() { return p.title; },
            get Status() { return p.status; },
            get WindowId() { return p.windowId; },
            get IconThemePath() { return p.iconThemePath; },
            get IconName() { return p.iconName; },
            get IconPixmap() { return p.iconPixmap; },
            get OverlayIconName() { return p.overlayIconName; },
            get OverlayIconPixmap() { return p.overlayIconPixmap; },
            get AttentionIconName() { return p.attentionIconName; },
            get AttentionIconPixmap() { return p.attentionIconPixmap; },
            get AttentionMovieName() { return p.attentionMovieName; },
            get ToolTip() { return p.toolTip; },
            get ItemIsMenu() { return p.itemIsMenu; },
            get Menu() { return p.menu; },

            ActivateAsync: (params, invocation) => {
                this._record('Activate', params, invocation);
                if (this.failActivate) {
                    invocation.return_dbus_error('org.freedesktop.DBus.Error.UnknownMethod',
                        'Activate is not implemented by this item');
                } else {
                    invocation.return_value(null);
                    this.onActivate?.(...params);
                }
            },
            SecondaryActivateAsync: (params, invocation) => {
                this._record('SecondaryActivate', params, invocation);
                invocation.return_value(null);
            },
            ContextMenuAsync: (params, invocation) => {
                this._record('ContextMenu', params, invocation);
                invocation.return_value(null);
            },
            ScrollAsync: (params, invocation) => {
                this._record('Scroll', params, invocation);
                invocation.return_value(null);
            },
        };
        return impl;
    }
}

/**
 * An item that exposes whatever properties and types it is given, to test
 * malformed and incomplete SNI implementations (NFR-REL-03). The usual mock
 * cannot do that: its interface XML fixes the types.
 *
 *     new RawStatusNotifierItem({Status: ['u', 7], IconPixmap: ['as', ['x']]}).start();
 *
 * Properties not listed do not exist. Signals are not supported.
 */
export class RawStatusNotifierItem {
    /**
     * @param {object} props property name -> [D-Bus type, value]
     * @param {object} [options] options
     * @param {string} [options.objectPath] default `/StatusNotifierItem`
     */
    constructor(props, {objectPath = DEFAULT_ITEM_PATH} = {}) {
        this.props = props;
        this.objectPath = objectPath;
        this.connection = null;
        this._exported = null;
    }

    get uniqueName() {
        return this.connection?.get_unique_name() ?? null;
    }

    start() {
        const properties = Object.entries(this.props)
            .map(([name, [type]]) => `<property name="${name}" type="${type}" access="read"/>`).join('');
        const xml = `<node><interface name="${SNI_INTERFACE}">${properties}
            <method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
            </interface></node>`;
        const impl = {ActivateAsync: (_p, invocation) => invocation.return_value(null)};
        for (const [name, [, value]] of Object.entries(this.props))
            Object.defineProperty(impl, name, {get: () => value, enumerable: true});
        this.connection = openPrivateConnection();
        this._exported = Gio.DBusExportedObject.wrapJSObject(xml, impl);
        this._exported.export(this.connection, this.objectPath);
        return this;
    }

    /** Register by object path (the unique name is the service). */
    register() {
        return new Promise((resolve, reject) => {
            this.connection.call(WATCHER_NAME, WATCHER_PATH, WATCHER_NAME,
                'RegisterStatusNotifierItem', new GLib.Variant('(s)', [this.objectPath]),
                null, Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
                    try {
                        conn.call_finish(res);
                        resolve();
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    stop() {
        if (!this.connection)
            return;
        this._exported?.unexport();
        this._exported = null;
        this.connection.close_sync(null);
        this.connection = null;
    }
}
