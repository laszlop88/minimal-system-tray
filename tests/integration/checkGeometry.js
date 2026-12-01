// SPDX-License-Identifier: GPL-3.0-or-later
//
// Checks the tray geometry reported by the test helper's TrayGeometry()
// (T-025, T-027; FR-ICON-09 … FR-ICON-11, FR-ATT-03, FR-NDOT-05).
//
//   node tests/integration/checkGeometry.js '<gdbus reply>' [pixmapSizes]
//
// pixmapSizes (e.g. 16,32,64) are the sizes the second icon offers; it must
// draw the smallest one covering icon size x resource scale (Mutter's
// resource scale is whole: 2 at a fractional 1.25), else the largest.
//
// Prints "ok …" or the list of problems. All sizes are logical pixels.
// Runs under Node (not GJS).

/* global process */

const [raw, pixmapSizes] = process.argv.slice(2);
const g = JSON.parse(raw.slice(raw.indexOf("'") + 1, raw.lastIndexOf("'")));
const near = (a, b, tolerance = 0.6) => Math.abs(a - b) <= tolerance;
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5;
const overlap = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 &&
    a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

const problems = [];
if (g.icons.length !== 2)
    problems.push(`expected 2 icons, got ${g.icons.length}`);
if (g.containerIndex + 1 !== g.quickSettingsIndex)
    problems.push('tray not directly before Quick Settings');

for (const [n, icon] of g.icons.entries()) {
    if (/panel-button/.test(icon.styleClasses))
        problems.push(`icon ${n} uses the panel-button frame`);
    if (!near(icon.width, icon.height))
        problems.push(`icon ${n} pill not round: ${icon.width}x${icon.height}`);
    if (!near(icon.width, icon.iconSize + 10))
        problems.push(`icon ${n} pill ${icon.width} != icon ${icon.iconSize} + 2 x 5 px`);
    if (icon.height > g.panelHeight + 0.5)
        problems.push(`icon ${n} pill taller than the panel (${icon.height} > ${g.panelHeight})`);
    for (const layer of icon.layers) {
        if (!inside(layer, icon))
            problems.push(`icon ${n} ${layer.kind} leaves the pill`);
    }
    // Layers in paint order; main is the largest icon layer, overlay the other.
    const dot = icon.layers.find(l => l.kind === 'dot');
    const others = icon.layers.filter(l => l.kind !== 'dot');
    const main = others.reduce((a, b) => (b.width > (a?.width ?? -1) ? b : a), null);
    const overlay = others.find(l => l !== main);
    const order = layer => icon.layers.indexOf(layer);
    if (overlay && order(overlay) < order(main))
        problems.push(`icon ${n} overlay painted below the main icon`);
    if (dot && icon.layers.at(-1) !== dot)
        problems.push(`icon ${n} dot not painted on top`);
    if (overlay && main && !(near(overlay.x + overlay.width, main.x + main.width, 1) &&
        near(overlay.y + overlay.height, main.y + main.height, 1)))
        problems.push(`icon ${n} overlay not in the icon's bottom-right corner`);
    if (dot) {
        if (main && !(near(dot.x + dot.width, main.x + main.width, 1) && near(dot.y, main.y, 1)))
            problems.push(`icon ${n} dot not in the icon's top-right corner`);
        if (overlay && overlap(dot, overlay))
            problems.push(`icon ${n} dot overlaps the overlay`);
    }
}
if (g.icons.length === 2) {
    const gap = g.icons[1].x - (g.icons[0].x + g.icons[0].width);
    if (!near(gap, 2))
        problems.push(`gap between pills is ${gap}, expected 2`);
}
if (pixmapSizes && g.icons[1]) {
    const sizes = pixmapSizes.split(',').map(Number).sort((a, b) => a - b);
    const physical = Math.ceil(g.icons[1].iconSize * g.icons[1].resourceScale);
    const expected = sizes.find(s => s >= physical) ?? sizes.at(-1);
    if (g.icons[1].pixmapSize !== expected) {
        problems.push(`pixmap ${g.icons[1].pixmapSize}, expected ${expected} for ${physical} physical px ` +
            `(resource scale ${g.icons[1].resourceScale})`);
    }
}

const first = g.icons[0];
console.log(problems.length > 0
    ? problems.join('; ')
    : `ok scale=${g.scale} resource=${first.resourceScale} pill=${first.width} icon=${first.iconSize} ` +
      `panel=${g.panelHeight} pixmap=${g.icons[1]?.pixmapSize}`);
