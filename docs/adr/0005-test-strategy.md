# 0005. Test strategy: Node unit tests, gjs D-Bus tests, nested shell

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-TEST-01 … NFR-TEST-06
- **Related tickets:** T-001, T-005

## Context

Three kinds of behaviour need testing: pure logic (state, identity, counts),
D-Bus protocol behaviour, and GNOME Shell integration. Code that imports
`gi://` modules only runs under gjs. `jasmine-gjs` is not packaged in
Fedora 45. Tests must never touch the primary desktop session.

Options considered for unit tests: a home-grown harness under gjs (one
runtime), Node's built-in runner (separate runtime, forces a clean pure-core
boundary), vendoring jasmine-gjs (maintenance burden).

## Decision

| Layer | Runtime | Location | Command |
|---|---|---|---|
| Unit | Node 24, `node:test` + `node:assert/strict`, built-in coverage (no threshold yet) | `tests/unit/**/*.test.js` | `make test` |
| D-Bus | gjs with a minimal harness (`tests/dbus/lib/harness.js`), on a private bus via `dbus-run-session` | `tests/dbus/*.test.js`, mocks in `tests/mocks/` | `make test-dbus` |
| Integration | headless GNOME Shell (`--headless --virtual-monitor`) on a private bus | `tests/integration/` | `make test-integration` |
| Manual | interactive nested shell via `gnome-shell --devkit` (needs `mutter-devkit`) | n/a | `make nested` |

- The D-Bus runner refuses to run on the user's session bus.
- D-Bus tests set `GIO_USE_VFS=local` so the private bus does not activate gvfs.
- Fixtures (fake `/proc` trees, captured property sets) live in
  `tests/fixtures/` and must never contain real message content.

## Consequences

- Unit tests are fast and need no GNOME. They require core code to be free of
  `gi://` imports (ADR 0006).
- Two test styles exist (Node and gjs); the gjs harness is intentionally tiny.
- Integration tests are slower and are not part of `make check`.
