# Functional requirements

This document is the source of truth for **what** Minimal System Tray does.
Each requirement has a stable ID. Tickets (`docs/tickets.md`), ADRs
(`docs/adr/`), tests and changelog entries refer to these IDs. IDs are never
reused or renumbered; a dropped requirement is marked **Withdrawn**.

Keywords: **must** = required for the initial release; **should** = expected
unless an ADR records why not; **may** = optional.

## Product summary

A small, universal, native GNOME Shell extension that restores a system tray
in the top panel:

- shows every application that publishes a StatusNotifierItem (SNI),
- brings the application forward reliably when its icon is clicked,
- shows when an application needs attention,
- marks an application that sent a desktop notification since it was last
  opened with a small red dot.

It is not a notification manager, launcher, messaging client or replacement for
any part of GNOME Shell.

---

## FR-DISC: Application discovery

| ID | Requirement |
|---|---|
| FR-DISC-01 | The extension must register as a StatusNotifierHost. |
| FR-DISC-02 | The extension must provide the `org.kde.StatusNotifierWatcher` service. It never takes the name over from another owner; while another process owns it, the tray waits in line, shows no indicators and logs a WARN, and it becomes the watcher as soon as the name is free (ADR 0010). |
| FR-DISC-03 | Items registering with the watcher must be discovered automatically, without a predefined application list. |
| FR-DISC-04 | Multiple items from different applications must be supported simultaneously. |
| FR-DISC-05 | Items registering while GNOME Shell is running must be detected. |
| FR-DISC-06 | When an item unregisters or its owner disappears from the bus, its indicator must be removed. |
| FR-DISC-07 | An application that restarts and registers again must be handled as a fresh registration, without duplicate indicators. |
| FR-DISC-08 | No behaviour may depend on hardcoded application names or launch commands. |

## FR-ICON: Indicators and icon rendering

| ID | Requirement |
|---|---|
| FR-ICON-01 | Each registered item must have its own icon in the top panel. |
| FR-ICON-02 | Both `IconName` (resolved through the icon theme) and `IconPixmap` (decoded image data) must be supported. |
| FR-ICON-03 | Icons must update when the application changes them (`NewIcon` and related signals). |
| FR-ICON-04 | Attention icons (`AttentionIconName` / `AttentionIconPixmap`) must be supported. |
| FR-ICON-05 | Overlay icons (`OverlayIconName` / `OverlayIconPixmap`) should be supported where provided. |
| FR-ICON-06 | All registered items must be shown, including those reporting `Passive`. |
| FR-ICON-07 | The application-provided SNI icon is authoritative. No icon database or application-specific icons may be required. Notification icons must never replace tray icons. |
| FR-ICON-08 | Icons must use native St widgets, preserve aspect ratio, stay vertically centered and have no borders or shadows. The look is the compact tray look of FR-ICON-10 … FR-ICON-12, not the theme's generic panel-button frame (revised 2026-12-01). |
| FR-ICON-09 | Rendering must work with HiDPI and fractional scaling, and must not hardcode the panel height or assume a resolution. |
| FR-ICON-10 | **Compact pills:** each icon sits in its own round pill. The icon is drawn at 1.25 × the theme's panel status-icon size (20 px at the default 16 px), with 5 px padding on every side, so the pill is a circle; it never exceeds the panel height. |
| FR-ICON-11 | **Spacing:** neighbouring pills are 2 px apart (1 px margin on each side); the tray container adds no padding or spacing of its own, so the tray reads as one tight group before Quick Settings. |
| FR-ICON-12 | **Hover feedback:** hovering an icon fills its pill with a subtle translucent tint, 10 % white on a dark panel and 10 % black on a light panel, with no border or shadow; pressing it gives a slightly stronger tint. Light and dark follow the Shell's style variant. Icons keep their own colours (no forced symbolic or tinting). |

## FR-PANEL: Panel placement

| ID | Requirement |
|---|---|
| FR-PANEL-01 | The tray must live inside the existing GNOME top panel; it must not create or replace a panel. |
| FR-PANEL-02 | The tray container must be inserted in the right section, immediately before the Quick Settings indicator, located by reference to that actor, not by coordinates or a fixed index. |
| FR-PANEL-03 | Placement logic must be isolated in one module because it relies on GNOME Shell internals. |

## FR-ACT: Application activation

Left-click first resolves the indicator to its application (FR-ID), then:

| ID | Requirement |
|---|---|
| FR-ACT-01 | If the application has windows but is not focused, raise and focus its most recent window through GNOME Shell, switching workspace if needed. SNI `Activate()` is **not** called in this case. |
| FR-ACT-02 | If the application is already focused, call SNI `Activate(x, y)` so the application can apply its own behaviour (for example hide to tray). |
| FR-ACT-03 | If the application has no windows or cannot be identified, call SNI `Activate(x, y)`. |
| FR-ACT-04 | If `Activate()` fails with a D-Bus error, fall back to FR-ACT-01 when the application has windows, and log the failure at WARN. |
| FR-ACT-05 | Any panel grab must be released before activating, so the raised window can take keyboard focus. |
| FR-ACT-06 | Activation must work independently per indicator and require no launch commands. |
| FR-ACT-07 | Opening the application, by a click or any other way, clears its notification dot (FR-NDOT-03). |
| FR-ACT-08 | Middle-click and scroll may be added later; they are not required. |

