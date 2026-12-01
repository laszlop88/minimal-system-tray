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
//
// It reaches into the panel and Shell internals freely; that is acceptable
// for a test helper and is why it lives outside the extension.

/* global global */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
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
</interface></node>`;

function trayContainer() {
    return Main.panel._rightBox.get_children()
        .find(a => a.has_style_class_name?.('minimal-system-tray')) ?? null;
}

function trayIcons() {
    return trayContainer()?.get_children() ?? [];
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
