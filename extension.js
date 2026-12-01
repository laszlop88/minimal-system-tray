// SPDX-License-Identifier: GPL-3.0-or-later
//
// Extension lifecycle entry point and composition root (ADR 0006).
//
// enable() wires real implementations together and registers every resource
// with one CleanupTracker; disable() releases them all in reverse order
// (FR-LIFE-02/03).
//
//   StatusNotifierWatcher ──items──▶ TrayManager ──entries──▶ TrayIconBinder ──▶ TrayIcon per entry
//                                      │                       (in the panel container, ADR 0011/0012)
//                                      │  ├─ StatusNotifierItemProxy per item
//                                      │  └─ ApplicationIdentityResolver
//                                      │        ├─ ProcessInfo (/proc, bus PIDs)
//                                      │        └─ Shell app lookups
//
//   TrayIcon ──click──▶ AppActivation ──▶ raise (Shell.App) or TrayManager.activateItem ──▶ Activate(x, y)

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {configureLogging, createLogger, resetLogging} from './logger.js';
import {ApplicationIdentityResolver} from './src/core/applicationIdentity.js';
import {CleanupTracker} from './src/core/cleanupTracker.js';
import {TrayIconBinder} from './src/core/trayIconBinder.js';
import {TrayManager} from './src/core/trayManager.js';
import {StatusNotifierItemProxy} from './src/dbus/statusNotifierItem.js';
import {StatusNotifierWatcher} from './src/dbus/statusNotifierWatcher.js';
import {ProcessInfo} from './src/system/processInfo.js';
import {AppActivation} from './src/ui/appActivation.js';
import {PanelPlacement} from './src/ui/panelPlacement.js';
import {createShellApps} from './src/ui/shellApps.js';
import {TrayIcon} from './src/ui/trayIcon.js';

export default class MinimalSystemTrayExtension extends Extension {
    enable() {
        configureLogging({resolveErrorDomain: quark => GLib.quark_to_string(quark)});
        this._log = createLogger('Extension');
        this._tracker = new CleanupTracker({logger: this._log});

        // Registered first so it is released last.
        this._tracker.add('logging configuration', () => resetLogging());

        try {
            this._startTray();
        } catch (error) {
            this._log.error('failed to start the tray', {operation: 'enable', error});
        }

        this._log.info('enabled', {version: this.metadata['version-name'] ?? 'unknown'});
    }

    disable() {
        this._log?.info('disabling', {resources: this._tracker?.size ?? 0});
        this._tracker?.disposeAll();
        this._tracker = null;
        this._log = null;
    }

    _startTray() {
        const connection = Gio.DBus.session;

        const placement = new PanelPlacement({logger: createLogger('PanelPlacement')});
        placement.insert();
        this._tracker.add('panel container', () => placement.remove());

        // One shared default icon theme for name lookups (ADR 0012).
        const defaultIconTheme = new St.IconTheme();
        const iconLogger = createLogger('TrayIcon');
        let trayManager = null;
        const activation = new AppActivation({
            logger: createLogger('AppActivation'),
            entryFor: itemId => trayManager?.entry(itemId) ?? null,
            activateItem: (itemId, x, y) => trayManager.activateItem(itemId, x, y),
            onClicked: () => {}, // phase 4: clear the app's notification count (FR-ACT-07)
        });
        this._tracker.add('app activation', () => activation.destroy());
        const binder = new TrayIconBinder({
            createIcon: ({itemId, index}) => {
                const icon = new TrayIcon({
                    logger: iconLogger, defaultIconTheme, itemId,
                    onClicked: actor => activation.click(itemId, actor),
                });
                placement.container.insert_child_at_index(icon.actor, index);
                return icon;
            },
            getOrder: () => trayManager?.entries().map(e => e.itemId) ?? [],
            logger: iconLogger,
        });
        // Released before the container, so every icon is destroyed explicitly.
        this._tracker.add('tray icons', () => binder.destroy());

        const identity = new ApplicationIdentityResolver({
            processInfo: new ProcessInfo({connection, logger: createLogger('AppIdentity')}),
            shellApps: createShellApps(),
            logger: createLogger('AppIdentity'),
        });
        this._tracker.add('identity cache', () => identity.clear());

        const itemLogger = createLogger('SNIItem');
        trayManager = new TrayManager({
            createItemProxy: ({busName, objectPath, onChanged}) => new StatusNotifierItemProxy({
                connection, busName, objectPath, onChanged, logger: itemLogger,
            }),
            identity,
            logger: createLogger('TrayManager'),
            onEntryAdded: entry => binder.entryAdded(entry),
            onEntryChanged: (entry, keys) => binder.entryChanged(entry, keys),
            onEntryRemoved: entry => binder.entryRemoved(entry),
        });
        this._tracker.add('tray manager', () => trayManager.destroy());

        // Added last: released first, so removals flow through the manager.
        const watcher = new StatusNotifierWatcher({
            connection,
            logger: createLogger('SNIWatcher'),
            onItemAdded: item => trayManager.itemAdded(item),
            onItemRemoved: item => trayManager.itemRemoved(item),
        });
        watcher.start();
        this._tracker.add('StatusNotifierWatcher', () => watcher.destroy());
    }
}
