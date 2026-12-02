# Tickets

Process: [ADR 0009](adr/0009-ticket-file.md). Work top to bottom; pick the
first `todo` ticket. Only the current phase is detailed; later phases are
broken down when they start. Ticket IDs are never reused: a dropped ticket
is kept with status `withdrawn` and a reason.

Requirement IDs refer to [functional.md](requirements/functional.md) and
[non-functional.md](requirements/non-functional.md).

---

## Phase 1: Infrastructure

### T-001: Repository and Claude Code setup

- **Status:** done
- **Covers:** NFR-ARCH-07, NFR-DEP-03, NFR-TEST-06, NFR-RELP-01, NFR-RELP-02, FR-INST-02
- **Acceptance criteria:**
  - Requirements docs, ADRs 0001–0009, ticket file, README, CHANGELOG, LICENSE, development and testing docs exist.
  - Skeleton extension (`metadata.json`, `extension.js`, `logger.js` stub, `stylesheet.css`) installs and packs.
  - `make check` runs lint, unit tests (Node) and D-Bus tests (gjs, private bus) and passes; test targets have hard timeouts.
  - Claude Code configured: `CLAUDE.md`, permissions, pre-commit check hook, `/new-adr` and `/next-step` skills.
- **ADRs:** 0001–0009
- **Commit:** initial commit

### T-002: Central logger

- **Status:** done
- **Covers:** NFR-LOG-01 … NFR-LOG-10, NFR-PRIV-04, NFR-ARCH-02
- **Acceptance criteria:**
  - `createLogger(category)` with DEBUG/INFO/WARN/ERROR, the `[minimal-system-tray]` prefix and the fixed category list (unknown categories flagged).
  - Error reports include name, message, stack, module, operation and optional context (app ID, bus name, object path, PID), and GLib error domain/code when present (detected without importing `gi://`).
  - DEBUG messages are not formatted when DEBUG is off (lazy message functions or equivalent).
  - Output goes through a pluggable sink; the default sink writes to the journal via `console`; a sink failure never throws to the caller.
  - Unit tests cover levels, filtering, prefixing, error formatting and sink failure.
- **ADRs:** none (no alternatives with lasting consequences; API documented in `logger.js` and `CLAUDE.md`)
- **Commit:** `feat(logger): central logger (T-002)`

### T-003: DEBUG logging configuration

- **Status:** withdrawn (2026-11-30)
- **Reason:** a runtime switch for DEBUG logging is not needed. The level stays
  INFO; developers can call `setLevel(Level.DEBUG)` locally while debugging.
  NFR-LOG-03 updated accordingly.

### T-004: Extension lifecycle and resource cleanup

- **Status:** done
- **Covers:** FR-LIFE-01, FR-LIFE-02, FR-LIFE-03
- **Acceptance criteria:**
  - A core cleanup tracker (pure, unit-tested) that registers disposers and releases them in reverse order on disable, logging (not throwing) individual failures.
  - `extension.js` is the composition root: creates logger and tracker on enable, releases everything on disable.
  - Unit tests cover ordering, double-dispose safety and failure handling.
- **ADRs:** none
- **Commit:** `feat(core): cleanup tracker and extension lifecycle (T-004)`

### T-005: Headless integration smoke test

- **Status:** done
- **Covers:** NFR-TEST-01, NFR-TEST-04 (partial)
- **Acceptance criteria:**
  - `make test-integration` starts a headless GNOME Shell with a virtual monitor on a private D-Bus session, with the staged extension available and without touching the user's extension settings.
  - The test enables and disables the extension at least 3 times and asserts no ERROR lines with the extension prefix in the shell log.
  - Expected run time about 10–20 s; a hard 90 s timeout fails the run. Not part of `make check`.
  - The run cleans up its processes and temporary directories, also on timeout.
  - `docs/testing.md` documents how to run it and read its output.
- **ADRs:** none (approach set in ADR 0005)
- **Commit:** `test(integration): headless GNOME Shell smoke test (T-005)`

---

## Phase 2: SNI discovery

Exit criteria: applications implementing SNI are discovered automatically and
resolved to the correct desktop ID; registration behaviour is covered by
automated tests.

### T-006: Watcher ownership strategy

- **Status:** done
- **Covers:** FR-DISC-01, FR-DISC-02, NFR-REL-02
- **Acceptance criteria:**
  - ADR deciding what happens when `org.kde.StatusNotifierWatcher` is already owned by another process (take over, queue for the name, or act as host only against the existing watcher), and what happens when ownership is lost or regained at runtime.
  - The decision covers how already-registered items are picked up in each case.
  - The decision is reflected in the T-008 acceptance criteria.
- **ADRs:** [0010](adr/0010-watcher-ownership-wait-in-line.md)
- **Commit:** `docs(adr): watcher ownership, wait in line (T-006)`

### T-007: Scriptable mock SNI item

