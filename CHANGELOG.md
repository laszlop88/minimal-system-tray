# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Simplified the code base without changing behaviour: removed unused
  options, accessors and exports (`onActiveChanged`, the activation click
  hook, `secondaryActivate()`, `getLevel`/`isDebugEnabled`, `PlacementMode`,
  test-only registry and binder accessors), stopped normalizing SNI
  properties nothing reads (tool tip, menu, window ID, category, attention
  movie), and removed redundant tests and duplicated test helpers.

## [0.1.0] - 2026-12-02

First release, for GNOME Shell 51 on Wayland.

Known gap: the notification dot has been verified by the automated tests and
its attribution with real Flatpak applications in an isolated shell, but not
yet with a real message in a real session (T-032). See
[docs/compatibility.md](docs/compatibility.md) for tested applications and
known limitations.

### Added

- Release 0.1.0 (T-037).

- Project infrastructure (T-001): extension skeleton for GNOME Shell 51
  (Wayland), functional and non-functional requirements, ADRs 0001–0009,
  ticket file, README with manual installation, development and testing docs.
- Development tooling: Makefile (`lint`, `test`, `test-dbus`, `check`,
  `install`, `uninstall`, `pack`, `nested`), ESLint with a pure-core import
  rule, Node unit tests, gjs D-Bus tests on a private bus.
- Central logger (T-002): four levels (INFO default), fixed categories and
  `[minimal-system-tray]` prefix, lazy DEBUG evaluation, structured error
  reports for JS exceptions, GLib/Gio errors (domain, code) and remote D-Bus
  errors, redaction of sensitive context keys, pluggable sinks that never
  throw to callers.
- Extension lifecycle (T-004): `CleanupTracker` releases every resource
  registered during enable in reverse order on disable, logs failing
  disposers without stopping, and is reusable across enable/disable cycles.
- Headless integration smoke test (T-005): `make test-integration` runs
  GNOME Shell headless on a private bus with isolated XDG directories and
  in-memory settings, cycles enable/disable 3 times and checks the log.
- Mock SNI item (T-007): scriptable `org.kde.StatusNotifierItem` for tests
  (own bus connection, property setters emitting `New*` signals, recorded
  method calls, optional `Activate()` failure, both registration forms), a
  standalone CLI for manual testing, and shared D-Bus test helpers.
- StatusNotifierWatcher service (T-008): accepts registration by bus name,
  object path or `busname/path`; rejects malformed or ownerless
  registrations; removes items when their owner exits; no duplicates;
  waits in line when another process owns the watcher name and picks up
  existing KDE-style items when it takes over (ADR 0010). Not yet enabled in
  the extension (T-012).
- SNI item properties (T-009): each item's properties are read once and
  followed through its `New*` signals (coalesced, `NewStatus` applied
  immediately, per-property fallback); values are normalized with safe
  defaults for missing or malformed data (invalid status, broken pixmaps,
  wrong types), and consumers are told exactly which parts changed.
- Process information (T-010): bus name → PID, and reading the application
  unit from `/proc/<pid>/cgroup` (GNOME, Flatpak, Snap, D-Bus activated;
  escaped IDs), parent PIDs from `/proc/<pid>/stat`, and Flatpak IDs from
  `.flatpak-info`. Never reads command lines; exited processes yield nothing
  instead of errors.
- Application identity resolution (T-011): each tray item's bus name is
  resolved to a canonical desktop ID via window tracker, cgroup unit,
  `.flatpak-info` and a bounded parent-process walk, falling back to the
  item's `Id`/`Title`; results are cached per bus name and the successful
  step is logged.
- Tray manager wiring (T-012): enabling the extension now starts the
  StatusNotifierWatcher; every registered item is read, resolved to its
  application through GNOME Shell's window tracker and app system, and kept
  as a tray entry until it exits. No icons are drawn yet (phase 3).
- Panel placement (T-013, ADR 0011): the tray container is inserted into the
  top panel directly before Quick Settings and removed on disable; if Quick
  Settings is missing it is appended to the right side with a warning.
- Icon rendering (T-014, ADR 0012): `TrayIcon` draws an item's icon with
  native St widgets at the theme's panel icon size: `IconName` through the
  item's `IconThemePath` then the icon theme, otherwise `IconPixmap`
  (ARGB32 converted to RGBA, size chosen for HiDPI and fractional scaling,
  uploaded to an `St.ImageContent` outside the shared texture cache),
  overlay icons in the corner, and an `image-missing` fallback. It redraws only
  when the source, size or scale changes.
