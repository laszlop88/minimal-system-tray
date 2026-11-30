---
name: next-step
description: Run one iteration of the project's step loop (ADR 0009) - take the next todo ticket from docs/tickets.md, write an ADR if needed, implement with tests, pass make check, update CHANGELOG and the ticket, and commit. Use when the user asks to continue, do the next step, or work on a specific ticket.
---

# Next step

Arguments: optional ticket ID (e.g. `T-003`). Default: the first ticket with
status `todo` in `docs/tickets.md`.

1. **Pick.** Read `docs/tickets.md`. If no `todo` ticket is left in the
   current phase, stop and propose the next phase's tickets (format of
   ADR 0009, rolling wave) for the user to approve; write them only after
   approval. Otherwise set the chosen ticket to `in-progress` and tell the
   user in one line which ticket you're starting.
2. **Understand.** Read the requirement IDs the ticket covers in
   `docs/requirements/`, and any related ADRs. Check `CLAUDE.md` rules.
3. **Decide.** If the ticket involves a real decision, use `/new-adr` and get
   the user's acceptance before implementing. Ask only about genuine
   decisions; find facts yourself.
4. **Implement** following the layering (pure logic in `src/core` with unit
   tests under Node; D-Bus adapters with gjs D-Bus tests and mocks in
   `tests/mocks/`). Use `logger.js` for logging; respect the privacy rules.
   If a shipped file/dir is added, update `RUNTIME_FILES` and the README
   install section.
5. **Verify.** Run `make check`. Fix failures at their cause; never weaken
   tests or lint rules to pass. If the ticket needs it, ask before running
   `make test-integration` or `make nested`.
6. **Record.** Add an entry under `## [Unreleased]` in `CHANGELOG.md`
   (Added/Changed/Fixed/Removed), referencing the ticket. Set the ticket to
   `done` with links to its ADR(s). Update docs (`development.md`,
   `testing.md`, README) if behaviour or commands changed.
7. **Commit.** One Conventional Commit for the ticket, e.g.
   `feat(logger): central logger (T-002)`. The pre-commit hook runs
   `make check`; if it blocks, fix and retry. Do not push.
8. **Report.** Summarize what changed, test results, and the next `todo`
   ticket.