- **Status:** done
- **Covers:** NFR-TEST-03, NFR-TEST-05 (partial)
- **Acceptance criteria:**
  - `tests/mocks/` gjs module/script that exports `org.kde.StatusNotifierItem` on a configurable bus name and object path and registers with the watcher (both service-name and object-path forms).
  - Can change icon name, pixmap, attention icon, overlay icon, title, tooltip and status at runtime, emitting the matching `New*` signals.
  - Records `Activate` / `SecondaryActivate` calls; can be configured to fail `Activate()` with `UnknownMethod`.
  - Can unregister by releasing its name or exiting; usable from D-Bus tests and runnable standalone.
  - Its own D-Bus test proves properties and signals are visible on the bus.
- **ADRs:** none
- **Commit:** `test(mocks): scriptable mock SNI item (T-007)`

### T-008: StatusNotifierWatcher service

- **Status:** done
- **Covers:** FR-DISC-01 … FR-DISC-07, NFR-REL-01, NFR-REL-05
- **Acceptance criteria:**
  - Name ownership per [ADR 0010](adr/0010-watcher-ownership-wait-in-line.md): owned with no replace flags; while queued, no indicators and one WARN; on acquisition, export, emit `StatusNotifierHostRegistered` and scan for `org.kde.StatusNotifierItem-*` names; on loss, drop all items and wait again.
  - `src/dbus/statusNotifierWatcher.js` implements `org.kde.StatusNotifierWatcher`: `RegisterStatusNotifierItem` (bus name or object path), `RegisterStatusNotifierHost`, `RegisteredStatusNotifierItems`, `IsStatusNotifierHostRegistered`, `ProtocolVersion`, and the registered/unregistered signals.
  - Registration bookkeeping lives in a pure core registry: no duplicates, removal when the owner's bus name vanishes, clean re-registration after a restart.
  - All bus names, watches and exported objects are released through the `CleanupTracker`.
  - D-Bus tests (using T-007): single and multiple items, duplicate registration, unregister by name loss, restart, malformed registration arguments, name already owned by another process (queued, then acquired when it exits), pickup of pre-existing `org.kde.StatusNotifierItem-*` items.
- **ADRs:** [0010](adr/0010-watcher-ownership-wait-in-line.md)
- **Commit:** `feat(dbus): StatusNotifierWatcher service (T-008)`
- **Note:** the watcher object is exported before the name is requested (so re-registering applications never hit a missing object) and refuses registrations while not the owner. Not wired into `extension.js` yet (T-012).

### T-009: SNI item properties

- **Status:** done
- **Covers:** FR-ICON-02 … FR-ICON-06, FR-ATT-01, NFR-REL-03, NFR-LOG-06
- **Acceptance criteria:**
  - `src/dbus/statusNotifierItem.js` reads the SNI properties (Id, Title, Status, WindowId, IconName, IconPixmap, Overlay*, Attention*, ToolTip, ItemIsMenu, Menu, Category) and re-reads the affected ones on `NewTitle`, `NewIcon`, `NewAttentionIcon`, `NewOverlayIcon`, `NewToolTip`, `NewStatus`.
  - `src/core/statusNotifierState.js` (pure) normalizes them: status validation, pixmap selection by size, missing or malformed values tolerated with a WARN, one state object per item.
  - Property updates are logged at DEBUG only; nothing sensitive is logged.
  - Unit tests for normalization; D-Bus tests for property reads and signal-driven updates using T-007.
- **ADRs:** none
- **Commit:** `feat(dbus): SNI item properties (T-009)`
- **Note:** signals arriving together are coalesced into one GetAll on idle; `NewStatus` is applied immediately from its argument; per-property `Get` is the fallback when GetAll fails. Tooltip text is kept in memory only and never logged.

### T-010: Process information

- **Status:** done
- **Covers:** FR-ID-01, FR-ID-02, NFR-PERF-03, NFR-PRIV-05, NFR-REL-04
- **Acceptance criteria:**
  - `src/system/processInfo.js`: bus name → PID (`GetConnectionUnixProcessID`), and reading `/proc/<pid>/cgroup`, `/proc/<pid>/stat` and `/proc/<pid>/root/.flatpak-info`, with an injectable `/proc` root.
  - Pure parsers in `src/core` for cgroup scopes (`app-flatpak-*`, `app-gnome-*`, `snap.*`), stat ppid (including process names with spaces and parentheses) and `.flatpak-info`, with unit tests.
  - Processes that exit mid-read are handled without throwing.
  - Command lines are never read or logged.
- **ADRs:** none
- **Commit:** `feat(system): process information for identity resolution (T-010)`
- **Note:** unit names follow the systemd XDG scheme (`app[-launcher]-<id>-<random>.scope`, `…@<random>.service`, `snap.<name>.<app>…`), with `\x2d` unescaping. Verified once against a real running Flatpak. Fake `/proc` tree: `tests/fixtures/proc/` (see its README).

### T-011: Application identity resolution

