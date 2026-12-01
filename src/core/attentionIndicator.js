// SPDX-License-Identifier: GPL-3.0-or-later
//
// Presentation rule for an icon's attention state and notification dot
// (FR-ATT-01…04, FR-NDOT-05). Pure JavaScript (ADR 0006): given an item's
// status, whether its attention icon is usable, and whether its application
// has an unseen notification, decide which icon to draw and whether to put
// the red dot in the icon's corner. src/ui/trayIcon.js does the drawing.
//
// One dot per icon at most. It is shown for NeedsAttention without a usable
// attention icon (FR-ATT-03), or for an unseen notification (FR-NDOT-01),
// whatever icon is drawn.

/** The dot's diameter as a fraction of the icon size. */
export const DOT_RATIO = 0.375;

export const BadgeKind = Object.freeze({
    NONE: 'none',
    DOT: 'dot',
});

/**
 * @param {object} input input
 * @param {string} input.status SNI status: Active, Passive or NeedsAttention
 * @param {boolean} input.attentionIconUsable the attention icon resolves to
 *   something drawable (a themed name, a file or a pixmap, not the fallback)
 * @param {boolean} [input.notificationDot] the application has an unseen
 *   notification (FR-NDOT)
 * @returns {{icon: 'normal'|'attention', badge: {kind: string, reasons: string[]}}}
 *   what to draw; `reasons` lists why a dot is shown (`attention`,
 *   `notification`)
 */
export function attentionPresentation({status, attentionIconUsable, notificationDot = false}) {
    const needsAttention = status === 'NeedsAttention';
    const icon = needsAttention && attentionIconUsable ? 'attention' : 'normal';

    const reasons = [];
    if (needsAttention && icon === 'normal')
        reasons.push('attention');
    if (notificationDot === true)
        reasons.push('notification');
    const badge = {kind: reasons.length > 0 ? BadgeKind.DOT : BadgeKind.NONE, reasons};
    return {icon, badge};
}

/**
 * Short name of a presentation for logs: `attention-icon`, `dot`,
 * `attention-icon+dot` or `none`.
 *
 * @param {{icon: string, badge: {kind: string}}} presentation from attentionPresentation
 * @returns {string} indicator name
 */
export function indicatorName(presentation) {
    const parts = [];
    if (presentation.icon === 'attention')
        parts.push('attention-icon');
    if (presentation.badge.kind !== BadgeKind.NONE)
        parts.push(presentation.badge.kind);
    return parts.length > 0 ? parts.join('+') : 'none';
}
