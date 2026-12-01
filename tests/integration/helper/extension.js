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
//
// It reaches into the panel and Shell internals freely; that is acceptable
// for a test helper and is why it lives outside the extension.

/* global global */

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const BUS_NAME = 'org.example.MstTestHelper';
const OBJECT_PATH = '/org/example/MstTestHelper';
const IFACE = `<node><interface name="org.example.MstTestHelper">
  <method name="ClickTrayIcon"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
  <method name="MoveAppToWorkspace"><arg type="s" direction="in"/><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
  <method name="State"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
</interface></node>`;

function trayIcons() {
    const container = Main.panel._rightBox.get_children()
        .find(a => a.has_style_class_name?.('minimal-system-tray'));
    return container?.get_children() ?? [];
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