- **Status:** done
- **Covers:** FR-ID-01 … FR-ID-08, NFR-LOG-05
- **Acceptance criteria:**
  - `src/core/applicationIdentity.js` implements the FR-ID chain (PID → window tracker → cgroup → `.flatpak-info` → parent walk → `Id`/`Title` lookup), with process info and Shell lookups injected.
  - Results are lowercase canonical desktop IDs, cached per bus name, dropped when the name vanishes, and re-resolved on re-registration.
  - The successful step is logged at INFO.
  - Unit tests with fake `/proc` fixtures: host `app-gnome-*` scope, Flatpak (cgroup and `.flatpak-info`), Snap, Electron helper needing a parent walk, unresolvable process falling back to `Id`/`Title`, and a process that exits mid-resolution.
- **ADRs:** none
- **Commit:** `feat(core): application identity resolution (T-011)`
- **Note:** canonical ID = lowercase, no `application://` prefix, no `.desktop` suffix. Parent walk bounded to 8 levels with cycle protection. The real Shell lookups (window tracker, app system) are an injected interface; their adapter is part of T-012.

### T-012: Tray manager wiring

- **Status:** done
- **Covers:** phase 2 exit criteria, FR-DISC-03, FR-DISC-06, FR-LIFE-02
- **Acceptance criteria:**
  - `src/core/trayManager.js` connects watcher events → item proxies → identity resolution → registry, and keeps one normalized entry per item.
  - A Shell lookup adapter implements the T-011 `shellApps` interface: `appIdForPid` via `Shell.WindowTracker.get_app_from_pid()`, `lookupDesktopId` via `Shell.AppSystem` (`lookup_app`, then heuristic basename lookup).
  - `extension.js` wires real implementations; everything is released on disable.
  - Discovery and the resolved identity are logged.
  - The integration test is extended: a mock item started inside the headless session is discovered and resolved, and removed when it exits; repeated enable/disable still passes.
- **ADRs:** none
- **Commit:** `feat: tray manager wiring, phase 2 complete (T-012)`
- **Note:** verified in the headless shell: the mock item resolves to the fake desktop file through the real `Shell.AppSystem` (`step=sni-id`). Window-backed Shell apps (`window:N`) are ignored as identities.

**Phase 2 complete.**

---

## Phase 3: Tray UI

Exit criteria: the extension works as a minimal universal system tray. Icons
appear immediately before Quick Settings, and clicking an icon brings its
application forward, including when its window is on another workspace.

### T-013: Panel container and placement

- **Status:** done
- **Covers:** FR-PANEL-01, FR-PANEL-02, FR-PANEL-03, NFR-ARCH-04, FR-LIFE-02
- **Acceptance criteria:**
  - ADR recording the reliance on GNOME Shell internals (`Main.panel._rightBox`, `Main.panel.statusArea.quickSettings`), how the container is inserted directly before the Quick Settings actor (never by coordinates or a fixed index), and the fallback when Quick Settings is missing.
  - `src/ui/panelPlacement.js` is the only module touching those internals; it inserts and removes the tray container (`St.BoxLayout`) and logs placement (`PanelPlacement`).
  - The container is removed and destroyed on disable, leaving the panel exactly as before.
  - The integration test asserts the container sits immediately before Quick Settings after each enable, and is gone after disable.
- **ADRs:** [0011](adr/0011-panel-placement-before-quick-settings.md)
- **Commit:** `feat(ui): tray container before Quick Settings (T-013)`
- **Note:** verified in the headless GNOME Shell 51: `index=5 quickSettingsIndex=6 siblings=7` on every enable; removed on every disable.

### T-014: Icon rendering

- **Status:** done
- **Covers:** FR-ICON-01 … FR-ICON-05, FR-ICON-07, FR-ICON-08, FR-ICON-09, NFR-PERF-02
- **Acceptance criteria:**
  - `src/ui/trayIcon.js` renders an entry's icon with native widgets (`St.Icon` / `St.Bin`) at the standard panel icon size, using standard panel styling, preserving aspect ratio, vertically centered, without extra backgrounds or borders.
  - `IconName` is resolved through the icon theme, honouring the item's `IconThemePath`; `IconPixmap` is rendered when no usable name exists.
  - Pure core helpers (unit-tested): ARGB32 (network byte order) → RGBA conversion, and choosing the physical pixmap size from logical size × scale factor (HiDPI and fractional scaling).
  - Overlay icons are drawn when provided; a missing or broken icon shows a generic fallback icon, never an empty slot.
  - Decoding happens only when the icon actually changed.
- **ADRs:** [0012](adr/0012-icon-rendering-st-icon-and-image-content.md)
- **Commit:** `feat(ui): icon rendering (T-014)`
- **Note:** an item's `IconThemePath` is searched before the default theme (the application's icon wins, FR-ICON-07); an absolute `IconName` is used as a file. The widget is not rendered before its first `setIcons()`. Verified once in the headless GNOME Shell 51 with temporary wiring: themed + overlay, pixmap + pixmap overlay, theme-path file and fallback all render at 16 px, scale 1. `TrayIcon` takes a shared default `St.IconTheme`, created by the T-015 binding.

### T-015: Binding tray entries to icons

