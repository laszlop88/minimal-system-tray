# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-ARCH-04
- **Related tickets:** T-001

## Context

The extension is built step by step, with several decisions that depend on
GNOME Shell internals (panel placement, notification observation) and that
will need revisiting when GNOME changes. The reasoning behind them must
survive beyond a single development session.

## Decision

We will record significant decisions as Architecture Decision Records in
`docs/adr/NNNN-kebab-title.md`, using a light Nygard format
([template.md](template.md)): Status, Date, Related requirements, Related
tickets, Context, Decision, Consequences.

- Numbers are sequential and never reused.
- An accepted ADR is not rewritten; it is superseded by a new ADR, and its
  status is updated to point to the successor.
- Every ADR is listed in [README.md](README.md).
- A ticket that involves a real decision (a choice between alternatives, or
  reliance on unstable API) gets an ADR before its implementation.

## Consequences

Decisions and their trade-offs are traceable from requirements and tickets.
Writing ADRs adds a small cost to tickets that involve decisions; purely
mechanical tickets need none.
