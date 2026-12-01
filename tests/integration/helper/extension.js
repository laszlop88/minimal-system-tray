// SPDX-License-Identifier: GPL-3.0-or-later
//
// Integration-test helper extension (T-019). Installed only into the
// temporary data directory of `make test-integration`; never shipped or
// installed in a real session.
//
// Exposes org.example.MstTestHelper on the (private) session bus so the test
// script can drive the shell without unsafe mode:
//   ClickTrayIcon(i index) -> b    emit `clicked` on the index-th tray icon
//   MoveAppToWorkspace(s desktopFile, i index) -> b
//                                  move the app's windows to workspace
//                                  `index`, then activate workspace 0
//   State(s desktopFile) -> s      JSON: activeWorkspace, overview, focusApp,
//                                  windows, onActiveWorkspace
//   TrayGeometry() -> s            JSON: panel height, scale, container and
//                                  Quick Settings indices, icon boxes (logical px)
//   ScreenshotTray(s path) -> b    PNG of the panel's right part
//   SetIconState(i index, s state) -> b
//                                  force `normal`, `hover` or `active` on an icon
//   SetColorScheme(s scheme) -> s  set org.gnome.desktop.interface color-scheme
//                                  (in-memory settings) and return the Shell's
//                                  style variant
//   SetOverview(b visible) -> b    show or hide the overview; returns the
//                                  panel's :overview state once settled
//   LeakProbe() -> s               JSON: actors with a minimal-system-tray
//                                  style class anywhere on stage; handler counts
//                                  on the Shell objects the extension connects
//                                  to; whether the watcher name is owned; the
//                                  Shell connection's D-Bus match rules
//
// It reaches into the panel and Shell internals freely; that is acceptable
// for a test helper and is why it lives outside the extension.

/* global global */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const BUS_NAME = 'org.example.MstTestHelper';
const OBJECT_PATH = '/org/example/MstTestHelper';
const IFACE = `<node><interface name="org.example.MstTestHelper">
  <method name="ClickTrayIcon"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
  <method name="MoveAppToWorkspace"><arg type="s" direction="in"/><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
  <method name="State"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
  <method name="TrayGeometry"><arg type="s" direction="out"/></method>
  <method name="ScreenshotTray"><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
  <method name="SetIconState"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
  <method name="LeakProbe"><arg type="s" direction="out"/></method>
  <method name="SetOverview"><arg type="b" direction="in"/><arg type="b" direction="out"/></method>
  <method name="SetColorScheme"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
</interface></node>`;

function trayContainer() {
    return Main.panel._rightBox.get_children()
        .find(a => a.has_style_class_name?.('minimal-system-tray')) ?? null;
}

function trayIcons() {
    return trayContainer()?.get_children() ?? [];
}

/** Number of handlers connected to `signal` (with optional detail) on `obj`. */
function handlerCount(obj, signal, detail) {
    const match = {signalId: signal};
    if (detail)
        match.detail = detail;
    const count = GObject.signal_handlers_block_matched(obj, match);
    GObject.signal_handlers_unblock_matched(obj, match);
    return count;
}

/** Actors on stage whose style class mentions minimal-system-tray. */
function trayActorCount(actor = global.stage) {
    let count = actor.get_style_class_name?.()?.includes('minimal-system-tray') ? 1 : 0;
    for (const child of actor.get_children())
        count += trayActorCount(child);
    return count;
}

function busCall(method, args, type) {
    return Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
        method.startsWith('Debug') ? 'org.freedesktop.DBus.Debug.Stats' : 'org.freedesktop.DBus',
        method.replace(/^Debug\./, ''), args, new GLib.VariantType(type), Gio.DBusCallFlags.NONE, 2000, null)
        .deepUnpack();
}

/** Width of the drawn pixmap (St.ImageContent) of an icon's main layer, or 0. */
function pixmapSize(icon) {
    for (const layer of icon.get_child().get_children()) {
        const content = layer.get_content?.();
        if (content instanceof St.ImageContent)
            return content.get_preferred_size()[1];
    }
    return 0;
}

/** Transformed box in logical pixels (stage pixels / scale factor). */
function box(actor, scale) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    const r = v => Math.round(v / scale * 100) / 100;
    return {x: r(x), y: r(y), width: r(width), height: r(height)};
}

function windowsOf(desktopFile) {
    return Shell.AppSystem.get_default().lookup_app(desktopFile)?.get_windows() ?? [];
}