- Tray icons in the panel (T-015): every tray entry, `Passive` ones included,
  gets exactly one icon in the tray container, in registration order. Only
  icon-related changes redraw it; icons are removed when their application
  exits and all are destroyed on disable. The integration test checks the
  mock item's icon across exit and disable/enable.
- Attention indicator (T-016): on `NeedsAttention` the application's attention
  icon replaces the normal icon when it resolves; otherwise a small red dot
  (sized relative to the icon) appears in the icon's top-right corner. It
  updates immediately on `NewStatus` and disappears when the status changes
  back. A pure rule decides icon and badge, with one badge slot per icon that
  the numeric badge of phase 4 will take over. The integration test checks
  dot, attention icon and clearing.
- Click decision and SNI activation calls (T-017): a pure rule raises an
  unfocused application that has windows, calls SNI `Activate(x, y)` when it
  is focused, has no windows or is unidentified, and falls back to raising
  (with a WARN) when `Activate()` fails. `StatusNotifierItemProxy` gains
  `activate(x, y)` and `secondaryActivate(x, y)`, which resolve to a result
  (including the remote D-Bus error name) instead of throwing. Not yet wired
  to clicks.
- Click handling in the panel (T-018): a primary click on a tray icon closes
  any open panel menu, then raises and focuses the application's most recent
  window through `Main.activateWindow()` (switching workspace, leaving the
  overview) or calls `Activate(x, y)` at the icon's screen position, per the
  T-017 rule. Each click is logged with its outcome (`raised`, `activated`,
  `fallback-raised`, `failed`) and the desktop ID. A no-op hook is in place
  for clearing notification counts in phase 4.
- GTK test application (T-019): `tests/mocks/gtk-app.js`, a GTK 4 app with a
  real window, a desktop file and an SNI item, whose window can toggle
  attention and the icon and ignore `Activate()`; `WITH_TEST_APP=1 make nested`
  starts it inside the nested session. The integration test now moves its
  window to another workspace and checks that a click raises it there, that a
  click on the focused app reaches `Activate()`, and that a click with no
  window does too, driven by a test-only helper extension that is never
  shipped. Phase 3 complete.
- ADR 0013 (T-020): notification arrivals are observed through GNOME Shell's
  message tray (`source-added` / `notification-added`), identifying the
  application only by the source's notification policy ID; no notification
  content is read.
- Notification dot rules (T-021): a pure per-application state sets the dot
  when a notification arrives for an unfocused application that has a tray
  item, clears it when the application gets focus, and forgets it when the
  last tray item goes. Tray entries carry a `notificationDot` flag; the icon
  shows the same red dot for attention-without-icon or an unseen
  notification, one dot at most. The unused numeric-count branch of the
  presentation rule is removed. Not yet fed by notifications (T-022).
- Notification observer and focus wiring (T-022): `src/ui/notificationObserver.js`
  follows GNOME Shell's message tray (ADR 0013) and reports each new
  notification's application; `src/ui/appFocus.js` follows the focused
  application. Together they set the red dot on a tray icon when its
  application sends a notification while not focused, and clear it when the
  application gets focus, whether through a tray click or any other way.
  Only desktop IDs are logged.
- Notification dot tests (T-023): the GTK test app sends placeholder
  notifications through `org.gtk.Notifications` and
  `org.freedesktop.Notifications` (window buttons, `--notify`, stdin
  commands). The integration test checks that the dot appears for an
  unfocused app, is cleared by focusing it through a tray click, is not set
  while focused, and is forgotten on disable. Phase 4 complete.

- Compact pill look (T-025): each tray icon sits in its own round pill
  (5 px padding, 1 px margin, so 2 px between pills) at 1.25 × the theme's
  panel icon size, without the theme's generic panel-button frame. The test
  helper reports tray geometry and saves a screenshot; the integration test
  checks pill size, gaps and placement.
- Hover and pressed feedback (T-026): a subtle 10 % tint fills the pill on
  hover and 18 % while pressed, white on a dark panel and black on a light
  one; in the overview the panel is transparent over a dark background, so
  the white tint applies in both styles. Ships `stylesheet-dark.css` and
  `stylesheet-light.css`, which GNOME Shell swaps on a light/dark switch; both
  import `stylesheet.css`.
