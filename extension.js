// SPDX-License-Identifier: GPL-3.0-or-later
//
// Extension lifecycle entry point and composition root (ADR 0006).
//
// enable() wires real implementations together and registers every resource
// with one CleanupTracker; disable() releases them all in reverse order
// (FR-LIFE-02/03). Tray functionality is added in later phases.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {configureLogging, createLogger, resetLogging} from './logger.js';
import {CleanupTracker} from './src/core/cleanupTracker.js';

export default class MinimalSystemTrayExtension extends Extension {
    enable() {
        configureLogging({resolveErrorDomain: quark => GLib.quark_to_string(quark)});
        this._log = createLogger('Extension');
        this._tracker = new CleanupTracker({logger: this._log});

        // Registered first so it is released last.
        this._tracker.add('logging configuration', () => resetLogging());

        this._log.info('enabled', {version: this.metadata['version-name'] ?? 'unknown'});
    }

    disable() {
        this._log?.info('disabling', {resources: this._tracker?.size ?? 0});
        this._tracker?.disposeAll();
        this._tracker = null;
        this._log = null;
    }
}
