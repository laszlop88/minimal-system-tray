// SPDX-License-Identifier: GPL-3.0-or-later
//
// Extension lifecycle entry point and composition root (ADR 0006).
//
// Skeleton: wires the logger. The resource-tracking lifecycle is ticket T-004;
// tray functionality arrives in later phases.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {configureLogging, createLogger, resetLogging} from './logger.js';

export default class MinimalSystemTrayExtension extends Extension {
    enable() {
        configureLogging({resolveErrorDomain: quark => GLib.quark_to_string(quark)});
        this._log = createLogger('Extension');
        this._log.info('enabled', {version: this.metadata['version-name'] ?? 'unknown'});
    }

    disable() {
        this._log?.info('disabled');
        this._log = null;
        resetLogging();
    }
}
