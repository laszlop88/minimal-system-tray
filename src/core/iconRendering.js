// SPDX-License-Identifier: GPL-3.0-or-later
//
// Icon rendering decisions (FR-ICON-02, FR-ICON-05, FR-ICON-07, FR-ICON-09,
// NFR-PERF-02, ADR 0012). Pure JavaScript (ADR 0006): which source to draw
// for an icon, at what physical size, how to convert SNI pixel data, and
// whether anything changed since the last render. src/ui/trayIcon.js does the
// drawing.

import {pixmapEqual, selectPixmap} from './statusNotifierState.js';

/** Overlay icons are drawn at this fraction of the icon size. */
export const OVERLAY_RATIO = 0.5;

/**
 * Convert SNI pixel data (ARGB32, network byte order: A, R, G, B per pixel)
 * to RGBA bytes (R, G, B, A), non-premultiplied.
 *
 * @param {Uint8Array} data ARGB bytes, length a multiple of 4
 * @returns {Uint8Array} new RGBA buffer of the same length
 */
export function argb32ToRgba(data) {
    const out = new Uint8Array(data.length - data.length % 4);
    for (let i = 0; i < out.length; i += 4) {
        out[i] = data[i + 1];
        out[i + 1] = data[i + 2];
        out[i + 2] = data[i + 3];
        out[i + 3] = data[i];
    }
    return out;
}

/**
 * Size in physical pixels for an icon of `logicalSize` drawn at `scale`
 * (HiDPI and fractional scaling, FR-ICON-09). Rounds up so the image is never
 * upscaled; tolerates floating point noise (16 × 1.25 is 20, not 21).
 *
 * @param {number} logicalSize size in actor units
 * @param {number} scale resource scale of the actor (1, 1.25, 2, …)
 * @returns {number} physical size, at least 1
 */
export function physicalIconSize(logicalSize, scale) {
    const size = Number.isFinite(logicalSize) && logicalSize > 0 ? logicalSize : 1;
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    return Math.max(1, Math.ceil(Math.round(size * factor * 1000) / 1000));
}

/**
 * Decide what to draw for one SNI icon (`{name, pixmaps}` from the normalized
 * state). A name is used when it resolves; otherwise the best pixmap for the
 * physical size; otherwise the generic fallback (or nothing, for an icon that
 * was not provided at all, such as an absent overlay).
 *
 * @param {{name: string, pixmaps: object[]}} icon normalized icon
 * @param {number} physicalSize wanted size in physical pixels
 * @param {Function} resolveName (name) -> {kind: 'file', path} |
 *   {kind: 'themed', name} | null
 * @returns {object} source: {kind: 'file', path} | {kind: 'themed', name} |
 *   {kind: 'pixmap', pixmap} | {kind: 'fallback', reason} | {kind: 'none'}
 */
export function chooseIconSource(icon, physicalSize, resolveName) {
    const name = icon?.name ?? '';
    const pixmaps = icon?.pixmaps ?? [];
    if (name !== '') {
        const resolved = resolveName(name);
        if (resolved)
            return resolved;
    }
    const pixmap = selectPixmap(pixmaps, physicalSize);
    if (pixmap)
        return {kind: 'pixmap', pixmap};
    if (name !== '')
        return {kind: 'fallback', reason: 'icon name not found'};
    return {kind: 'none'};
}

/**
 * Whether two sources draw the same thing, so an unchanged icon is not
 * decoded or uploaded again (NFR-PERF-02).
 *
 * @param {object|null} a source from chooseIconSource
 * @param {object|null} b source from chooseIconSource
 * @returns {boolean} true when equivalent
 */
export function sameIconSource(a, b) {
    if (!a || !b || a.kind !== b.kind)
        return false;
    switch (a.kind) {
    case 'file': return a.path === b.path;
    case 'themed': return a.name === b.name;
    case 'pixmap': return pixmapEqual(a.pixmap, b.pixmap);
    default: return true;
    }
}
