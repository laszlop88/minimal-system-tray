// SPDX-License-Identifier: GPL-3.0-or-later
//
// One tray icon in the panel (FR-ICON-01…05, FR-ICON-07…09, FR-ATT-01…04,
// NFR-PERF-02, ADR 0012).
//
//   St.Button .minimal-system-tray-icon        (round pill, hover; primary click)
//   └─ St.Widget .minimal-system-tray-icon-stack, BinLayout   (icon-size)
//      ├─ main:    St.Icon (theme name / file)  or  St.Widget + St.ImageContent (pixmap)
//      ├─ overlay: same, bottom-right, OVERLAY_RATIO of the icon size
//      └─ badge:   St.Widget .minimal-system-tray-attention-dot, top-right,
//                  DOT_RATIO of the icon size (one dot per icon)
//
// On NeedsAttention the attention icon replaces the main icon when it resolves;
// otherwise the normal icon gets the dot. An unseen notification (FR-NDOT)
// also shows the dot (core/attentionIndicator.js). Each change of indicator
// is logged at INFO.
//
// stylesheet.css gives the pill and the icon size (FR-ICON-10 … FR-ICON-12):
// 1.25 × the theme's panel status-icon size, in em, so it follows the theme's
// font size and text scaling; nothing is hardcoded here. The theme's generic
// `.panel-button` frame is deliberately not used. Names are looked up first in a private St.IconTheme searching only
// the item's IconThemePath, then in the default theme; an absolute path is used
// as a file. Pixmaps are converted to RGBA and uploaded to an St.ImageContent
// we own, so they never enter the shared texture cache. Work happens only when
// the chosen source, size or scale changed.
//
// The St.ImageContent.set_bytes() signature (Cogl context first) is GNOME
// Shell 51 API; it is used only here (ADR 0012).

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {
    OVERLAY_RATIO,
    argb32ToRgba,
    chooseIconSource,
    physicalIconSize,
    sameIconSource,
} from '../core/iconRendering.js';
import {
    BadgeKind,
    DOT_RATIO,
    attentionPresentation,
    indicatorName,
} from '../core/attentionIndicator.js';

export const FALLBACK_ICON_NAME = 'image-missing';
const DEFAULT_ICON_SIZE = 16; // only if the theme defines no icon-size

const NO_ICON = Object.freeze({name: '', pixmaps: []});

