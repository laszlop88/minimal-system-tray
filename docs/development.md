# Development

## Prerequisites

| Tool | Why | Fedora |
|---|---|---|
| GNOME Shell 51 (Wayland) | target runtime | installed |
| `gjs` | D-Bus tests | installed with GNOME |
| `dbus-run-session` | private bus for tests | `dbus-daemon` |
| `gnome-extensions` | packaging, enable/disable | installed with GNOME |
| Node.js ≥ 24, npm | ESLint, unit tests (dev only) | `nodejs` or nvm |
| `make` | commands | `make` |
| `mutter-devkit` | viewer for `make nested` (optional) | `sudo dnf install mutter-devkit` |

First run: `npm install` (or any `make lint`, which installs dev dependencies).

## Commands

| Command | What it does |
|---|---|
| `make lint` | ESLint over the repository |
| `make test` | Unit tests under Node (no GNOME needed), with coverage report |
| `make test-dbus` | D-Bus tests under gjs on a private `dbus-run-session` bus |
| `make check` | `lint` + `test` + `test-dbus` + `check-package`; **must pass before every commit** |
| `make check-package` | Build the ZIP and check it holds exactly the tracked runtime files |
| `make test-integration` | Headless GNOME Shell: enable/disable cycles, log checks (isolated settings) |
| `make nested` | Install, then start an interactive nested GNOME Shell |
| `make install` / `make uninstall` | Copy the runtime files to / remove them from `~/.local/share/gnome-shell/extensions/<uuid>/` |
| `make pack` | Build `build/<uuid>.shell-extension.zip` |
| `make clean` | Remove `build/` and `coverage/` |

Test commands have hard timeouts (60 s; 90 s for integration) so a hang fails
quickly.

## Repository layout

```
metadata.json  extension.js  stylesheet*.css  logger.js   runtime entry points (repo root)
src/core/      pure logic: no gi:// or Shell imports (ADR 0006)
src/dbus/      D-Bus adapters (SNI, LauncherEntry, notifications)
src/system/    /proc and process access
src/ui/        GNOME Shell UI (panel, icons, activation)
tests/unit/    Node unit tests (*.test.js)
tests/dbus/    gjs D-Bus tests (*.test.js) + lib/harness.js
tests/integration/  nested-shell tests
tests/mocks/   mock D-Bus services, mock SNI application
tests/fixtures/     fake /proc trees and other test data
tools/         dev scripts (nested shell, integration runner)
docs/          requirements, ADRs, tickets, guides
```

What ships is defined by `RUNTIME_FILES` in the Makefile (ADR 0007). Adding a
shipped file or directory means updating that list **and** the README install
section.

## Nested GNOME Shell

Never test in your primary session. Two isolated options:

- **Interactive:** `make nested` runs `dbus-run-session gnome-shell --devkit --wayland`.
  The nested shell is shown in the Mutter Development Kit viewer
  (`sudo dnf install mutter-devkit`). Enable the extension from a terminal inside
  the nested session. Note: the nested shell shares your user's dconf settings,
  so enabling the extension there also enables it in your real session at its
  next login; disable it again afterwards if that is not wanted.
  `WITH_TEST_APP=1 make nested` also starts the GTK test application
  (`tests/mocks/gtk-app.js`) inside the nested session once the shell is up;
  see [testing.md](testing.md#gtk-test-application) for manual checks with it.
- **Automated:** `make test-integration` uses
  `gnome-shell --headless --virtual-monitor`, needs no viewer, and isolates
  settings and XDG directories (see [testing.md](testing.md#integration-tests)).

Logs: the nested shell logs to the terminal; your real session logs to the
journal (`journalctl --user -b -g minimal-system-tray`).

## Workflow (step loop)

See [ADR 0009](adr/0009-ticket-file.md).

1. Pick the first `todo` ticket in [tickets.md](tickets.md) and set it to `in-progress`.
2. If it involves a real decision, write an ADR (`docs/adr/`, `/new-adr` in Claude Code).
3. Implement with tests.
4. `make check` until green.
5. Add an entry under `[Unreleased]` in `CHANGELOG.md`.
6. Mark the ticket `done` with its ADR link.
7. One commit per ticket, Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`).

In Claude Code, `/next-step` runs this loop.

## Code style

GNOME Shell style, enforced by ESLint: 4-space indent, single quotes,
semicolons, trailing commas on multiline literals, `camelCase`, `_private`
members, ES2022+ classes; `GObject.registerClass` only for real GObjects (UI
widgets). Every file starts with an SPDX header:

```js
// SPDX-License-Identifier: GPL-3.0-or-later
```

## Versioning and releases

SemVer from 0.1.0. `metadata.json` `version-name` and `package.json`
`version` must match (a unit test checks this). Releases: tag `vX.Y.Z`, attach
the `make pack` ZIP to a GitHub release.
