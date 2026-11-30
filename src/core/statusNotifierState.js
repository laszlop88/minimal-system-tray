// SPDX-License-Identifier: GPL-3.0-or-later
//
// Normalization of StatusNotifierItem properties (FR-ICON-02…06, FR-ATT-01,
// NFR-REL-03). Pure JavaScript (ADR 0006).
//
// Input: the recursively unpacked `a{sv}` from Properties.GetAll (byte arrays
// are Uint8Array, tuples are arrays). Output: one plain state object per
// item, plus a list of problems for the caller to log. Malformed or missing
// values never throw; they fall back to safe defaults.

export const STATUSES = Object.freeze(['Active', 'Passive', 'NeedsAttention']);

/** Properties to refresh for each SNI change signal. */
export const SIGNAL_PROPERTIES = Object.freeze({
    NewTitle: ['Title'],
    NewIcon: ['IconName', 'IconPixmap'],
    NewAttentionIcon: ['AttentionIconName', 'AttentionIconPixmap', 'AttentionMovieName'],
    NewOverlayIcon: ['OverlayIconName', 'OverlayIconPixmap'],
    NewToolTip: ['ToolTip'],
    NewStatus: ['Status'],
    NewIconThemePath: ['IconThemePath'],
    NewMenu: ['Menu'],
});

const NO_MENU = '/NO_DBUSMENU';
const MAX_PIXMAP_SIDE = 1024;

function isString(v) {
    return typeof v === 'string';
}

/**
 * Validate one `(iiay)` pixmap entry.
 *
 * @returns {{width: number, height: number, data: Uint8Array}|null} pixmap
 *   or null when malformed
 */
function normalizePixmap(entry) {
    if (!Array.isArray(entry) || entry.length !== 3)
        return null;
    const [width, height, data] = entry;
    if (!Number.isInteger(width) || !Number.isInteger(height))
        return null;
    if (width <= 0 || height <= 0 || width > MAX_PIXMAP_SIDE || height > MAX_PIXMAP_SIDE)
        return null;
    if (!(data instanceof Uint8Array) || data.length !== width * height * 4)
        return null;
    return {width, height, data};
}

/**
 * @returns {{list: object[], dropped: number}} valid pixmaps (sorted by
 *   width ascending) and the number of malformed entries
 */
function normalizePixmaps(value) {
    if (value === undefined)
        return {list: [], dropped: 0};
    if (!Array.isArray(value))
        return {list: [], dropped: 1};
    const list = [];
    let dropped = 0;
    for (const entry of value) {
        const pixmap = normalizePixmap(entry);
        if (pixmap)
            list.push(pixmap);
        else
            dropped++;
    }
    list.sort((a, b) => a.width - b.width || a.height - b.height);
    return {list, dropped};
}

/**
 * Pick the pixmap best suited for `size` (logical size × scale): the smallest
 * one at least that large, otherwise the largest available.
 *
 * @param {object[]} pixmaps normalized pixmaps (sorted ascending)
 * @param {number} size wanted size in physical pixels
 * @returns {object|null} chosen pixmap
 */
export function selectPixmap(pixmaps, size) {
    if (!pixmaps || pixmaps.length === 0)
        return null;
    return pixmaps.find(p => Math.max(p.width, p.height) >= size) ?? pixmaps[pixmaps.length - 1];
}

/**
 * Normalize raw SNI properties.
 *
 * @param {object} raw property name -> unpacked value
 * @returns {{state: object, problems: string[]}} normalized state and
 *   non-sensitive descriptions of anything that had to be corrected
 */
export function normalizeProperties(raw) {
    const props = raw && typeof raw === 'object' ? raw : {};
    const problems = [];

    const str = (name, fallback = '') => {
        const v = props[name];
        if (v === undefined)
            return fallback;
        if (!isString(v)) {
            problems.push(`${name} has wrong type ${typeof v}`);
            return fallback;
        }
        return v;
    };
    const pixmaps = name => {
        const {list, dropped} = normalizePixmaps(props[name]);
        if (dropped > 0)
            problems.push(`${name}: dropped ${dropped} malformed pixmap(s)`);
        return list;
    };

    let status = str('Status', 'Active');
    if (!STATUSES.includes(status)) {
        problems.push(`Status has unknown value ${JSON.stringify(status.slice(0, 32))}`);
        status = 'Active';
    }

    let windowId = props.WindowId ?? 0;
    if (!Number.isInteger(windowId)) {
        problems.push('WindowId has wrong type');
        windowId = 0;
    }

    let itemIsMenu = props.ItemIsMenu ?? false;
    if (typeof itemIsMenu !== 'boolean') {
        problems.push('ItemIsMenu has wrong type');
        itemIsMenu = false;
    }

    let toolTip = {iconName: '', pixmaps: [], title: '', description: ''};
    if (props.ToolTip !== undefined) {
        const t = props.ToolTip;
        if (Array.isArray(t) && t.length === 4 && isString(t[0]) && isString(t[2]) && isString(t[3])) {
            toolTip = {
                iconName: t[0],
                pixmaps: normalizePixmaps(t[1]).list,
                title: t[2],
                description: t[3],
            };
        } else {
            problems.push('ToolTip is malformed');
        }
    }

    const menu = str('Menu', NO_MENU);

    const state = {
        id: str('Id'),
        category: str('Category', 'ApplicationStatus'),
        title: str('Title'),
        status,
        windowId,
        iconThemePath: str('IconThemePath'),
        icon: {name: str('IconName'), pixmaps: pixmaps('IconPixmap')},
        attentionIcon: {name: str('AttentionIconName'), pixmaps: pixmaps('AttentionIconPixmap')},
        attentionMovieName: str('AttentionMovieName'),
        overlayIcon: {name: str('OverlayIconName'), pixmaps: pixmaps('OverlayIconPixmap')},
        toolTip,
        itemIsMenu,
        menu: menu === '' || menu === '/' ? NO_MENU : menu,
    };

    if (state.icon.name === '' && state.icon.pixmaps.length === 0)
        problems.push('item has no icon (neither IconName nor IconPixmap)');

    return {state, problems};
}

/**
 * @param {object} p normalized pixmap
 * @param {object} q normalized pixmap
 * @returns {boolean} whether both have the same size and pixels
 */
export function pixmapEqual(p, q) {
    if (p === q)
        return true;
    if (p.width !== q.width || p.height !== q.height || p.data.length !== q.data.length)
        return false;
    for (let j = 0; j < p.data.length; j++) {
        if (p.data[j] !== q.data[j])
            return false;
    }
    return true;
}

function pixmapsEqual(a, b) {
    return a.length === b.length && a.every((p, i) => pixmapEqual(p, b[i]));
}

function iconEqual(a, b) {
    return a.name === b.name && pixmapsEqual(a.pixmaps, b.pixmaps);
}

/**
 * Top-level state keys whose value differs between `before` and `after`, so
 * consumers only update what changed (NFR-PERF-02).
 *
 * @returns {string[]} changed keys
 */
export function changedKeys(before, after) {
    if (!before)
        return Object.keys(after);
    const changed = [];
    for (const key of Object.keys(after)) {
        const a = before[key];
        const b = after[key];
        let same;
        if (key === 'icon' || key === 'attentionIcon' || key === 'overlayIcon')
            same = iconEqual(a, b);
        else if (key === 'toolTip')
            same = a.iconName === b.iconName && a.title === b.title &&
                a.description === b.description && pixmapsEqual(a.pixmaps, b.pixmaps);
        else
            same = a === b;
        if (!same)
            changed.push(key);
    }
    return changed;
}