export default class TestHelperExtension extends Extension {
    enable() {
        this._exported = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._exported.export(Gio.DBus.session, OBJECT_PATH);
        this._nameId = Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.NONE,
            null, null, null);
    }

    disable() {
        Gio.bus_unown_name(this._nameId);
        this._exported.unexport();
        this._exported = null;
    }

    ClickTrayIcon(index) {
        const icon = trayIcons()[index];
        if (!icon)
            return false;
        icon.emit('clicked', 1);
        return true;
    }

    MoveAppToWorkspace(desktopFile, index) {
        const manager = global.workspace_manager;
        while (manager.n_workspaces <= index)
            manager.append_new_workspace(false, global.get_current_time());
        const windows = windowsOf(desktopFile);
        for (const w of windows)
            w.change_workspace_by_index(index, false);
        Main.overview.hide();
        manager.get_workspace_by_index(0).activate(global.get_current_time());
        return windows.length > 0;
    }

    TrayGeometry() {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const container = trayContainer();
        const siblings = Main.panel._rightBox.get_children();
        const quickSettings = Main.panel.statusArea.quickSettings?.container;
        return JSON.stringify({
            scale,
            panelHeight: box(Main.panel, scale).height,
            containerIndex: container ? siblings.indexOf(container) : -1,
            quickSettingsIndex: quickSettings ? siblings.indexOf(quickSettings) : -1,
            container: container ? box(container, scale) : null,
            icons: trayIcons().map(icon => ({
                ...box(icon, scale),
                styleClasses: icon.get_style_class_name(),
                iconSize: Math.round(icon.get_child().get_theme_node().get_length('icon-size') / scale),
                background: (c => [c.red, c.green, c.blue, c.alpha])(icon.get_theme_node().get_background_color()),
                resourceScale: icon.get_child().get_resource_scale(),
                pixmapSize: pixmapSize(icon),
                layers: icon.get_child().get_children().map(a => ({
                    ...box(a, scale),
                    kind: a.has_style_class_name?.('minimal-system-tray-attention-dot') ? 'dot' : 'icon',
                })),
            })),
        });
    }

    ScreenshotTrayAsync([path], invocation) {
        const [width] = global.stage.get_size();
        const height = Main.panel.height;
        const area = [Math.max(0, width - 480), 0, Math.min(480, width), height];
        const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
        new Shell.Screenshot().screenshot_area(...area, stream, (shot, res) => {
            let ok = false;
            try {
                shot.screenshot_area_finish(res);
                ok = true;
            } catch (e) {
                console.error(`screenshot failed: ${e.message}`);
            }
            stream.close(null);
            invocation.return_value(new GLib.Variant('(b)', [ok]));
        });
    }

    SetIconState(index, state) {
        const icon = trayIcons()[index];
        if (!icon)
            return false;
        icon.track_hover = state === 'normal';
        icon.hover = state === 'hover';
        if (state === 'active')
            icon.add_style_pseudo_class('active');
        else
            icon.remove_style_pseudo_class('active');
        return true;
    }

    LeakProbe() {
        const [watcherOwned] = busCall('NameHasOwner',
            new GLib.Variant('(s)', ['org.kde.StatusNotifierWatcher']), '(b)');
        let matchRules = -1;
        try {
            const [stats] = busCall('Debug.GetConnectionStats',
                new GLib.Variant('(s)', [Gio.DBus.session.get_unique_name()]), '(a{sv})');
            matchRules = stats.MatchRules.deepUnpack();
        } catch (e) {
            console.error(`LeakProbe: no D-Bus stats: ${e.message}`);
        }
        const tracker = Shell.WindowTracker.get_default();
        return JSON.stringify({
            trayActors: trayActorCount(),
            handlers: {
                sourceAdded: handlerCount(Main.messageTray, 'source-added'),
                sourceRemoved: handlerCount(Main.messageTray, 'source-removed'),
                notificationAdded: Main.messageTray.getSources()
                    .reduce((n, s) => n + handlerCount(s, 'notification-added'), 0),
                focusApp: handlerCount(tracker, 'notify', 'focus-app'),
            },
            watcherOwned,
            matchRules,
        });
    }

    SetOverviewAsync([visible], invocation) {
        if (visible)
            Main.overview.show();
        else
            Main.overview.hide();
        const settled = () => !Main.overview.animationInProgress && Main.overview.visible === visible;
        const started = GLib.get_monotonic_time();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            if (!settled() && GLib.get_monotonic_time() - started < 3_000_000)
                return GLib.SOURCE_CONTINUE;
            invocation.return_value(new GLib.Variant('(b)', [Main.panel.has_style_pseudo_class('overview')]));
            return GLib.SOURCE_REMOVE;
        });
    }

    SetColorScheme(scheme) {
        new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_string('color-scheme', scheme);
        return Main.getStyleVariant();
    }

    State(desktopFile) {
        const active = global.workspace_manager.get_active_workspace();
        const windows = windowsOf(desktopFile);
        return JSON.stringify({
            activeWorkspace: active.index(),
            overview: Main.overview.visible,
            focusApp: Shell.WindowTracker.get_default().focus_app?.get_id() ?? null,
            windows: windows.length,
            onActiveWorkspace: windows.some(w => w.get_workspace() === active),
        });
    }
}
