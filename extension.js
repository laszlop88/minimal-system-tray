// SPDX-License-Identifier: GPL-3.0-or-later
//
// Extension lifecycle entry point and composition root (ADR 0006).
//
// enable() wires real implementations together and registers every resource
// with one CleanupTracker; disable() releases them all in reverse order
// (FR-LIFE-02/03).
//
//   StatusNotifierWatcher ──items──▶ TrayManager ──entries──▶ panel container (ADR 0011)
//                                      │  ├─ StatusNotifierItemProxy per item
//                                      │  └─ ApplicationIdentityResolver
//                                      │        ├─ ProcessInfo (/proc, bus PIDs)
//                                      │        └─ Shell app lookups

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {configureLogging, createLogger, resetLogging} from './logger.js';
import {ApplicationIdentityResolver} from './src/core/applicationIdentity.js';
import {CleanupTracker} from './src/core/cleanupTracker.js';
import {TrayManager} from './src/core/trayManager.js';
import {StatusNotifierItemProxy} from './src/dbus/statusNotifierItem.js';
import {StatusNotifierWatcher} from './src/dbus/statusNotifierWatcher.js';
import {ProcessInfo} from './src/system/processInfo.js';
import {PanelPlacement} from './src/ui/panelPlacement.js';
import {createShellApps} from './src/ui/shellApps.js';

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

        const identity = new ApplicationIdentityResolver({
            processInfo: new ProcessInfo({connection, logger: createLogger('AppIdentity')}),
            shellApps: createShellApps(),
            logger: createLogger('AppIdentity'),
        });
        this._tracker.add('identity cache', () => identity.clear());

        const itemLogger = createLogger('SNIItem');
        const trayManager = new TrayManager({
            createItemProxy: ({busName, objectPath, onChanged}) => new StatusNotifierItemProxy({
                connection, busName, objectPath, onChanged, logger: itemLogger,
            }),
            identity,
            logger: createLogger('TrayManager'),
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
