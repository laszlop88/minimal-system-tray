# 0006. Pure core layer with dependency injection

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-ARCH-01, NFR-ARCH-02, NFR-ARCH-03, NFR-TEST-02
- **Related tickets:** T-001

## Context

Unit tests run under Node (ADR 0005), which cannot load `gi://` or
`resource:///org/gnome/shell/...` modules. Most of the interesting logic
(registry, identity resolution, count priority, activation decisions) does not
inherently need GNOME.

## Decision

- `src/core/**` and `logger.js` are pure JavaScript. ESLint's
  `no-restricted-imports` rejects `gi://` and `resource://` imports there.
- Core modules receive their collaborators as constructor arguments: logger,
  process information (`/proc` reader, PID lookup), Shell lookups (window
  tracker, app system), clocks/timers where needed.
- `src/dbus`, `src/system` and `src/ui` may use `gi://` and Shell modules. They
  stay thin: anything decidable without GNOME is pushed into core.
- `extension.js` is the composition root that wires real implementations.

## Consequences

Core logic is fully unit-testable with plain fakes. Adapters in the other
layers need D-Bus or integration tests. The interfaces between layers have to
be designed explicitly, which adds a little upfront work per module.
