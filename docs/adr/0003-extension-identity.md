# 0003. Extension identity

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** FR-INST-01, NFR-LOG-04
- **Related tickets:** T-001

## Context

The extension UUID is baked into the install path, packaging, the Makefile,
documentation and (later) GSettings. GNOME requires the UUID to look like an
e-mail address and to match the installation directory name. Changing it later
breaks existing installations.

## Decision

| Item | Value |
|---|---|
| UUID | `minimal-system-tray@laszlop88.github.io` |
| Display name | Minimal System Tray |
| GSettings schema ID (when one is added) | `org.gnome.shell.extensions.minimal-system-tray` |
| Log prefix | `[minimal-system-tray]` |
| D-Bus names owned by tests | `io.github.laszlop88.MinimalSystemTray.*` |

The UUID domain is derived from the public GitHub account that hosts the
repository.

## Consequences

The values above are fixed. `tests/unit/metadata.test.js` guards the UUID.
