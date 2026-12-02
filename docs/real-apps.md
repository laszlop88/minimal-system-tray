# Real applications: checklist and results

How real applications are checked before a release (NFR-TEST-07, ADR 0014),
and the recorded results. The automated tests never need this; it is a
manual release verification, done by a person in a real GNOME Shell 51
session.

## Before you start

- Use a real GNOME Shell 51 Wayland session: your own, or a separate user
  account kept for testing. Applications should be set up as you normally
  use them (logged in, so they can send real notifications).
- Turn off any other tray extension first: while another process owns
  `org.kde.StatusNotifierWatcher`, this extension waits in line and shows
  nothing (FR-DISC-02, ADR 0010).
- Install and enable (you do this, not an automated tool):

  ```bash
  make install
  gnome-extensions enable minimal-system-tray@laszlop88.github.io   # or the Extensions app
  ```

  On Wayland a newly installed extension is only found after logging out and
  in again.
- Follow the extension's log in a terminal. It contains IDs, bus names,
  PIDs and counts only, never notification content (NFR-PRIV-04):

  ```bash
  journalctl --user -b -f -o short-precise _COMM=gnome-shell | grep --line-buffered -F '[minimal-system-tray]'
  # if that shows nothing: drop --user
  ```

- To turn it off again: `gnome-extensions disable minimal-system-tray@laszlop88.github.io`
  (or the Extensions app); `make uninstall` removes it. If the shell
  misbehaves, log out and in.

## Quick isolated check (optional)

`tools/real-app-smoke.sh` runs one installed Flatpak in a headless shell on a
private bus with a temporary `HOME`, so your profile and session are never
touched. It sends one portal notification with placeholder text from the
application's sandbox and reports the extension's log lines, the cgroup
scope and a tray screenshot (`tests/integration/output/real-app-<app-id>/`).
With a fresh profile most applications show no tray icon, so this checks the
notification route and the sandbox identity, not the tray icon.

```bash
make stage
tools/real-app-smoke.sh build/minimal-system-tray@laszlop88.github.io org.signal.Signal
```

## Checklist (per application)

Note the application's ID, package kind (host, Flatpak, Snap) and version.
For each step, the log line to look for is given in `code`.

1. **Tray icon.** Start the application (from the app grid, as users do) and
   enable its tray icon if it has an option for it. Expect one icon.
   Record from `application identity resolved (… desktopId=… step=… depth=…)`
   and `tray item added (…)`: desktop ID, step, depth. If the application
   offers no tray icon, record that and skip to step 6.
2. **Raise from another workspace.** Move its window to another workspace,
   go back, and click the icon. Expect the window raised and its workspace
   shown: `tray icon clicked (… outcome=raised …)`.
3. **Click while focused.** Click the icon again with the application in
   front: `outcome=activated`. Record what the application does (hides to
   tray, nothing, …).
4. **No window.** Close the window if the application keeps running in the
   tray, then click: `outcome=activated` (or `raised` if a window remains).
   Record whether the window comes back.
5. **Attention.** If the application uses `NeedsAttention`, note it:
   `attention indicator changed (… indicator=…)`.
6. **Notification dot.** With the application not focused, make it send a
   notification (for example a message from another device or account).
   Record route and ID from `notification arrived (appId=… route=… dot=…)`;
   expect `dot=set` and the dot on the icon. Open the application (by the
   icon or any other way): `notification dot cleared (… reason=focused)`.
   Record only the log line; never the notification text.
7. **Restart.** Quit the application completely (its tray menu or
   `flatpak kill <app-id>`) and start it again: the icon goes and comes back
   once, with a new PID in `application identity resolved`.
8. **Screen lock.** Lock the screen and unlock it: the icon comes back
   exactly once (extensions are disabled while the screen is locked).

## Results

Tested by the maintainer on 2026-12-02 (GNOME Shell 51.1, Fedora 45), in their own session.

| Application | Kind | Tray icon | Desktop ID / step | Raise (2) | Focused click (3) | No window (4) | Notification route / dot (6) | Restart (7) | Lock (8) |
|---|---|---|---|---|---|---|---|---|---|
| org.signal.Signal 8.36.0 | Flatpak (Electron) | yes, one icon (`sniId=Signal_status_icon_1`, themed icon name, no pixmaps) | `org.signal.signal` / `cgroup-flatpak`, depth 0 | ok (`outcome=raised`) | `outcome=activated`; Signal hides its window to the tray (FR-ACT-02 as intended) | `outcome=activated`; the window comes back | not tested (no notification arrived during the run; the portal route is known from the smoke run below) | ok: old item dropped on `owner vanished`, one icon with a new PID | ok: one icon after unlock, same bus name re-registered |
| md.obsidian.Obsidian 1.15.1 | Flatpak (Electron) | no: running, but it registered no SNI item (no `item registered` line), so no icon is expected | – | – | – | – | not tested | – | – |
| _host application, optional_ | host | | | | | | | | |
| Snap | Snap | not tested with real applications; covered by `/proc` fixtures | | | | | | | |

Isolated smoke results (`tools/real-app-smoke.sh`, fresh profile):

| Application | Date | Cgroup scope | Tray icon (fresh profile) | Portal notification |
|---|---|---|---|---|
| org.signal.Signal | 2026-12-02 | `app-flatpak-org.signal.Signal-<n>.scope` | no (first-run dialog) | `route=GtkNotificationDaemonAppSource appId=org.signal.signal` |
| md.obsidian.Obsidian | 2026-12-02 | `app-flatpak-md.obsidian.Obsidian-<n>.scope` | no | `route=GtkNotificationDaemonAppSource appId=md.obsidian.obsidian` |
| io.podman_desktop.PodmanDesktop | 2026-12-02 | none (exits at once: needs X11, the headless shell has no Xwayland) | no | `route=GtkNotificationDaemonAppSource appId=io.podman_desktop.podmandesktop` |
| com.transmissionbt.Transmission | 2026-12-02 | `app-flatpak-com.transmissionbt.Transmission-<n>.scope` | no (no SNI item) | `route=GtkNotificationDaemonAppSource appId=com.transmissionbt.transmission` |
| io.dbeaver.DBeaverCommunity | 2026-12-02 | `app-flatpak-io.dbeaver.DBeaverCommunity-<n>.scope` | no | `route=GtkNotificationDaemonAppSource appId=io.dbeaver.dbeavercommunity` |

## Notes

- Signal (2026-12-02): attention (step 5) was not seen. Signal did not
  switch its item to `NeedsAttention` during the run.
- Obsidian (2026-12-02): it offers no tray icon of its own, so the
  extension has nothing to show. Its notifications can still set a dot only
  once it has an icon; the portal route is attributed (smoke run below).
- Portal notifications from a Flatpak (`org.freedesktop.portal.Notification`)
  reach GNOME Shell through `org.gtk.Notifications` with the Flatpak's
  application ID, so they are attributed like GTK notifications (ADR 0013,
  ADR 0014).
- Host applications launched from the desktop run in an
  `app-gnome-<desktop-id>-<n>.scope`; Flatpaks in
  `app-flatpak-<app-id>-<n>.scope`; both are resolved from the cgroup when
  the window tracker does not know the process (FR-ID-01).
