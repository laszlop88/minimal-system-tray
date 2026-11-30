# Non-functional requirements and guidelines

Stable IDs as in [functional.md](functional.md). These apply to every change.

## NFR-ENV: Environment and compatibility

| ID | Requirement |
|---|---|
| NFR-ENV-01 | Target **GNOME Shell 51** only (ADR 0002). Each additional version is added deliberately, with its own ADR, after testing. |
| NFR-ENV-02 | **Wayland only.** X11 sessions are not supported and will not be. |
| NFR-ENV-03 | Implementation language is JavaScript (ES modules) on GJS, using GNOME Shell's St toolkit. No HTML layer or external UI framework. |
| NFR-ENV-04 | Avoid Fedora-specific assumptions in runtime code. |
| NFR-ENV-05 | Supported GNOME Shell versions are declared in `metadata.json` and documented in the README; only tested versions are declared. |
| NFR-ENV-06 | Behaviour should be verified with multiple display scaling settings and with host, Flatpak and Snap applications. |

## NFR-DEP: Dependencies and footprint

| ID | Requirement |
|---|---|
| NFR-DEP-01 | At runtime the extension requires only GNOME Shell / GJS and libraries of the target GNOME environment. |
| NFR-DEP-02 | No Node.js, npm, Python, compiled binaries, background daemon, system-wide changes or GNOME Shell modifications at runtime. |
| NFR-DEP-03 | Development tools (Node, ESLint, test harnesses) are separate from runtime and never shipped. |
| NFR-DEP-04 | Runs entirely inside GNOME Shell. |

## NFR-NET: Network

| ID | Requirement |
|---|---|
| NFR-NET-01 | The extension must never open network connections. It uses only the local session bus, GNOME Shell and the local `/proc` filesystem. |

## NFR-PRIV: Privacy

| ID | Requirement |
|---|---|
| NFR-PRIV-01 | Notification data is kept in memory only; message contents and sender information are never written to disk. |
| NFR-PRIV-02 | Notification data never leaves the local desktop session. |
| NFR-PRIV-03 | Message previews are not shown in the top panel. |
| NFR-PRIV-04 | Logs never contain notification bodies, message previews, sender names or full process command lines. |
| NFR-PRIV-05 | Process information read from `/proc` is used in memory only, never persisted or transmitted. |
| NFR-PRIV-06 | Captured diagnostic output that contains message text (for example `dbus-monitor` captures) must never be committed. |

## NFR-LOG: Logging

| ID | Requirement |
|---|---|
| NFR-LOG-01 | All modules log through the single shared `logger.js`; no module writes its own log output. |
| NFR-LOG-02 | Output goes to the GNOME Shell journal through GJS logging facilities. No log files and no external logging service. |
| NFR-LOG-03 | Levels: DEBUG, INFO, WARN, ERROR. INFO is the level in use; there is no user-facing switch for DEBUG (developers may change the level in code while debugging). |
| NFR-LOG-04 | Every message carries the prefix `[minimal-system-tray]` and a category from: Extension, TrayManager, PanelPlacement, AppActivation, AppIdentity, SNIWatcher, SNIItem, LauncherEntry, NotificationManager, NotificationCounter, TrayIcon. |
| NFR-LOG-05 | Significant events are logged: init/shutdown; D-Bus service registration; item registration/removal; property retrieval; identity resolution and the step that succeeded; icon creation/removal; activation (raised vs `Activate()`); icon/attention changes; LauncherEntry updates and sender loss; notification arrival/replacement/dismissal and association; panel integration/cleanup; D-Bus connection changes. |
| NFR-LOG-06 | High-frequency protocol events (property updates and similar) are DEBUG only. |
| NFR-LOG-07 | Caught errors are logged with: message, type/name, stack, module, operation, and where available application ID, D-Bus service and object path, PID, GLib error domain and code. Both JS exceptions and GLib/Gio errors are supported. |
| NFR-LOG-08 | Errors are never silently swallowed. Recoverable errors are logged and handled without disabling the extension. |
| NFR-LOG-09 | No expensive formatting when DEBUG is off. Logging failures must never affect functionality. |
| NFR-LOG-10 | Additional log destinations can be added without changing other modules. |

## NFR-PERF: Performance