- **Status:** done
- **Covers:** FR-ICON-01, FR-ICON-06, FR-DISC-06, FR-LIFE-02, FR-LIFE-03
- **Acceptance criteria:**
  - Each TrayManager entry gets exactly one icon in the container; `Passive` items are shown too.
  - Updates touch only what changed (driven by `changedKeys`); icon order is stable (registration order).
  - Icons are removed when their application exits, and all icons are destroyed on disable; repeated enable/disable leaves no actors behind.
  - The integration test asserts the mock item's icon appears and disappears (via log lines or an actor count).
- **ADRs:** none (rendering per [0012](adr/0012-icon-rendering-st-icon-and-image-content.md))
- **Commit:** `feat(ui): one panel icon per tray entry (T-015)`
- **Note:** the binding logic is the pure `src/core/trayIconBinder.js` (unit-tested with a fake view); icons are inserted at their registration-order index even when identity resolution finishes out of order. On disable the watcher is released first, so icons leave through the normal removal path and the final destroy finds none (`count=0`). Integration: icon shown, removed and shown again across disable/enable with the item still running, removed on exit.

### T-016: Attention indicator

- **Status:** done
- **Covers:** FR-ATT-01 … FR-ATT-04, FR-CNT-10
- **Acceptance criteria:**
  - Pure core rule (unit-tested): which icon to show (normal vs attention icon) and whether to show the red dot, for every status and icon combination.
  - `NeedsAttention` shows the application's attention icon when available, otherwise a small red dot in the icon corner, styled in `stylesheet.css` and sized relative to the icon.
  - The indicator updates immediately on `NewStatus` and disappears when the status changes back.
  - The badge position and API leave room for the numeric badge of phase 4 (one badge per icon).
- **ADRs:** none (rendering per [0012](adr/0012-icon-rendering-st-icon-and-image-content.md))
- **Commit:** `feat(ui): attention indicator (T-016)`
- **Note:** the rule is `src/core/attentionIndicator.js`; an attention icon counts as available only when it resolves (a name not in any theme and no pixmap gets the dot). The dot is the badge slot in the icon's top-right corner (overlay stays bottom-right); a count will replace it in phase 4. Indicator changes are logged at INFO; the integration test drives dot → attention icon → none through the mock item.

### T-017: Click decision and SNI activation calls

- **Status:** done
- **Covers:** FR-ACT-01 … FR-ACT-04, FR-ACT-06, NFR-TEST-02, NFR-TEST-03
- **Acceptance criteria:**
  - Pure core decision function (unit-tested) for the four FR-ACT cases: has windows and not focused → raise; focused → `Activate`; no windows or unidentified → `Activate`; `Activate` failed → raise if it has windows, logged at WARN.
  - `StatusNotifierItemProxy` gains `activate(x, y)` and `secondaryActivate(x, y)` returning success or a described error.
  - D-Bus tests with the mock item: calls arrive with coordinates; the `failActivate` mock yields `UnknownMethod` handled as a failure, not an exception.
- **ADRs:** none (the FR-ACT rules leave no alternatives)
- **Commit:** `feat(core): click decision and SNI activation calls (T-017)`
- **Note:** `src/core/clickActivation.js` has `decideClick`, `decideAfterActivateFailure` and `performClick`, which runs the whole sequence with injected `raise` / `activate` and returns the outcome (`raised` / `activated` / `fallback-raised` / `failed`); T-018 supplies the Shell side and logs the outcome. Coordinates are rounded and clamped to `int32`. A vanished item or a destroyed proxy gives a failed result, not an exception.

### T-018: Click handling in the panel

- **Status:** done
- **Covers:** FR-ACT-01 … FR-ACT-05, FR-ACT-07 (hook only), NFR-LOG-05
- **Acceptance criteria:**
  - `src/ui/appActivation.js` executes the T-017 decision: raise and focus through `Shell.App.activate()` (switching workspace if needed) or call `Activate(x, y)` with the icon's screen position.
  - Any panel grab or open menu is released before activating, so the raised window gets keyboard focus.
  - Each click is logged with the outcome (`raised` / `activated` / `fallback-raised` / `failed`) and the desktop ID.
  - A hook for clearing notification counts on click is in place for phase 4 (no-op until then).
- **ADRs:** none (decision per T-017; the one non-public API use is documented in `src/ui/appActivation.js`)
- **Commit:** `feat(ui): click handling in the panel (T-018)`
- **Note:** the icon is now an `St.Button` (primary button only), which ends its own press grab before `clicked`; an open panel menu is closed through `Main.panel.menuManager.activeMenu` (the only non-public API here). The application is the running `Shell.App` whose ID matches the canonical desktop ID case-insensitively; one that is not running has no windows and gets `Activate()`. `TrayManager` gains `entry(itemId)` and `activateItem(itemId, x, y)`. The real click path is exercised by the T-019 integration test; here, the extension was checked to load and run in the headless shell.

### T-019: GTK test application

- **Status:** done
- **Covers:** NFR-TEST-05, FR-ACT-01, FR-ACT-02, NFR-TEST-04 (partial)
- **Acceptance criteria:**
  - `tests/mocks/` GTK app with a real window, a desktop file and an SNI item (reusing the mock item), with options to ignore `Activate()` and to toggle attention/icon from its window.
  - Documented use in the nested shell (`make nested`) for manual checks.
  - Integration test: with the app's window on another workspace, a simulated click on its tray icon raises it (verified via focus / workspace change in the shell log), and with the app focused the click reaches `Activate()`.
