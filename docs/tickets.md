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
Watcher/host, item properties, identity resolution with fake `/proc`, mock SNI application, D-Bus tests.

## Phase 3: Tray UI
Panel placement before Quick Settings, icons, raise-or-activate, attention indicators.

## Phase 4: Counts
LauncherEntry, notification observation, badge priority, click-to-clear.

## Phase 5: Polish
Spacing, badges, overlays, scaling, cleanup verification.

## Phase 6: Compatibility
Real applications (host, Flatpak, Snap), restarts, disconnects, compatibility notes.

## Phase 7: Release
Packaging verification, documentation, first GitHub release.
