# CLAUDE.md

## Purpose

Minimal System Tray is a GNOME Shell 51 (Wayland-only) extension in GJS: a
small, native system tray in the top panel that discovers StatusNotifierItem
applications, raises them on click, and shows attention and unread badges.

The source of truth for behaviour is `docs/requirements/functional.md` and
`docs/requirements/non-functional.md` (stable IDs such as `FR-ACT-01`,
`NFR-PRIV-04`). Decisions live in `docs/adr/`; work items in `docs/tickets.md`.

## Never

- Never commit, quote, link to or summarize `definition.md`. It is a local,
  git-ignored input. Use `docs/requirements/` instead.
- Never consult, copy, adapt or mention code from other tray extensions. All
  code is written for this project from its requirements.
- Never add network access, a daemon, compiled binaries, or any runtime
  dependency beyond GNOME Shell / GJS (NFR-NET-01, NFR-DEP-*).
- Never add application-specific logic (names, launch commands, icons) to
  generic components (FR-DISC-08, NFR-ARCH-05).
- Never install, enable or test the extension in the user's live desktop
  session on your own. Use `make test-dbus`, `make test-integration` or
  `make nested`.
- Never bypass the pre-commit check (`--no-verify`, editing the hook,
  skipping `make check`). Never `git push` unless asked.

## Architecture rules

- Layers (ADR 0006): `src/core` = pure JS logic; `src/dbus` = D-Bus adapters;
  `src/system` = `/proc` / process access; `src/ui` = GNOME Shell UI.
  `extension.js` is the composition root.
- `src/core/**` and `logger.js` must not import `gi://` or `resource://`
  (ESLint enforces). Inject collaborators via constructors instead.
- Push every decision that doesn't need GNOME into `src/core` so it is unit
  tested under Node.
- D-Bus details never reach `src/ui`; the UI consumes normalized state.
- Each use of non-public GNOME Shell API is isolated in one module and
  documented there (panel placement, notification observation).
- Every resource acquired on enable must be released on disable (FR-LIFE-02):
  register it with the `CleanupTracker` (`src/core/cleanupTracker.js`) right
  where it is acquired, e.g. `tracker.add('SNI watcher name', () => Gio.bus_unown_name(id))`.
  Use the returned release function for resources freed earlier.

## Privacy

- Never log notification bodies, previews, sender names, or process command
  lines (NFR-PRIV-04). IDs, bus names, object paths, PIDs and counts are fine.
- Keep notification data in memory only; never write it to disk.
- Test fixtures must never contain real message content.

## Logging

- Always log through `logger.js` (`createLogger(category)`); never call
  `console.*` / `log()` directly in modules.
- Categories: Extension, TrayManager, PanelPlacement, AppActivation,
  AppIdentity, SNIWatcher, SNIItem, LauncherEntry, NotificationManager,
  NotificationCounter, TrayIcon.
- API: `const log = createLogger('SNIItem'); log.warn('Activate() failed',
  {operation: 'activate', appId, busName, objectPath, pid, error: e});`
  Context is a flat object; `error` gets a structured description.
- High-frequency protocol events go to DEBUG, with lazy arguments:
  ``log.debug(() => `props ${JSON.stringify(p)}`)``. Never format eagerly.
- Context keys `body`, `summary`, `title`, `sender`, `senderName`, `preview`,
  `message`, `text`, `cmdline`, `commandLine`, `argv` are always redacted. Use
  specific non-sensitive names (e.g. `sniId`, `caller` for a D-Bus sender) for values you need to see, and
  never put notification content under any key.
- Caught errors are always logged with context; never swallow them.

## Step loop (ADR 0009)

1. Take the first `todo` ticket in `docs/tickets.md`; mark it `in-progress`.
2. If it involves a real decision (alternatives, unstable API), write an ADR
   first (`/new-adr`) and get the user's agreement on it.
3. Implement with tests (unit for core, D-Bus for adapters).
4. `make check` until green; fix failures, don't weaken tests or lint rules to pass.
5. Add a line under `## [Unreleased]` in `CHANGELOG.md` (Keep a Changelog).
6. Mark the ticket `done`, linking its ADR(s).
7. One commit per ticket. Only the current phase is detailed in the ticket
   file; when a phase ends, propose the next phase's tickets to the user.

`/next-step` runs this loop.

## Commands

| Command | Use |
|---|---|
| `make lint` | ESLint |
| `make test` | Node unit tests (`tests/unit/**/*.test.js`) |
| `make test-dbus` | gjs D-Bus tests on a private bus (`tests/dbus/*.test.js`) |
| `make check` | lint + test + test-dbus + check-package; required before every commit (hook-enforced) |
| `make check-package` | build the ZIP and check it holds exactly the tracked runtime files |
| `make test-integration` | headless nested shell tests from the release ZIP (slow, not in check) |
| `make nested` | interactive nested shell (needs `mutter-devkit`); ask first |
| `make install` / `make pack` | copy to extensions dir / build ZIP |

Shipped files are listed once in `RUNTIME_FILES` (Makefile). When adding a
shipped file or directory, update that list and the README install section.

## Style

- GNOME Shell style (ESLint enforced): 4 spaces, single quotes, semicolons,
  trailing commas on multiline, camelCase, `_private` members, ES modules,
  ES2022+ classes, `GObject.registerClass` only for real GObjects.
- Every source file starts with `// SPDX-License-Identifier: GPL-3.0-or-later`
  (`/* … */` in CSS, `#` in shell).
- Relative imports include the `.js` extension.
- Keep `metadata.json` `version-name` equal to `package.json` `version`.

## Commits

- Conventional Commits: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`.
  Reference the ticket, e.g. `feat(logger): central logger (T-002)`.
- Commit directly to `main`, one commit per ticket. Never push unless asked.
- The `PreToolUse` hook runs `make check` on `git commit` and blocks on
  failure: read the output, fix the cause, commit again.