- **ADRs:** none
- **Commit:** `test(mocks): GTK test application and activation integration test (T-019)`
- **Note:** clicks are emitted on the icon (`clicked`) by a test-only helper extension (`tests/integration/helper/`, D-Bus `org.example.MstTestHelper`), because GNOME Shell 51 has no command-line switch for unsafe mode and `Eval`; it is installed only into the test's temporary data dir. The test found that `Shell.App.activate()` neither switches workspace nor focuses without an event timestamp, so T-018's raise now uses `Main.activateWindow()` on the most recent window with a round-trip timestamp fallback (and `St.ButtonMask.PRIMARY` replaces the deprecated `ONE`). The test app toggles its window on `Activate()` by visibility, since a headless seat has no keyboard focus. `WITH_TEST_APP=1 make nested` was written but not run (interactive).

**Phase 3 complete.**

---

## Phase 4: Notification dot

Scope simplified on 2026-12-01: instead of counts (FR-CNT, deferred to T-024
after the release), a red dot marks an application that sent a notification
since it was last opened (FR-NDOT).

Exit criteria: a notification for a tray application that is not focused
puts the red dot on its icon, and the dot disappears when the application is
opened; covered by unit and integration tests.

### T-020: Notification observation strategy

- **Status:** done
- **Covers:** FR-NOTIF-01 … FR-NOTIF-03, FR-NOTIF-06, FR-ID-04
- **Acceptance criteria:**
  - ADR, based on a spike in the headless GNOME Shell 51, deciding how notification *arrivals* are observed (Shell message tray signals preferred, alternatives compared) and which non-public API that relies on.
  - The spike checks the `org.freedesktop.Notifications`, `org.gtk.Notifications` and portal routes, and records what identifies the application on each (desktop-entry hint, application ID, sender).
  - The decision states what is read from a notification (no content) and how the observer is released on disable.