## FR-ATT: Attention state

| ID | Requirement |
|---|---|
| FR-ATT-01 | The SNI statuses `Active`, `Passive` and `NeedsAttention` must be supported. `Active` and `Passive` show the normal icon. |
| FR-ATT-02 | On `NeedsAttention`, the application's attention icon must be preferred when available. |
| FR-ATT-03 | On `NeedsAttention` without a usable attention icon, a small red dot must be shown in the icon's corner. |
| FR-ATT-04 | The attention indicator must be removed when the status changes, and every attention change must be reflected immediately after the corresponding D-Bus signal. |

## FR-NDOT: Notification dot

A deliberately simple stand-in for counts (FR-CNT, deferred): the dot means
"a notification arrived since you last opened this application", nothing
more. Decided 2026-12-01.

| ID | Requirement |
|---|---|
| FR-NDOT-01 | When a desktop notification arrives for an application that has a tray icon and is not focused, a small red dot is shown on its icon (the same dot as FR-ATT-03). |
| FR-NDOT-02 | A notification arriving while one of the application's windows has focus does not set the dot. |
| FR-NDOT-03 | The dot disappears when the application is opened: any of its windows gets focus (tray click, Alt+Tab, overview, …). |
| FR-NDOT-04 | The dot state is kept per canonical desktop ID, in memory only, and forgotten when the application's last tray item is removed. Notifications for applications without a tray item are ignored. |
| FR-NDOT-05 | Each icon shows one dot at most: it is shown when FR-ATT-03 or FR-NDOT-01 applies. The dot must stay small and visually consistent with GNOME. |
| FR-NDOT-06 | The extension never dismisses, modifies or reads out notifications; dismissing a notification in GNOME does not clear the dot, and the dot does not claim anything was read or unread. |

## FR-CNT: Unread and notification counts (deferred)

**Deferred to after the initial release** (FUT-CNT, ticket T-024); replaced
for now by FR-NDOT. Kept here as the starting point for that work. FR-CNT-10
(badge style) still applies to the dot through FR-NDOT-05.

| ID | Requirement |
|---|---|
| FR-CNT-01 | Each icon shows at most one badge, chosen by priority: (1) LauncherEntry count, (2) desktop notification count, (3) attention red dot. |
| FR-CNT-02 | The extension must listen for `com.canonical.Unity.LauncherEntry` `Update(s app_uri, a{sv} properties)` signals from any sender on any object path, without owning a bus name. |
| FR-CNT-03 | The LauncherEntry `count` (int64) is used only while `count-visible` is true. Other properties (`progress`, `urgent`, …) may be ignored. |
| FR-CNT-04 | `app_uri` (`application://<desktop-id>.desktop`) and the sender must be resolved to the canonical application identity (FR-ID). |
| FR-CNT-05 | Each LauncherEntry sender's bus name must be watched; its count is dropped when the name disappears. |
| FR-CNT-06 | A per-application count of outstanding desktop notifications must be maintained: incremented on arrival, not double-counted on replacement, decremented or cleared on dismissal. |
| FR-CNT-07 | Notifications must be associated with their tray application (FR-ID). |
| FR-CNT-08 | Clicking an application's icon dismisses its desktop notifications and clears its notification count. It must **not** change a LauncherEntry count, which only the application changes. |
| FR-CNT-09 | Badges show the number up to 9 and `9+` above 9, and are hidden at 0. |
| FR-CNT-10 | The badge must stay small and visually consistent with GNOME. |
| FR-CNT-11 | The extension must not claim messages were read; a notification count represents outstanding notifications only. |

## FR-NOTIF: Desktop notification observation

| ID | Requirement |
|---|---|
| FR-NOTIF-01 | Notifications delivered through `org.freedesktop.Notifications`, `org.gtk.Notifications` and `org.freedesktop.portal.Notification` (via GNOME Shell) should all be observed. |
| FR-NOTIF-02 | Observing notifications already handled by GNOME Shell is the preferred approach where the target version offers a suitable integration point. The final approach is recorded in an ADR. |
| FR-NOTIF-03 | Notification observation must be isolated in one module, since GNOME Shell's notification internals are not a stable API. |
| FR-NOTIF-04 | Notification data is supplementary; SNI remains the only source of tray indicators. |
| FR-NOTIF-05 | The latest notification title and sender may be retained **in memory only**, for possible future UI. |
| FR-NOTIF-06 | For FR-NDOT only the arrival of a notification and its application are needed; replacement and dismissal need not be tracked. |

