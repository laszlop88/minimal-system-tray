# 0009. Track work in a single ticket file

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** none
- **Related tickets:** T-001

## Context

Implementation proceeds one small step at a time. ADRs record why decisions
were made but do not show what comes next. A large speculative backlog would
go stale quickly.

## Decision

Work is tracked in [`docs/tickets.md`](../tickets.md):

- Each ticket has an ID (`T-NNN`), title, status (`todo` / `in-progress` /
  `done`), covered requirement IDs, 2–5 acceptance criteria and, when done,
  links to its ADR and commit.
- **Rolling wave:** only the current phase is broken into detailed tickets;
  later phases are one-line headings, detailed when reached.
- **Step loop:** pick the first `todo` ticket → ADR if the ticket involves a
  decision → implement with tests → `make check` → `CHANGELOG.md` entry →
  mark the ticket `done` → one commit (Conventional Commits) per ticket.

## Consequences

Progress and the next step are visible in one place. Detailing each phase is
a small, explicit planning step at the start of that phase.