- **ADRs:** [0013](adr/0013-notification-arrivals-from-the-message-tray.md)
- **Commit:** `docs(adr): notification arrivals from the message tray (T-020)`
- **Note:** spike in the headless GNOME Shell 51: fdo (with hint, and through the sender's window) and GTK routes give a `NotificationApplicationPolicy` with the desktop ID; unattributed fdo notifications get a generic policy and are ignored; portal from a host process yields nothing (no app ID), to be checked with a real Flatpak in phase 6. ADR accepted by the user on 2026-12-01.

### T-021: Notification dot rules

- **Status:** done
- **Covers:** FR-NDOT-01 … FR-NDOT-05, FR-ATT-03, NFR-PRIV-01
- **Acceptance criteria:**
  - Pure core state (unit-tested): per canonical desktop ID, set on arrival unless the application is focused, cleared when it gets focus, forgotten when its last tray item goes; notifications for applications without a tray item are ignored.
  - The T-016 presentation rule shows the dot for attention-without-icon *or* an unseen notification; still one dot per icon.
  - Tray entries carry the flag so only the affected icon is updated.
- **ADRs:** none
- **Commit:** `feat(core): notification dot rules (T-021)`
- **Note:** `src/core/notificationDots.js` (category NotificationManager) reports `(desktopId, hasDot)`; `TrayManager.setNotificationDot()` updates every entry of that application with the changed key `notificationDot`. The indicator log gains `dotReasons` (`attention`, `notification`). Wiring to real notifications and focus is T-022.

### T-022: Notification observer and focus wiring

- **Status:** done
- **Covers:** FR-NOTIF-01 … FR-NOTIF-04, FR-ID-04, FR-NDOT-01 … FR-NDOT-03, FR-ACT-07, FR-LIFE-02, NFR-LOG-05, NFR-PRIV-04
- **Acceptance criteria:**
  - One module (per the T-020 ADR) observes arrivals and resolves each notification to a canonical desktop ID (hint / app ID, else the sender through FR-ID); it is the only place touching Shell notification internals.
  - Focus changes (`Shell.WindowTracker` `focus-app`) clear the dot; this also covers the click hook of T-018.
  - Arrival, association and dot set/clear are logged with IDs only, never content; everything is released on disable.
- **ADRs:** [0013](adr/0013-notification-arrivals-from-the-message-tray.md)
- **Commit:** `feat(ui): notification observer and focus wiring (T-022)`
- **Note:** the attribution rule is the pure `classifyArrival()` (unit-tested); the observer logs `notification arrived (appId, route, dot=set|already-set|focused|no-tray-item)`. The T-018 click hook placeholder is removed: a click that raises the app focuses it, which clears the dot. Checked to load and release in the headless shell; the end-to-end check is T-023.

### T-023: Notification dot tests with the GTK test app

- **Status:** done
- **Covers:** NFR-TEST-04, NFR-TEST-05, FR-NDOT-01 … FR-NDOT-03
- **Acceptance criteria:**
  - The GTK test app can send notifications through the routes the ADR supports (window buttons and a command-line option), with placeholder text only.
  - Integration test: a notification while the app is not focused shows the dot; focusing the app (tray click) removes it; a notification while focused shows no dot; dots are gone after disable.
- **ADRs:** [0013](adr/0013-notification-arrivals-from-the-message-tray.md)
- **Commit:** `test(mocks): notification dot tests with the GTK test app (T-023)`
- **Note:** the test found that the Shell's own `WindowAttentionSource` ("<app> is ready", posted when the app presents its window after `Activate()` without an activation token) set the dot; the observer now counts only the notification daemons' sources (`FdoNotificationDaemonSource`, `GtkNotificationDaemonAppSource`), and ADR 0013 says so. Stable over repeated runs.

**Phase 4 complete.**

## Phase 5: Polish

Exit criteria: tray icons have the compact pill look (FR-ICON-10 … FR-ICON-12)
at every scale, the overlay and dot stay legible, and repeated enable/disable
and many items leave nothing behind. Screenshots from the headless shell back
the visual checks.

### T-025: Compact pill look and spacing

- **Status:** done
- **Covers:** FR-ICON-08, FR-ICON-10, FR-ICON-11, FR-PANEL-02, FR-ATT-03, FR-NDOT-05
- **Acceptance criteria:**
  - Icons no longer use the theme's `panel-button` frame; `stylesheet.css` gives each icon a round pill (5 px padding, 1 px horizontal margin) and the container no padding or spacing.
  - Icon size is 1.25 × the theme's panel status-icon size, computed from the theme (no hardcoded panel height); the dot and overlay ratios follow the new size.
  - The test helper can save a screenshot of the tray area; the integration test stores one per run (git-ignored) and asserts the pill width, the 2 px gap and the container's position before Quick Settings from actor geometry.
- **ADRs:** none
- **Commit:** `feat(ui): compact pill look for tray icons (T-025)`
- **Note:** the size is CSS only: `icon-size: 1.364em` (1.25 × the theme's `1.091em`), so it follows font size and text scaling; the pill (`St.Button`, centred vertically) is 30 × 30 in the 32 px default panel. Hover arrives in T-026, so until then icons have no hover tint. Measured in the headless shell: pills 30 px, gap 2 px, container index 5, Quick Settings 6.

### T-026: Hover and pressed feedback, light and dark

- **Status:** done
- **Covers:** FR-ICON-12
- **Acceptance criteria:**
  - Hover fills the pill with 10 % white on a dark panel, 10 % black on a light panel; pressed is slightly stronger; no border or shadow.
  - Light and dark come from `stylesheet-dark.css` / `stylesheet-light.css`, which GNOME Shell loads per style variant; nothing is computed at runtime.
  - Verified with screenshots of hovered and pressed states in both variants (headless, by emitting hover and press through the test helper).
- **ADRs:** none
- **Commit:** `feat(ui): hover and pressed feedback for light and dark panels (T-026)`
- **Note:** GNOME Shell loads one extension stylesheet (`stylesheet-<variant>.css`, else `stylesheet.css`) and reloads it on a style switch only if it is a variant file, so both `stylesheet-dark.css` and `stylesheet-light.css` exist and `@import` the shared `stylesheet.css` (St honours `@import`). The light theme draws the overview panel light-on-dark, so `#panel:overview` keeps the white tint. Pressed is 18 % (hover 10 %). The integration test reads the tints back from the theme nodes in dark, light and light-in-overview, and saves a screenshot of each.

### T-027: Scaling, overlay and dot legibility

- **Status:** done
- **Covers:** FR-ICON-05, FR-ICON-09, FR-ICON-10, FR-ATT-03, FR-NDOT-05
- **Acceptance criteria:**
  - The headless integration test runs at scale 1, 2 and 1.25 (fractional): pills stay circles, gaps stay 2 logical px, pixmaps are chosen for the physical size.
  - Overlay (bottom-right) and dot (top-right) never overlap the pill edge or each other on the smallest icon size, and the dot stays visible against light and dark panels (thin contrasting ring if needed).
  - Screenshots for each scale are stored with the run for review.
- **ADRs:** none
- **Commit:** `fix(ui): overlay and dot placement, scaling checks (T-027)`
- **Note:** the virtual monitor is now 2560×1600, the smallest size for which Mutter offers scale 2; scales are applied temporarily with `ApplyMonitorsConfig`. In the logical layout mode the St scale factor stays 1 and the actors' resource scale is whole (2 at 1.25), so the 64 px pixmap is chosen at 1.25 as at 2. The checks found two real bugs, both fixed: overlay and dot were centred (alignment needs `x_expand`/`y_expand` in a BinLayout), and a main layer re-created for a new scale was painted over the overlay (explicit restacking). The activation step now also waits for the app to lose focus after the move, a race that leaving the overview exposed.

### T-028: Cleanup under load

- **Status:** done
- **Covers:** FR-LIFE-02, FR-LIFE-03, NFR-REL-05
- **Acceptance criteria:**
  - Integration test option for 50 enable/disable cycles with several mock items registered, asserting the tray container, icon actors and signal handlers return to zero after each disable (counted through the test helper).
  - 20 mock items registering and leaving in quick succession leave no duplicate or orphaned icons.
  - Run time and actor counts are reported; the default `make test-integration` stays under about 20 s.
- **ADRs:** none
- **Commit:** `test(integration): cleanup under load (T-028)`
- **Note:** signal handlers are counted with `GObject.signal_handlers_block_matched` / `unblock_matched`; D-Bus subscriptions and name watches through the match-rule count from `org.freedesktop.DBus.Debug.Stats` (available in the private `dbus-daemon`). The probe is proven sensitive in the first cycle. Measured: default run about 10 s; `LOAD_CYCLES=50` about 18 s, all 50 disables at baseline (`trayActors=0`, watcher not owned, handlers and 62 match rules as before enable). No leak found.

**Phase 5 complete.**

## Phase 6: Compatibility

Exit criteria: host and Flatpak applications are tested in a nested shell
and their results recorded (NFR-TEST-07); crashes, restarts, disconnects and
malformed data are covered by automated tests; compatibility notes are
published. Snap is covered by `/proc` fixtures only (no snapd on the
development machine; decided with the user on 2026-12-02). Real applications
may be tested in the devkit nested shell (`make nested`) with a manual
checklist (agreed on 2026-12-02).

### T-029: Crashes, restarts and identity races

- **Status:** done
- **Covers:** NFR-REL-01, NFR-REL-04, NFR-REL-05, FR-DISC-06, FR-DISC-07, FR-ID-05
- **Acceptance criteria:**
  - D-Bus tests: an item owner killed with SIGKILL, or exiting while its identity is being resolved, leaves no indicator, cache entry or pending work, and no unlogged error.
  - A restarted application is re-resolved (new PID, same desktop ID) and its dot state is correct.
  - Integration test: crash and restart the GTK test app while a dot is set; exactly one icon afterwards and no stale dot.
- **ADRs:** none
- **Commit:** `fix(dbus): crashes, restarts and identity races (T-029)`
- **Note:** the mock item now also runs as a child process (`tests/dbus/lib/mockProcess.js`) so it can be killed (SIGKILL) or frozen (SIGSTOP). One real flaw found and fixed: an item vanishing while its properties were read logged a WARN for the cancelled read, and a proxy initialized after `destroy()` subscribed to 8 signals that were never released. Identity resolution, dot forgetting and re-registration were already correct; the tests pin them. Integration run 12–13 s, stable over 3 runs.

### T-030: Disconnects and malformed SNI data

- **Status:** done
- **Covers:** NFR-REL-02, NFR-REL-03, FR-LIFE-03
- **Acceptance criteria:**
  - Mock items that reply slowly or never, drop off the bus during a property fetch, or send invalid pixmaps, missing properties or wrong types each get a fallback icon or are ignored with a WARN; the shell never throws.
  - Items re-register after a disable/enable cycle as after a screen lock (the watcher vanishes and reappears), with the mock and the GTK test app.
- **ADRs:** none
- **Commit:** `test(dbus): disconnects and malformed SNI data (T-030)`
- **Note:** no product bug found; the existing normalization, fallback icon and watcher handling held. The item call timeout (5 s) is now injectable for tests; an item that never answers its first `GetAll` is dropped with a WARN and comes back only if it registers again. Mock items gained `reregister` (watcher reappears → register again, as SNI libraries do) and `RawStatusNotifierItem` for arbitrary property types. Re-registration after a disable/enable relies on the application re-registering, except for KDE-style names, which the watcher's bus scan also finds; duplicates from both are ignored. Integration run 15–16 s, stable over 3 runs.

### T-031: Testing real applications (spike and ADR)

- **Status:** done
- **Covers:** NFR-TEST-07, NFR-ENV-06, FR-NOTIF-01
- **Acceptance criteria:**
  - ADR on how real host and Flatpak applications are run against the extension without the live session (headless shell with a private bus plus portal and Flatpak helpers, or the devkit nested shell with a manual checklist).
  - A results template per application: desktop ID, resolution step, raise from another workspace, notification route and ID, dot behaviour.
- **ADRs:** [0014](adr/0014-real-application-testing.md)
- **Commit:** `docs(adr): real-application testing (T-031)`
- **Note:** decided with the user on 2026-12-02: the recorded results come from a manual checklist ([real-apps.md](real-apps.md)) in a real session (the user installs and enables the extension); a host application is optional (none tray-capable installed; host identity is covered by the GTK test app and `/proc` fixtures). The spike in the headless shell found: Flatpaks run on the private bus and still get real `app-flatpak-*.scope` cgroups; fresh profiles do not reach a tray icon unattended (Signal waits on a first-run dialog, Podman Desktop needs X11); a portal notification from the Signal sandbox arrives as `route=GtkNotificationDaemonAppSource appId=org.signal.signal`, which closes the open portal question of T-020.

### T-032: Flatpak and host applications

- **Status:** done
- **Covers:** FR-ID-07, NFR-TEST-07, FR-NOTIF-01, FR-NDOT-01 … FR-NDOT-03
- **Acceptance criteria:**
  - At least Signal and Obsidian (Flatpak, Electron) and one host application are tested and recorded, including the portal notification question left open by T-020.
  - Bugs found are fixed generically (no application-specific logic), each with a regression test (`/proc` fixture or mock).
- **ADRs:** [0014](adr/0014-real-application-testing.md)
- **Commit:** `docs(real-apps): Signal and Obsidian session results (T-032)`
- **Note:** closed with the user's agreement on 2026-12-02 with two gaps. The notification dot was not checked in a real session (no notification could be triggered); the isolated smoke run covers the portal route and attribution, and the dot logic itself is covered by the automated tests. No tray-capable host application is installed; host identity is covered by the GTK test app and `/proc` fixtures (agreed in T-031). Results: Signal 8.36.0 passes icon, raise, focused click (hides to tray), no-window click, restart and screen lock; Obsidian 1.15.1 registers no SNI item. No bugs found. A side finding was two mock items leaked by an older T-030 development run and spinning on CPU, not the extension. They were stopped; the current script closes the fifo writers that kept them alive.

### T-033: Compatibility notes

- **Status:** done
- **Covers:** NFR-ENV-05, NFR-ENV-06, NFR-TEST-07
- **Acceptance criteria:**
  - `docs/compatibility.md` with the results table and known limitations (Wayland only, no XEmbed, no menus, Snap tested with fixtures only), linked from the README.
- **ADRs:** none (summarizes ADRs 0002, 0010, 0011, 0013, 0014)
- **Commit:** `docs: compatibility notes (T-033)`

## Phase 7: Release

Exit criteria: the release ZIP contains only runtime files and passes the
integration test; the README describes what ships; version 0.1.0 is tagged
and published as a GitHub release with the ZIP. Idle cost measurement (T-035)
moved to after the release (decided with the user on 2026-12-02).

### T-034: Package verification

- **Status:** done
- **Covers:** NFR-RELP-03, NFR-DEP-*
- **Acceptance criteria:**
  - `make pack` produces a ZIP containing exactly `RUNTIME_FILES` (no tests, docs, tooling or development files), checked by a script run in `make check`.
  - The headless integration test installs the extension from that ZIP and passes.
- **ADRs:** none
- **Commit:** `test(pack): verify the release ZIP (T-034)`
- **Note:** the ZIP already held exactly the 26 runtime files; no packaging bug. `gnome-extensions install` needs its own `XDG_CACHE_HOME` in the isolated environment (it unpacks there, then moves into place; across file systems the move fails with "Can't recursively copy directory"). Integration run 16 s from the ZIP.

### T-036: User documentation

- **Status:** done
- **Covers:** NFR-ENV-05, NFR-RELP-04
- **Acceptance criteria:**
  - README describes the shipped behaviour instead of planned functionality, with a screenshot of the tray (from the headless shell, test items only).
  - Installation from the release ZIP (`gnome-extensions install`) and troubleshooting: reading the log, another tray already running, an application that shows no icon.
- **ADRs:** none
- **Commit:** `docs(readme): user documentation (T-036)`
- **Note:** the screenshot (`docs/images/tray.png`, not shipped) is the integration test's scale-2 capture: a themed icon, and a pixmap icon with an overlay and the dot. The log level is not user-configurable, so troubleshooting relies on INFO and WARN lines.

### T-037: Release 0.1.0

- **Status:** done
- **Covers:** NFR-RELP-01, NFR-RELP-02, NFR-RELP-04
- **Acceptance criteria:**
  - `[Unreleased]` in `CHANGELOG.md` becomes `[0.1.0]` with the date; `metadata.json` `version-name` and `package.json` `version` are `0.1.0`.
  - Tag `v0.1.0` pushed and a GitHub release created with the ZIP as an asset.
  - Known gap stated in the release notes: the notification dot was not yet checked with a real message in a real session (T-032).

---
- **ADRs:** none
- **Commit:** `chore(release): 0.1.0 (T-037)`
- **Note:** tag `v0.1.0` pushed with `main`. `gh` is not installed on the development machine, so the GitHub release with the ZIP asset is created by the user on the releases page (notes: the `[0.1.0]` section of `CHANGELOG.md`).

## After release

Not picked before Phase 7 is complete.

### T-035: Idle cost check

- **Status:** todo (after release)
- **Covers:** NFR-PERF-01 … NFR-PERF-03
- **Acceptance criteria:**
  - No timers or polling outside event handling (code audit).
  - gnome-shell CPU measured in the headless shell with the tray idle and after many items come and go; `/proc` read only for new bus names. Numbers recorded.

### T-024: Notification and LauncherEntry counts

- **Status:** todo (after release)
- **Covers:** FUT-CNT (FR-CNT-01 … FR-CNT-11)
- **Acceptance criteria:**
  - Numeric badges replace the notification dot: LauncherEntry count first, then the count of outstanding notifications, then the attention dot; `9+` above 9.
  - Notification counting follows arrival, replacement and dismissal; a click clears notification counts only, never LauncherEntry counts.
  - Requirements re-checked against how the FR-NDOT dot was received before starting; detailed into smaller tickets at that point.
