# Compatibility

What Minimal System Tray has been tested with, and its known limitations.
Detailed per-application results and the checklist used to get them are in
[real-apps.md](real-apps.md).

## Environment

| | Supported | Tested |
|---|---|---|
| GNOME Shell | 51 only (`metadata.json`, [ADR 0002](adr/0002-target-gnome-shell-51-wayland-only.md)) | 51.1 (Fedora 45), and the headless shell used by `make test-integration` |
| Session | Wayland only | Wayland |
| Display scale | any | 1, 1.25 (fractional) and 2, in the headless integration test (T-027) |
| Runtime dependencies | none beyond GNOME Shell / GJS | — |

Another GNOME Shell version is only declared after it has been tested
(NFR-ENV-05).

## Applications

| Kind | How it was tested | Result |
|---|---|---|
| Flatpak (Electron) | Signal 8.36.0 in a real session | icon, raise from another workspace, click while focused (Signal hides to the tray), click with no window, restart and screen lock all work; identified as `org.signal.signal` from its Flatpak cgroup |
| Flatpak (Electron) | Obsidian 1.15.1 in a real session | no icon: Obsidian offers no tray icon of its own |
| Flatpak | Signal, Obsidian, Podman Desktop, Transmission, DBeaver in an isolated headless shell | each one's portal notifications reach the Shell under its own application ID, so the notification dot can be attributed |
| Host application | GTK test application in the headless shell | icon, identity from its `app-gnome-*.scope` cgroup, raise, dot, crash and restart |
| Snap | `/proc` fixtures only (no snapd on the test machine) | `snap.<name>.*` cgroups resolve to the Snap's desktop ID in unit tests; not tested with a real Snap |

Applications that register a StatusNotifierItem through libappindicator,
Ayatana or KDE-style names are all accepted; the automated tests cover the
registration forms (bus name, object path, `busname/path`).

## Known limitations

- **Wayland only.** X11 sessions are not supported and never will be.
- **No XEmbed.** Old applications that only offer an XEmbed tray icon show
  nothing (a possible future addition, FUT-XEMBED).
- **No menus.** Only left-click is handled. Right-click does nothing, and
  application menus (DBusMenu) are not shown (planned after the first
  release, FUT-MENU).
- **One tray at a time.** If another tray extension or program already owns
  `org.kde.StatusNotifierWatcher`, Minimal System Tray waits in line, shows
  nothing and logs a warning until that one is disabled
  ([ADR 0010](adr/0010-watcher-ownership-wait-in-line.md)).
- **Applications must offer a tray icon.** Applications without a
  StatusNotifierItem (for example Obsidian) get no icon, and so no dot.
- **Notification dot.** It is set only by notifications that applications
  send through the Shell (freedesktop or GTK/portal notifications). It shows
  that something is unread, not how many (counts are planned after the first
  release, FUT-CNT). It has been verified in the automated tests and its
  attribution in the isolated Flatpak runs, but not yet with a real message
  in a real session.
- **Focus after activation.** When the application has no window, the click
  is passed to the application (`Activate()`), which carries no activation
  token. Most applications come to the front (Signal does). Otherwise GNOME
  may show "<app> is ready" instead of focusing the window. That message does
  not set the dot.
- **After a screen lock.** GNOME disables extensions while the screen is
  locked. On unlock, icons come back when their applications register again,
  as SNI libraries do when the tray service reappears. Items with KDE-style
  bus names are also found by a scan of the bus.
- **Identity.** Applications are matched by process, cgroup, Flatpak
  metadata and finally by their SNI `Id`/`Title`, never by application-specific
  rules. An application that cannot be identified still gets an icon. A click
  then always calls its `Activate()`, and notification dots cannot be shown
  for it.
- **Non-public GNOME Shell API.** Two places use Shell internals that may
  change between versions. The fallback panel placement uses
  `Main.panel._rightBox` ([ADR 0011](adr/0011-panel-placement-before-quick-settings.md)),
  and notifications are observed through the message tray
  ([ADR 0013](adr/0013-notification-arrivals-from-the-message-tray.md)).
  Each is isolated in one module.
