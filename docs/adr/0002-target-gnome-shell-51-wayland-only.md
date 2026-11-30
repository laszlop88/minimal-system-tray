# 0002. Target GNOME Shell 51, Wayland only

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-ENV-01, NFR-ENV-02, NFR-ENV-05
- **Related tickets:** T-001

## Context

GNOME Shell's extension-facing internals (panel layout, Quick Settings,
message tray) change between releases. Supporting several versions from the
start multiplies testing work. The development machine runs GNOME Shell 51.1
on Fedora 45. X11 sessions add a second display path (and XEmbed concerns)
that the product does not need.

## Decision

We will target **GNOME Shell 51 only**, on **Wayland only**.
`metadata.json` declares `"shell-version": ["51"]`. X11 is permanently out of
scope. Supporting another GNOME version requires testing it and a new ADR.

## Consequences

- Code may rely on GNOME 51 APIs without compatibility shims.
- The nested-shell workflow uses `gnome-shell --devkit` / `--headless`
  (GNOME 49+), not the removed `--nested`.
- Users on other GNOME versions cannot install the extension until support is
  added deliberately.
