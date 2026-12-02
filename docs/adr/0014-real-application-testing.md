# 0014. Real applications: a user-run checklist in a real session, plus an isolated smoke script

- **Status:** Accepted
- **Date:** 2026-12-02
- **Related requirements:** NFR-TEST-01, NFR-TEST-07, NFR-ENV-06, FR-ID-07, FR-NOTIF-01, NFR-PRIV-04
- **Related tickets:** T-031, T-032

## Context

NFR-TEST-07 asks for real applications to be tested before release, with
their results recorded: resolved desktop ID and resolution step, raising from
another workspace, notification route and ID. NFR-TEST-01 says testing never
*requires* the primary desktop session. Everything so far runs on a private
bus (`make test-dbus`) or in a headless GNOME Shell (`make test-integration`).

A spike on the development machine (Fedora 45, GNOME Shell 51; Flatpaks
installed system-wide: Signal, Obsidian, Podman Desktop, Transmission,
DBeaver; no tray-capable host application installed) ran real Flatpaks in the
headless shell of the integration test, with an isolated `HOME` and XDG
directories on a private `dbus-run-session` bus:

- `flatpak run` works there: the session helper and portals are
  D-Bus-activated on the private bus, and the app still gets a real
  `app-flatpak-<appid>-<n>.scope` cgroup from the user's systemd manager.
- A portal notification sent from inside the Signal sandbox
  (`org.freedesktop.portal.Notification.AddNotification`, placeholder text)
  arrived as `route=GtkNotificationDaemonAppSource appId=org.signal.signal`.
  This closes the question ADR 0013 left open: the portal route is
  attributed to the Flatpak's application ID.
- With a fresh profile, real applications do not get to their tray icon
  unattended: Signal's Flatpak wrapper first shows a `zenity` dialog and
  waits; Podman Desktop's Electron only starts on X11, and the headless shell
  runs without Xwayland. Logged-in state (a Signal account, so real
  notifications) exists only in the user's own profile.
- Running an application with the user's real profile on a private bus is
  unsafe: its secrets live in the keyring of the real session bus, so an
  Electron app may fail to decrypt its own data; and an instance already
  running in the desktop session would receive the second launch.

Options:

1. **Automate real applications in the headless shell.** Reproducible, but
   each application needs its own workarounds (first-run dialogs, X11), fresh
   profiles show no tray icon or notifications, and results depend on what is
   installed. Not suitable as the record NFR-TEST-07 asks for.
2. **Nested shell (`make nested`) with a manual checklist.** Needs
   `mutter-devkit` (not installed), and has the private-bus problems above for
   real profiles; X11-only applications need Xwayland there too.
3. **A real session with a manual checklist.** Real profiles, keyring,
   portals, cgroup scopes and notifications, as users will have them. The
   user installs and enables the extension themselves (`make install`,
   Extensions app) and runs the checklist; Claude never does that
   (`CLAUDE.md`). Either the user's normal session, or, to keep
   NFR-TEST-01 literally, a second user account used only for testing.
4. **Hybrid:** option 3 for the recorded results, plus a small script that
   runs one Flatpak in the isolated headless shell (option 1) for quick,
   repeatable checks of what works without interaction: identity step,
   portal notification route, an SNI registration when the application shows
   one with a fresh profile.

## Decision

We will take option 4:

- **Recorded results come from a manual checklist in a real GNOME 51
  session**, run by the user. Which session (their own, or a separate test
  account) is the user's choice; the checklist says how to turn the extension
  off again. The automated suites stay free of the primary session, so
  NFR-TEST-01 holds for everything that is *required*; the real-application
  check is a release verification the user performs.
- The checklist (`docs/real-apps.md`) lists, per application, what to do and
  what to record: package kind (host, Flatpak, Snap), tray icon shown,
  resolved desktop ID and step (from the extension's log), raise from another
  workspace, click while focused, notification route and ID, dot set and
  cleared, restart. Results are read from the extension's own log lines,
  which contain IDs only (NFR-PRIV-04); a `journalctl` filter for those lines
  is given, and no notification content is recorded.
- **`tools/real-app-smoke.sh <stage-dir> <app-id> [args]`** runs one installed Flatpak in
  the isolated headless shell (private bus, temporary `HOME`), sends one
  portal notification with placeholder text from inside its sandbox, and
  reports the extension's log lines, the app's cgroup scope and a tray
  screenshot. It is a development aid: not part of `make check` or
  `make test-integration`, and it never uses the user's profile.
- Snap is covered by `/proc` fixtures only (decided for phase 6); the
  checklist marks it untested with real applications.

## Consequences

- The record reflects real use (logged-in apps, real notifications), at the
  cost of a manual step before release.
- `make nested` stays optional; `mutter-devkit` is not needed.
- The smoke script depends on what is installed and on each application's
  behaviour with a fresh profile; its output is informative, not a pass/fail
  gate.
- ADR 0013's open question about portal notifications is answered: they are
  attributed through the GTK route with the Flatpak application ID.
- Revisit if a tray-capable application can be run unattended with a fresh
  profile (then it could join the integration test), or if a later GNOME
  version changes how portal notifications reach the message tray.