| ID | Requirement |
|---|---|
| NFR-PERF-01 | Minimal CPU and memory use. Event-driven; no continuous polling. |
| NFR-PERF-02 | Update icons only when necessary; avoid unnecessary image decoding; do not retain notification images longer than needed. |
| NFR-PERF-03 | Read `/proc` only when resolving a new bus name, and cache the result. |

## NFR-REL: Reliability

| ID | Requirement |
|---|---|
| NFR-REL-01 | Handle applications starting, stopping, crashing and restarting. |
| NFR-REL-02 | Handle D-Bus disconnections and registration failures gracefully. |
| NFR-REL-03 | Handle missing icons and malformed or incomplete SNI, notification and LauncherEntry data. |
| NFR-REL-04 | Handle processes that exit during identity resolution. |
| NFR-REL-05 | No duplicate indicators and no duplicate notification counting. |

## NFR-ARCH: Architecture and maintainability

| ID | Requirement |
|---|---|
| NFR-ARCH-01 | Three separated layers: **core** (`src/core`: state, registry, identity, counters; pure JavaScript), **D-Bus** (`src/dbus`), **GNOME Shell UI** (`src/ui`), plus **system** access (`src/system`, for example `/proc`). |
| NFR-ARCH-02 | `src/core` and `logger.js` must not import `gi://` or GNOME Shell modules (ADR 0006, enforced by ESLint). Their dependencies are injected. |
| NFR-ARCH-03 | D-Bus details do not leak into the UI; the UI consumes normalized indicator state. |
| NFR-ARCH-04 | Every use of non-public GNOME Shell API is isolated in one module and documented. |
| NFR-ARCH-05 | No application-specific logic in generic components. |
| NFR-ARCH-06 | Keep the implementation small; no external runtime dependencies. |
| NFR-ARCH-07 | `metadata.json`, `extension.js`, `stylesheet.css` and `logger.js` stay at the repository root; tests, tools, docs and packaging stay out of the installed extension. |
| NFR-ARCH-08 | The architecture must allow the FUT-* features without a redesign. |

## NFR-TEST: Testing

| ID | Requirement |
|---|---|
| NFR-TEST-01 | Testing never requires restarting or using the primary desktop session. |
| NFR-TEST-02 | **Unit tests** (Node, `node:test`) cover core logic without GNOME Shell or a graphical session: registration/removal, duplicates, counters, replacement/dismissal, count priority, `9+` capping, SNI parsing, state transitions, identity resolution on a fake `/proc` tree (host `app-gnome-*`, Flatpak cgroup and `.flatpak-info`, Snap, parent-process walk, `Id`/`Title` fallback), the activation decision for every FR-ACT case, notification association, error handling, logging. |
| NFR-TEST-03 | **D-Bus tests** (gjs under `dbus-run-session`, private bus) with mock services cover: SNI register/unregister, multiple applications, property and icon changes, attention changes, activation including `Activate()` failure, LauncherEntry updates / `count-visible` / sender loss, disconnections, restarts, invalid properties, notification arrival/dismissal. |
| NFR-TEST-04 | **Integration tests** run in a nested (headless or devkit) GNOME Shell: init/shutdown, panel placement before Quick Settings, rendering, attention and count badges, raising a window on another workspace, dynamic updates, cleanup, repeated enable/disable. |
| NFR-TEST-05 | A standalone GTK mock SNI application simulates registration, icon/status changes, attention, activation (including ignoring `Activate()`), LauncherEntry counts and multiple indicators. |
| NFR-TEST-06 | Lint, unit and D-Bus tests run with one command (`make check`), which must pass before every commit (ADR 0008). |
| NFR-TEST-07 | Before release, real applications are tested and the results recorded: resolved desktop ID and resolution step, raising from another workspace, LauncherEntry support, notification route and ID. |

## NFR-RELP: Release and versioning

| ID | Requirement |
|---|---|
| NFR-RELP-01 | Semantic Versioning, starting at 0.1.0. `metadata.json` `version-name` and `package.json` `version` stay equal. |
| NFR-RELP-02 | `CHANGELOG.md` follows Keep a Changelog; every user-visible or repository-setup change adds an entry under `[Unreleased]`. |
| NFR-RELP-03 | Packaging uses `gnome-extensions pack` and ships only the runtime files; the ZIP installs without development dependencies. |
| NFR-RELP-04 | Releases are distributed as GitHub release assets, tagged `vX.Y.Z`. |
| NFR-RELP-05 | License: GPL-3.0-or-later (ADR 0004). All code is original to this project. |
