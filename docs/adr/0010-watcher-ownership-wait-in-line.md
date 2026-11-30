# 0010. Watcher ownership: wait in line, never take over

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** FR-DISC-01, FR-DISC-02, FR-DISC-05, NFR-REL-02
- **Related tickets:** T-006, T-008

## Context

Only one process on a session bus can own `org.kde.StatusNotifierWatcher`.
Another tray extension, a KDE component or an XEmbed-to-SNI bridge may already
own it when Minimal System Tray is enabled, or may start later.

SNI applications (libappindicator/Ayatana, Qt, Electron) watch the watcher's
bus name and register again when a new owner appears. KDE-convention items
additionally own a name of the form `org.kde.StatusNotifierItem-<pid>-<n>`
with the item at `/StatusNotifierItem`.

On the development machine nothing owns the watcher name, and no other tray
implementation is installed, so the conflict is an edge case.

Options considered:

1. **Host on the existing watcher**: if the name is taken, act as a
   StatusNotifierHost against the other watcher (read its item list, follow its
   signals); become the watcher if the name frees up. Always shows icons, but
   needs a second code path (watcher client) and its tests.
2. **Wait in line**: request the name without replacing anyone; if it is
   taken, show nothing until it becomes ours. Simplest, cooperative, no
   second code path.
3. **Take over**: request the name with `REPLACE`. Simple, but two trays doing
   the same would swap the name back and forth.

## Decision

We will **wait in line** (option 2):

- Own `org.kde.StatusNotifierWatcher` with `Gio.BusNameOwnerFlags.NONE`:
  no `REPLACE`, no `ALLOW_REPLACEMENT`, queued by the bus if already owned.
- While another process owns the name, the tray shows no indicators and logs
  one WARN (`SNIWatcher`) naming the situation. No host-mode client is built.
- When the name is acquired (at enable or later), the watcher object is
  exported, `StatusNotifierHostRegistered` is emitted, and existing items are
  picked up by:
  - applications re-registering on the watcher name owner change, and
  - a one-time scan of the bus for `org.kde.StatusNotifierItem-*` names,
    registered at `/StatusNotifierItem`.
- If the name is lost, all items are removed from the tray and the extension
  waits in line again (logged at WARN).
- On disable, the name is released and the object unexported through the
  `CleanupTracker`.

FR-DISC-02 is reworded accordingly.

## Consequences

- One code path for discovery; less code and fewer tests.
- With another tray active, Minimal System Tray shows nothing until that tray
  goes away. Users get a clear log message, and the README states that only
  one tray implementation should be enabled.
- Revisit (option 1) if users commonly run alongside another watcher.
