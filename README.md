# Minimal System Tray

A small, native system tray for the GNOME Shell top panel.

> **Status: in development.** The repository currently contains the project
> infrastructure and an extension skeleton; tray functionality is being built
> step by step (see [docs/tickets.md](docs/tickets.md)).

## Goal

GNOME does not show a traditional system tray. Applications such as Signal,
Discord, Slack, Zoom or VLC keep running in the background, but their tray
icons are not visible. Minimal System Tray restores that, and nothing more:

**a small, universal, native GNOME system tray with useful notification awareness.**

It is not a notification manager, launcher or messaging client, and it does
not replace any part of GNOME Shell.

## Planned functionality

- **Automatic discovery** of every application that publishes a
  StatusNotifierItem (SNI) tray icon. No per-application configuration, and
  idle (`Passive`) items are shown too.
- **Native icons** in the top panel, immediately before Quick Settings, using
  the application's own icon (theme name or pixmap), with HiDPI and fractional
  scaling support.
- **Reliable click to raise:** clicking an icon brings the application's
  window forward, even on another workspace and even if the application
  ignores the tray protocol's activate request. Clicking an already focused
  application lets it handle the click itself (for example hide to tray).
- **Attention indicator:** a small red dot (or the application's attention
  icon) when an application requests attention.
- **Notification dot:** a small red dot when an application sent a desktop
  notification since you last opened it; it disappears when you open the
  application. (Numeric unread counts are planned for after the first
  release.)
- **Correct application matching** for host, Flatpak, Snap and Electron
  applications.
- **Private and light:** event-driven, no network access, no daemon, no
  runtime dependencies beyond GNOME Shell; notification content is never
  stored or logged.

Not planned for the first release: application context menus (DBusMenu),
X11/XEmbed, application-specific integrations.

## Requirements

- GNOME Shell **51**, **Wayland** session.
- Nothing else at runtime.
- Only one system tray implementation enabled at a time. If another tray
  extension already provides the tray service, Minimal System Tray stays empty
  (and logs a warning) until that one is disabled.

Tested applications and known limitations (no XEmbed, no menus, Snap tested
with fixtures only) are listed in [docs/compatibility.md](docs/compatibility.md).

## Installation (manual)

The extension UUID is `minimal-system-tray@laszlop88.github.io`; the install
directory name must match it.

### Copy the files

From a checkout of this repository (or an extracted release ZIP):

```bash
EXT_DIR=~/.local/share/gnome-shell/extensions/minimal-system-tray@laszlop88.github.io

rm -rf "$EXT_DIR"
mkdir -p "$EXT_DIR"
cp -r metadata.json extension.js stylesheet.css stylesheet-dark.css stylesheet-light.css logger.js src "$EXT_DIR"/
```

From a checkout, `make install` does the same (it copies exactly these files).

### Enable

GNOME Shell on Wayland only discovers new extensions at login:

1. Log out and log back in.
2. Enable the extension:

   ```bash
   gnome-extensions enable minimal-system-tray@laszlop88.github.io
   ```

### Check

```bash
gnome-extensions info minimal-system-tray@laszlop88.github.io
journalctl --user -b -g 'minimal-system-tray'   # extension log messages
```

### Uninstall

```bash
gnome-extensions disable minimal-system-tray@laszlop88.github.io
rm -rf ~/.local/share/gnome-shell/extensions/minimal-system-tray@laszlop88.github.io
```

(or `make uninstall`), then log out and back in.

## Development

- [docs/development.md](docs/development.md): setup, commands, nested shell, workflow
- [docs/testing.md](docs/testing.md): test layers and how to run them
- [docs/requirements/](docs/requirements/): functional and non-functional requirements
- [docs/adr/](docs/adr/): architecture decision records
- [docs/tickets.md](docs/tickets.md): implementation steps
- [CHANGELOG.md](CHANGELOG.md)

## License

[GPL-3.0-or-later](LICENSE).
