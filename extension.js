// SPDX-License-Identifier: GPL-3.0-or-later
//
// Extension lifecycle entry point.
//
// Skeleton only: enable/disable are wired to the logger. The resource-tracking
// lifecycle is ticket T-004; tray functionality arrives in later phases.

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {createLogger} from './logger.js';

const log = createLogger('Extension');

export default class MinimalSystemTrayExtension extends Extension {
    enable() {
        log.info(`enabled (version ${this.metadata['version-name'] ?? 'unknown'})`);
    }

    disable() {
        log.info('disabled');
    }
}
