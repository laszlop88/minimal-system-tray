// SPDX-License-Identifier: GPL-3.0-or-later
//
// Attention presentation rule (FR-ATT-01…04, FR-CNT-10). Pure JavaScript
// (ADR 0006): given an item's status, whether its attention icon is usable,
// and its count, decide which icon to draw and which badge to put in the
// icon's corner. src/ui/trayIcon.js does the drawing.
//
// One badge per icon. A numeric count (phase 4) wins over the red dot; the dot
// is only for NeedsAttention without a usable attention icon and without a
// count.

/** The attention dot's diameter as a fraction of the icon size. */
export const DOT_RATIO = 0.375;

export const BadgeKind = Object.freeze({
    NONE: 'none',
    DOT: 'dot',
    COUNT: 'count',
});

/**
 * @param {object} input input
 * @param {string} input.status SNI status: Active, Passive or NeedsAttention
 * @param {boolean} input.attentionIconUsable the attention icon resolves to
 *   something drawable (a themed name, a file or a pixmap, not the fallback)
 * @param {number} [input.count] numeric badge count; 0 or absent for none
 * @returns {{icon: 'normal'|'attention', badge: {kind: string, count?: number}}}
 *   what to draw
 */
export function attentionPresentation({status, attentionIconUsable, count = 0}) {
    const needsAttention = status === 'NeedsAttention';
    const icon = needsAttention && attentionIconUsable ? 'attention' : 'normal';
    const validCount = Number.isInteger(count) && count > 0 ? count : 0;

    let badge;
    if (validCount > 0)
        badge = {kind: BadgeKind.COUNT, count: validCount};
    else if (needsAttention && icon === 'normal')
        badge = {kind: BadgeKind.DOT};
    else
        badge = {kind: BadgeKind.NONE};
    return {icon, badge};
}

/**
 * Short name of a presentation for logs: `attention-icon`, `dot`, `count`
 * or `none`.
 *
 * @param {{icon: string, badge: {kind: string}}} presentation from attentionPresentation
 * @returns {string} indicator name
 */
export function indicatorName(presentation) {
    if (presentation.badge.kind !== BadgeKind.NONE)
        return presentation.badge.kind;
    return presentation.icon === 'attention' ? 'attention-icon' : 'none';
}