- Scaling checks (T-027): the integration test runs the look checks at scale
  1, 2 and 1.25 (fractional) and keeps a screenshot of each; the dot has a
  1 px ring in the panel colour so it stays visible on red or busy icons.
- Cleanup under load (T-028): the integration test's load pass checks, with
  a leak probe in the test helper (actors on stage, Shell signal handlers,
  watcher name, D-Bus match rules), that every disable with registered items
  returns exactly to the baseline (3 cycles by default, `LOAD_CYCLES=50` for
  the full run), and that 20 items leaving at once leave no icon behind.
  Phase 5 complete.
- Crash and restart tests (T-029): D-Bus tests run the mock item as a child
  process and kill it with SIGKILL (after registration, while its identity is
  resolved, while it is frozen mid property read, and in quick restarts); the
  integration test crashes and restarts the GTK test app while its dot is
  set and checks one fresh icon, a new PID with the same desktop ID and no
  stale dot.
- Disconnect and malformed-data tests (T-030): D-Bus tests for items with
  wrong property types or no properties, registrations pointing at no
  object, items answering late or never (dropped with a WARN after the call
  timeout), and items coming back exactly once after the watcher vanishes and
  returns; mock items can re-register like SNI libraries (`reregister`,
  `--reregister`) and `RawStatusNotifierItem` / `sni-item.js --malformed`
  expose arbitrary property types. The integration test's lock pass cycles
  the extension with the GTK app and a path-registered item, and shows a
  malformed item with the fallback icon.
- Real-application testing (T-031, ADR 0014): `docs/real-apps.md` holds the
  manual checklist for a real session and the results table;
  `tools/real-app-smoke.sh` runs one installed Flatpak in an isolated
  headless shell and checks its portal notification route. The spike showed
  that portal notifications from a Flatpak are attributed to its
  application ID (`org.gtk.Notifications` route).
- Real-application results (T-032) in `docs/real-apps.md`: isolated smoke
  runs for Signal, Obsidian, Podman Desktop, Transmission and DBeaver (each
  one's portal notifications are attributed to its own application ID), and
  a real-session check of Signal (icon, raise, focused click, no-window
  click, restart, screen lock all pass). Obsidian offers no tray icon. The
  notification dot was not checked in a real session.
- Compatibility notes (T-033): `docs/compatibility.md` lists the tested
  environment, application kinds and results, and the known limitations
  (Wayland only, no XEmbed, no menus, one tray at a time, Snap tested with
  fixtures only, non-public Shell API); linked from the README.
- Package check (T-034): `make check-package`, part of `make check`, builds
  the ZIP and fails if it holds anything other than the tracked runtime
  files or its version differs from `package.json`. `make test-integration`
  now installs that ZIP with `gnome-extensions install`, as users would.
- User documentation (T-036): the README describes the shipped features with
  a screenshot, installation from the release ZIP, and troubleshooting
  (reading the log, another tray already running, no icon, focus).
- Claude Code configuration: `CLAUDE.md`, permissions, a pre-commit hook that
  runs `make check`, and `/new-adr` and `/next-step` skills.

### Fixed

- `tools/real-app-smoke.sh` (T-032): no longer exits with status 1 when the
  application has already quit, and removes its temporary directory even
  when session services write to it during shutdown.
- Item vanishing during setup (T-029): reading the properties of an item
  that goes away is cancelled quietly (DEBUG instead of a WARN), and a proxy
  initialized after it was destroyed no longer subscribes to signals.
- Overlay and dot placement (T-027): overlay icons and the dot were drawn
  centred on the icon instead of in their corners (Clutter applies a child's
  alignment in a BinLayout only when it expands), and an icon re-rendered at
  a new scale could hide its overlay; the paint order is now main, overlay,
  dot.
- Notification dot (T-023): GNOME Shell's own "<app> is ready" notifications,
  posted when a window is presented without an activation token (as after a
  tray `Activate()`), no longer set the dot; only notifications sent by
  applications through the notification daemons count (ADR 0013).

[Unreleased]: https://github.com/laszlop88/minimal-system-tray/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/laszlop88/minimal-system-tray/releases/tag/v0.1.0
