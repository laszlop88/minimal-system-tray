# 0008. No CI; local checks enforced before every commit

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-TEST-06
- **Related tickets:** T-001

## Context

The project is developed by one person working with Claude Code. A CI
pipeline is not wanted for now, but broken code must not be committed.

## Decision

- No CI pipeline for now.
- `make check` (lint + unit tests + D-Bus tests) must pass before every commit.
- For Claude Code this is enforced by a `PreToolUse` hook
  (`.claude/hooks/pre-commit-check.sh`, registered in `.claude/settings.json`)
  that intercepts `git commit`, runs `make check`, and blocks the commit with
  the failure output if it fails. Claude must then fix the cause and retry;
  bypassing the check (`--no-verify` or similar) is not allowed.
- Human commits are not gated by a git hook.

## Consequences

Every Claude-made commit has passed lint, unit and D-Bus tests. Commits take a
few seconds longer. CI (including release automation on `v*` tags) can be added
later with a new ADR.
