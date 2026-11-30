# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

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
- Claude Code configuration: `CLAUDE.md`, permissions, a pre-commit hook that
  runs `make check`, and `/new-adr` and `/next-step` skills.
