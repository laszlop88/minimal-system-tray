# 0013. Observe notification arrivals through the GNOME Shell message tray

- **Status:** Proposed
- **Date:** 2026-12-01
- **Related requirements:** FR-NOTIF-01, FR-NOTIF-02, FR-NOTIF-03, FR-NOTIF-04, FR-NOTIF-06, FR-ID-04, FR-NDOT-01, FR-NDOT-06, NFR-PRIV-01, NFR-PRIV-04, FR-LIFE-02
- **Related tickets:** T-020, T-022

## Context

The notification dot (FR-NDOT) needs one fact per notification: *a
notification arrived for application X*. Replacement and dismissal need not be
tracked (FR-NOTIF-06), and the extension never touches the notifications
themselves (FR-NDOT-06).

GNOME Shell 51 handles all three notification routes itself
(`js/ui/notificationDaemon.js`, read from the installed `libshell-51.so`):

- `org.freedesktop.Notifications`: `FdoNotificationDaemon` resolves the
  application from the sender's PID (`Shell.WindowTracker.get_app_from_pid`),
  then the `desktop-entry` hint, then `<app_name>.desktop`, and creates an
  `FdoNotificationDaemonSource` per application.
- `org.gtk.Notifications`: `GtkNotificationDaemonAppSource` per application
  ID (`GApplication.send_notification`).
- `org.freedesktop.portal.Notification`: xdg-desktop-portal-gnome forwards to
  `org.gtk.Notifications` with the sandboxed application's ID, so it ends in
  the same GTK source.

Every source is added to `Main.messageTray`, which emits `source-added`;
each `MessageTray.Source` emits `notification-added(notification)` when a
notification object is added. A source for a known application carries a
`MessageTray.NotificationApplicationPolicy` whose public `id` is the desktop
ID without `.desktop`; sources without an application get a
`NotificationGenericPolicy` (`id` = `generic`). Sources of applications whose
notifications the user disabled in Settings are never added to the tray, so
they emit nothing.

A spike in the headless GNOME Shell 51 (2026-12-01) confirmed:

| Route | Result |
|---|---|
| fdo `Notify` with `desktop-entry` hint | `FdoNotificationDaemonSource`, policy id `org.example.MockTrayApp`, `notification-added` with `acknowledged=false` |
| fdo `Notify` without hint, from a process with a window | same, resolved by the Shell through the PID |
| fdo `Notify` without hint, no window (`gdbus`) | generic policy, no application |
| `org.gtk.Notifications.AddNotification` / `GApplication.send_notification` | `GtkNotificationDaemonAppSource`, policy id = application ID; a replacement (same notification ID) emits `notification-added` again (new object) |
| portal `AddNotification` from a host process | accepted, but no source: a host process has no application ID. Flatpak behaviour is checked in phase 6 |

Two more facts: an fdo replacement reuses the same notification object, so it
does **not** emit `notification-added` again; and notifications restored from
the previous session are added with `acknowledged=true`.

Options considered:

1. **Message tray signals** (`source-added`, `notification-added`, the
   policy's `id`). Reuses the Shell's own application matching for every
   route, needs no D-Bus traffic of our own, and reads nothing but an ID and
   a flag. Relies on non-public Shell internals (signal names, `policy.id`),
   which have been stable for several releases. Preferred by FR-NOTIF-02.
2. **Monitoring the session bus** (`BecomeMonitor` / eavesdropping on
   `Notify` and `AddNotification`). Sees senders directly, but receives
   message *content* (against the spirit of NFR-PRIV-04), cannot see the
   portal route's final application ID without decoding portal traffic, and a
   monitor connection cannot do anything else.
3. **Replacing or wrapping the notification daemons** (owning the names,
   monkey-patching `NotifyAsync`). Most invasive, fragile across releases,
   and risks breaking notifications for the whole desktop.

## Decision

We will observe arrivals through the message tray, in one module
(`src/ui/notificationObserver.js`, FR-NOTIF-03):

- Connect to `Main.messageTray` `source-added`, and to every existing source at
  enable, then to each source's `notification-added`.
- Count only sources of the notification daemons
  (`FdoNotificationDaemonSource`, `GtkNotificationDaemonAppSource`, both
  exported by `notificationDaemon.js`): those are notifications applications
  sent, on all three routes. The Shell's own sources are ignored, in
  particular `WindowAttentionSource` ("<app> is ready"), which the Shell posts
  when a window is presented without an activation token. SNI `Activate()`
  carries no token, so a tray click would otherwise often put the dot back
  right away (found by the T-023 integration test).
- Identify the application only by `source.policy.id` when the policy is a
  `MessageTray.NotificationApplicationPolicy`; canonicalize it (FR-ID). Sources
  with a generic policy are ignored (no application). The Shell's own matching
  (PID → window tracker, `desktop-entry`, app name, GTK/portal application ID)
  is thereby reused instead of re-resolving senders ourselves.
- Ignore notifications that are already `acknowledged` when added (restored
  from a previous session). Notifications that were present before enable are
  not counted.
- Read nothing else from a notification or source: no title, body, sender or
  icon. Report `{desktopId}` to the core only.
- Disconnect every signal (tray and sources) on disable, through the
  `CleanupTracker`.

## Consequences

- One small module holds all knowledge of Shell notification internals; if a
  GNOME release renames the signals or the policy, only it changes.
- All three routes are covered by the Shell's matching. Notifications the
  Shell cannot attribute to an application (generic policy, for example
  `notify-send` from a terminal) never set a dot; FR-ID-04's sender fallback is
  therefore not applied. Revisit if real applications in phase 6 turn out to
  send unattributed notifications.
- An fdo notification *replaced* in place does not set the dot again; GTK and
  portal replacements do. Acceptable under FR-NOTIF-06; revisit with T-024
  (counts), which needs replacement and dismissal anyway.
- Applications whose notifications are turned off in Settings get no dot,
  which matches the user's choice. Do Not Disturb only hides banners, so the
  dot still appears.
- The portal route is confirmed with a real Flatpak in phase 6.
