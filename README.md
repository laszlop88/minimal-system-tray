# Minimal System Tray

A small, native system tray for the GNOME Shell top panel.

![Two tray icons next to the network and battery icons in the top panel](docs/images/tray.png)

*Two test items in the headless test shell at scale 2: a themed icon, and a
pixmap icon with the application's overlay icon and the red dot.*

> **Status:** version 0.1.0, the first release. GNOME Shell 51 on Wayland
> only. See [docs/compatibility.md](docs/compatibility.md) for what has been
> tested.

## Goal

GNOME does not show a traditional system tray. Applications such as Signal,
Discord, Slack, Zoom or VLC keep running in the background, but their tray
icons are not visible. Minimal System Tray restores that, and nothing more:

**a small, universal, native GNOME system tray with useful notification awareness.**

It is not a notification manager, launcher or messaging client, and it does
not replace any part of GNOME Shell.

## Features

- **Automatic discovery** of every application that publishes a
  StatusNotifierItem (SNI) tray icon, including libappindicator and Ayatana
  applications. No per-application configuration, and idle (`Passive`) items
  are shown too.
- **Native icons** in the top panel, immediately before Quick Settings, using
  the application's own icon (theme name or pixmap), with HiDPI and fractional
  scaling support.
- **Reliable click to raise:** clicking an icon brings the application's
  window forward, even on another workspace and even if the application
  ignores the tray protocol's activate request. Clicking an already focused
  application lets it handle the click itself (Signal, for example, hides to
  the tray), and clicking an application with no window asks it to show one.
- **Attention indicator:** the application's attention icon, or a small red
  dot, when an application requests attention.
- **Notification dot:** a small red dot when an application sent a desktop
  notification since you last opened it; it disappears when you open the
  application, by its icon or any other way.
- **Correct application matching** for host, Flatpak, Snap and Electron
  applications, without application-specific rules.
- **Private and light:** event-driven, no network access, no daemon, no
  settings, no runtime dependencies beyond GNOME Shell; notification content
  is never stored or logged.

Not in this release: application menus (right-click does nothing), numeric
unread counts, X11/XEmbed icons, application-specific integrations.

## Requirements

- GNOME Shell **51**, **Wayland** session.
- Nothing else at runtime.
- Only one system tray implementation enabled at a time. If another tray
  extension already provides the tray service, Minimal System Tray stays empty
  (and logs a warning) until that one is disabled.

Tested applications and known limitations (no XEmbed, no menus, Snap tested
with fixtures only) are listed in [docs/compatibility.md](docs/compatibility.md).

## Installation

The extension UUID is `minimal-system-tray@laszlop88.github.io`.

### From a release ZIP

1. Download `minimal-system-tray@laszlop88.github.io.shell-extension.zip`
   from the [releases page](https://github.com/laszlop88/minimal-system-tray/releases).
2. Install it:

   ```bash
   gnome-extensions install --force minimal-system-tray@laszlop88.github.io.shell-extension.zip
   ```

3. Log out and log back in (GNOME Shell on Wayland only discovers new
   extensions at login).
4. Enable it, in the Extensions app or with:

   ```bash
   gnome-extensions enable minimal-system-tray@laszlop88.github.io
   ```

### From a checkout

```bash
make install
```

This copies exactly the runtime files (`metadata.json`, `extension.js`,
`stylesheet.css`, `stylesheet-dark.css`, `stylesheet-light.css`, `logger.js`,
`src`) to `~/.local/share/gnome-shell/extensions/minimal-system-tray@laszlop88.github.io`.
Then log out and in, and enable it as above.

### Check

```bash
gnome-extensions info minimal-system-tray@laszlop88.github.io   # State: ACTIVE
```

### Uninstall

```bash
gnome-extensions uninstall minimal-system-tray@laszlop88.github.io
```

(or `make uninstall` from a checkout), then log out and back in.

## Troubleshooting

**Reading the log.** Every message starts with `[minimal-system-tray]` and
contains only IDs, bus names, PIDs and counts, never notification content:

```bash
journalctl --user -b -o short-precise _COMM=gnome-shell | grep -F '[minimal-system-tray]'
# if that shows nothing, drop --user
```

Each tray icon goes through `item registered`, `application identity
resolved (… desktopId=… step=…)` and `tray icon shown`. Errors and problems
are logged as `WARN` or `ERROR`.

**The tray stays empty, and the log says `another process owns the watcher
name; waiting in line`.** Another tray extension or program provides the tray
service. Disable it; Minimal System Tray takes over and shows the icons
without a restart.

**An application shows no icon.** If there is no `item registered` line when
the application starts, it has not published a tray icon: check its settings
for a tray or "minimize to tray" option (Signal has one, Obsidian has none).
Applications that only support the old X11/XEmbed tray are not supported.
If the item is registered but no icon appears, please open an issue with the
log lines.

**Clicking an icon does not bring the window to the front.** If the log says
`outcome=activated`, the application was asked to show itself, and some
applications only answer with an "… is ready" notification. Clicking a second
time, once a window exists, raises it.

## Development

- [docs/development.md](docs/development.md): setup, commands, nested shell, workflow
- [docs/testing.md](docs/testing.md): test layers and how to run them
- [docs/requirements/](docs/requirements/): functional and non-functional requirements
- [docs/adr/](docs/adr/): architecture decision records
- [docs/tickets.md](docs/tickets.md): implementation steps
- [CHANGELOG.md](CHANGELOG.md)

## License

[GPL-3.0-or-later](LICENSE).