export class TrayIcon {
    /**
     * @param {object} options options
     * @param {object} options.logger logger (category TrayIcon)
     * @param {St.IconTheme} options.defaultIconTheme shared default theme
     * @param {string} [options.itemId] for logs only
     * @param {Function} [options.onClicked] (actor) on a primary click
     */
    constructor({logger, defaultIconTheme, itemId = '', onClicked}) {
        this._log = logger;
        this._defaultTheme = defaultIconTheme;
        this._itemId = itemId;

        this._icons = null; // set by setIcons(); nothing is drawn before
        this._pathTheme = null; // {path, theme}
        this._layers = {
            main: {actor: null, source: null, size: 0, scale: 0},
            overlay: {actor: null, source: null, size: 0, scale: 0},
        };
        this._badge = {actor: null, kind: BadgeKind.NONE, size: 0};
        this._indicator = 'none:';
        this._iconSize = 0;
        this._scale = 0;

        this._stack = new St.Widget({
            style_class: 'minimal-system-tray-icon-stack',
            layout_manager: new Clutter.BinLayout(),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor = new St.Button({
            style_class: 'minimal-system-tray-icon',
            button_mask: St.ButtonMask.PRIMARY,
            reactive: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._stack,
        });
        // St.Button ends its own press grab before emitting `clicked`.
        if (onClicked) {
            this.actor.connect('clicked', () => {
                try {
                    onClicked(this.actor);
                } catch (error) {
                    this._log.error('click handler failed', {operation: 'click', itemId: this._itemId, error});
                }
            });
        }

        // The theme node (icon-size) and resource scale are known only once
        // the actor is on stage; both can change later (text scaling, moving
        // to a monitor with another scale).
        this._stack.connect('style-changed', () => this._render());
        this._stack.connect('resource-scale-changed', () => this._render());
        this.actor.connect('destroy', () => this._onDestroy());
    }

    /**
     * Set what to draw. Cheap when nothing changed.
     *
     * @param {object} icons icons
     * @param {{name: string, pixmaps: object[]}} icons.icon main icon
     * @param {{name: string, pixmaps: object[]}} [icons.attentionIcon] attention icon
     * @param {{name: string, pixmaps: object[]}} [icons.overlayIcon] overlay
     * @param {string} [icons.iconThemePath] the item's IconThemePath
     * @param {string} [icons.status] SNI status
     * @param {boolean} [icons.notificationDot] unseen notification (FR-NDOT)
     */
    setIcons({
        icon, attentionIcon = NO_ICON, overlayIcon = NO_ICON, iconThemePath = '', status = 'Active',
        notificationDot = false,
    }) {
        this._icons = {
            icon: icon ?? NO_ICON,
            attentionIcon: attentionIcon ?? NO_ICON,
            overlayIcon: overlayIcon ?? NO_ICON,
            iconThemePath,
            status,
            notificationDot,
        };
        this._render();
    }

    destroy() {
        this.actor?.destroy();
    }

    // --- internals -------------------------------------------------------------------

    _onDestroy() {
        this.actor = null;
        this._stack = null;
        this._layers.main.actor = null;
        this._layers.overlay.actor = null;
        this._badge.actor = null;
        this._pathTheme = null;
    }

    _render() {
        if (!this._icons || !this._stack?.get_stage())
            return; // rendered on the first style-changed once on stage
        try {
            this._measure();
            const scale = this._scale;
            const mainSize = this._iconSize;
            const overlaySize = Math.max(1, Math.round(mainSize * OVERLAY_RATIO));

            const presentation = this._present(mainSize, scale);
            let main = presentation.icon === 'attention'
                ? presentation.attentionSource
                : this._chooseSource(this._icons.icon, mainSize, scale);
            if (main.kind === 'none')
                main = {kind: 'fallback', reason: 'no icon provided'};
            if (main.kind === 'fallback' && !sameIconSource(this._layers.main.source, main))
                this._log.warn('no usable icon; showing the fallback', {itemId: this._itemId, reason: main.reason});
            this._updateLayer(this._layers.main, main, mainSize, scale, false);

            const overlay = this._chooseSource(this._icons.overlayIcon, overlaySize, scale);
            this._updateLayer(this._layers.overlay, overlay.kind === 'fallback' ? {kind: 'none'} : overlay,
                overlaySize, scale, true);

            this._updateBadge(presentation.badge, mainSize);
            this._restack();
            this._logIndicator(presentation);
        } catch (error) {
            this._log.error('failed to render icon', {operation: 'render', itemId: this._itemId, error});
            this._showFallbackAfterError();
        }
    }

    /** Decide attention icon vs normal icon, and the badge (FR-ATT-01…03). */
    _present(size, scale) {
        const {status, attentionIcon, notificationDot} = this._icons;
        let attentionSource = null;
        if (status === 'NeedsAttention')
            attentionSource = this._chooseSource(attentionIcon, size, scale);
        const attentionIconUsable = attentionSource !== null &&
            attentionSource.kind !== 'none' && attentionSource.kind !== 'fallback';
        return {...attentionPresentation({status, attentionIconUsable, notificationDot}), attentionSource};
    }

    _updateBadge(badge, iconSize) {
        const kind = badge.kind;
        const size = Math.max(2, Math.round(iconSize * DOT_RATIO));
        const current = this._badge;
        if (current.kind !== kind) {
            current.actor?.destroy();
            current.actor = null;
            current.kind = kind;
            current.size = 0;
            if (kind === BadgeKind.DOT) {
                current.actor = new St.Widget({
                    style_class: 'minimal-system-tray-attention-dot',
                    x_align: Clutter.ActorAlign.END,
                    y_align: Clutter.ActorAlign.START,
                    // Clutter applies a child's alignment in a BinLayout only
                    // when it expands; without it the dot is centred.
                    x_expand: true,
                    y_expand: true,
                });
                this._stack.add_child(current.actor);
            }
        }
        if (current.actor) {
            if (current.size !== size) {
                current.actor.set_size(size, size);
                current.size = size;
            }
        }
    }

    /**
     * Keep the paint order main < overlay < dot. A layer recreated later
     * (new source, size or scale) is appended on top, which would otherwise
     * hide the overlay behind a re-rendered main icon.
     */
    _restack() {
        const main = this._layers.main.actor;
        const overlay = this._layers.overlay.actor;
        if (main)
            this._stack.set_child_below_sibling(main, null);
        if (overlay)
            this._stack.set_child_above_sibling(overlay, main);
        if (this._badge.actor)
            this._stack.set_child_above_sibling(this._badge.actor, null);
    }

    _logIndicator(presentation) {
        const indicator = indicatorName(presentation);
        const reasons = presentation.badge.reasons.join(',') || undefined;
        const key = `${indicator}:${reasons ?? ''}`;
        if (key === this._indicator)
            return;
        this._indicator = key;
        this._log.info('attention indicator changed', {
            itemId: this._itemId, status: this._icons.status, indicator, dotReasons: reasons,
        });
    }

    /** Read the theme icon size (actor units) and the resource scale. */
    _measure() {
        const node = this._stack.get_theme_node();
        const themed = node.get_length('icon-size');
        if (themed > 0) {
            this._iconSize = Math.round(themed);
        } else {
            const scaleFactor = St.ThemeContext.get_for_stage(this._stack.get_stage()).scale_factor;
            this._iconSize = DEFAULT_ICON_SIZE * scaleFactor;
        }
        this._scale = this._stack.get_resource_scale();
    }

    _chooseSource(icon, size, scale) {
        return chooseIconSource(icon, physicalIconSize(size, scale), name => this._resolveName(name, size, scale));
    }

    /** @returns {object|null} {kind: 'file', path} | {kind: 'themed', name} | null */
    _resolveName(name, size, scale) {
        if (name.startsWith('/'))
            return GLib.file_test(name, GLib.FileTest.IS_REGULAR) ? {kind: 'file', path: name} : null;

        const path = this._icons.iconThemePath;
        if (path !== '') {
            const info = this._themeForPath(path).lookup_icon_for_scale(
                name, Math.round(size), Math.max(1, Math.ceil(scale)), 0);
            const filename = info?.get_filename();
            if (filename)
                return {kind: 'file', path: filename};
        }
        return this._defaultTheme.has_icon(name) ? {kind: 'themed', name} : null;
    }

    _themeForPath(path) {
        if (this._pathTheme?.path !== path) {
            const theme = new St.IconTheme();
            theme.set_search_path([path]);
            this._pathTheme = {path, theme};
        }
        return this._pathTheme.theme;
    }

    _updateLayer(layer, source, size, scale, isOverlay) {
        const sizeChanged = layer.size !== size || layer.scale !== scale;
        if (sameIconSource(layer.source, source) && !(sizeChanged && source.kind === 'pixmap')) {
            if (sizeChanged && layer.actor)
                this._applySize(layer, size);
            layer.size = size;
            layer.scale = scale;
            return;
        }

        layer.actor?.destroy();
        layer.actor = source.kind === 'none' ? null : this._createActor(source, size, scale, isOverlay);
        layer.source = source;
        layer.size = size;
        layer.scale = scale;
        if (layer.actor)
            this._stack.add_child(layer.actor);
        this._log.debug(() => `icon ${this._itemId} ${isOverlay ? 'overlay' : 'main'} -> ${source.kind} at ${size}x${scale}`);
    }

    _createActor(source, size, scale, isOverlay) {
        const align = isOverlay ? Clutter.ActorAlign.END : Clutter.ActorAlign.CENTER;
        if (source.kind === 'pixmap')
            return this._createPixmapActor(source.pixmap, size, scale, align);

        let gicon;
        if (source.kind === 'file')
            gicon = Gio.FileIcon.new(Gio.File.new_for_path(source.path));
        else if (source.kind === 'themed')
            gicon = Gio.ThemedIcon.new(source.name);
        else
            gicon = Gio.ThemedIcon.new(FALLBACK_ICON_NAME);
        return new St.Icon({
            gicon,
            fallback_icon_name: FALLBACK_ICON_NAME,
            icon_size: this._unscaled(size),
            x_align: align,
            y_align: align,
            x_expand: true, // see the dot: alignment needs expand
            y_expand: true,
        });
    }

    _createPixmapActor(pixmap, size, scale, align) {
        const rgba = argb32ToRgba(pixmap.data);
        const content = St.ImageContent.new_with_preferred_size(pixmap.width, pixmap.height);
        const cogl = this._stack.get_context().get_backend().get_cogl_context();
        content.set_bytes(cogl, new GLib.Bytes(rgba), Cogl.PixelFormat.RGBA_8888,
            pixmap.width, pixmap.height, pixmap.width * 4);

        const actor = new St.Widget({
            content,
            content_gravity: Clutter.ContentGravity.RESIZE_ASPECT,
            x_align: align,
            y_align: align,
            x_expand: true, // see the dot: alignment needs expand
            y_expand: true,
        });
        actor.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);
        actor.set_size(size, size);
        this._log.debug(() => `icon ${this._itemId} pixmap ${pixmap.width}x${pixmap.height} for ${physicalIconSize(size, scale)}px`);
        return actor;
    }

    _applySize(layer, size) {
        if (layer.actor instanceof St.Icon)
            layer.actor.icon_size = this._unscaled(size);
        else
            layer.actor.set_size(size, size);
    }

    /** St.Icon's icon-size is in unscaled pixels; St multiplies by the theme scale factor. */
    _unscaled(size) {
        const scaleFactor = St.ThemeContext.get_for_stage(this._stack.get_stage()).scale_factor;
        return Math.max(1, Math.round(size / scaleFactor));
    }

    _showFallbackAfterError() {
        try {
            for (const layer of Object.values(this._layers)) {
                layer.actor?.destroy();
                layer.actor = null;
                layer.source = null;
            }
            const main = this._layers.main;
            main.actor = new St.Icon({
                icon_name: FALLBACK_ICON_NAME,
                icon_size: this._iconSize > 0 ? this._unscaled(this._iconSize) : DEFAULT_ICON_SIZE,
            });
            main.source = {kind: 'fallback'};
            this._stack.add_child(main.actor);
        } catch (error) {
            this._log.error('failed to show the fallback icon', {operation: 'render', itemId: this._itemId, error});
        }
    }
}