## FR-ID: Application identity

Every tray item, notification and LauncherEntry sender resolves to one
**canonical desktop ID**, compared in lowercase. Tray, counts and activation all
use it.

| ID | Requirement |
|---|---|
| FR-ID-01 | A D-Bus sender is resolved by trying, in order: bus name → PID (`GetConnectionUnixProcessID`); PID → `Shell.WindowTracker` application; `/proc/<pid>/cgroup` scope (`app-flatpak-<appid>-*.scope`, `app-gnome-<desktop-id>-*.scope`, `snap.<name>.*`); `/proc/<pid>/root/.flatpak-info` `[Application] name=`. |
| FR-ID-02 | If those fail, walk up parent processes (`/proc/<pid>/stat` ppid) and repeat FR-ID-01 for each ancestor (needed for helper processes that register the tray item). |
| FR-ID-03 | Last resort: normalize the SNI `Id` or `Title` and look it up through `Shell.AppSystem`. |
| FR-ID-04 | A notification is resolved by its `desktop-entry` hint or GTK/portal application ID; if absent, by resolving its sender (FR-ID-01..03). |
| FR-ID-05 | The resolved identity is cached per bus name, dropped when the name disappears, and re-resolved when an application registers again. |
| FR-ID-06 | The step that succeeded must be logged. |
| FR-ID-07 | Identity resolution must work for host, Flatpak, Snap and multi-process (for example Electron) applications. |
| FR-ID-08 | No application-specific matching logic may live in generic components. A user-configured mapping is a future option (FUT-CFG). |

## FR-LIFE: Extension lifecycle

| ID | Requirement |
|---|---|
| FR-LIFE-01 | The extension must be enabled and disabled through standard GNOME Extensions tooling. |
| FR-LIFE-02 | On disable, all D-Bus registrations, signal subscriptions, bus-name watches, caches, actors and timers must be released. |
| FR-LIFE-03 | Repeated enable/disable cycles must not leak resources or duplicate indicators. |

## FR-INST: Installation

| ID | Requirement |
|---|---|
| FR-INST-01 | The extension installs into `~/.local/share/gnome-shell/extensions/minimal-system-tray@laszlop88.github.io/`, the directory name matching the UUID. |
| FR-INST-02 | Manual installation by copying the runtime files must be documented in the README. |
| FR-INST-03 | A packaged ZIP (`gnome-extensions pack`) must be installable with `gnome-extensions install`. |

---

## Delivery phases

Direction only; the actionable breakdown lives in `docs/tickets.md`.

1. **Infrastructure**: skeleton, logging, test layers, install and packaging.
2. **SNI discovery**: watcher/host, item properties, identity resolution, mock SNI application.
3. **Tray UI**: panel placement, icons, activation, attention.
4. **Notification dot**: notification observation, dot on arrival, cleared when the application is opened.
5. **Polish**: spacing, badges, overlays, scaling, cleanup verification.
6. **Compatibility**: real applications (host, Flatpak, Snap), restarts, disconnects.
7. **Release**: packaging, documentation, first GitHub release.

## Out of scope (initial release)

- Application-specific integrations of any kind: presence, unread counts read
  from an application's API or data, plugins, patches, launch commands.
- DBusMenu, application context menus, submenus, media controls.
- X11 sessions (permanently), XEmbed, legacy trays, applications without SNI.
- Notification history, persistence, synchronization, replies, real unread
  tracking, reading application databases.
- Numeric counts: LauncherEntry counts and notification counts (FUT-CNT).
- A custom or replacement panel, replacing Quick Settings, custom panel height,
  user-configurable placement, custom themes, popovers, a tray management window.

## Future (not planned for the initial release)

| ID | Idea |
|---|---|
| FUT-CNT | Numeric badges: LauncherEntry counts and outstanding-notification counts with priority, `9+` capping and click-to-clear (FR-CNT-01…11). Ticket T-024. |
| FUT-MENU | DBusMenu support for native application menus; the most likely first addition after release. |
| FUT-NOTIF | Richer notification presentation: avatars, latest sender/title, optional previews, popovers. |
| FUT-ICON | Middle-click, scroll, attention animations, richer overlays, configurable spacing, optional hiding of `Passive` items, LauncherEntry `progress` / `urgent`. |
| FUT-XEMBED | XEmbed tray support for older applications under Wayland. |
| FUT-CFG | User settings: toggles for notification/LauncherEntry counts, badge style, hide passive, spacing, dismissal behaviour, manual identity mapping, previews, log level. |
| FUT-PRIV | Per-application notification visibility, exclusions, automatic count expiry. |
| FUT-APPS | Optional application-specific integrations, kept independent of the core tray. |
| FUT-DIST | extensions.gnome.org submission, Fedora COPR packaging, additional GNOME versions. |
