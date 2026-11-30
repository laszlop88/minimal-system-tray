---
name: new-adr
description: Create the next numbered Architecture Decision Record in docs/adr/ from the template and add it to the ADR index. Use when a ticket involves a real decision (choosing between alternatives, relying on unstable GNOME Shell API) or when the user asks to record a decision.
---

# New ADR

Arguments: the decision title (and optionally the ticket ID). If missing, ask
for the title.

1. List `docs/adr/` and take the highest `NNNN-*.md` number + 1 (4 digits,
   zero-padded). Never reuse a number.
2. Create `docs/adr/NNNN-<kebab-case-title>.md` from `docs/adr/template.md`:
   - Status: `Proposed` (becomes `Accepted` once the user agrees).
   - Date: today (YYYY-MM-DD).
   - Related requirements: the FR-/NFR- IDs from `docs/requirements/`
     this decision serves. Verify each ID exists.
   - Related tickets: the ticket ID(s).
3. Fill **Context** with facts (verify GNOME Shell / GJS / D-Bus facts against
   the installed system rather than memory where possible) and the options
   considered with their trade-offs; **Decision** as "We will …";
   **Consequences** including what would make us revisit it.
4. Add a row to the table in `docs/adr/README.md`.
5. If this ADR supersedes an older one, set the old ADR's status to
   `Superseded by [NNNN](NNNN-title.md)` and update its row in the index.
   Do not otherwise rewrite accepted ADRs.
6. Link the ADR from the ticket in `docs/tickets.md`.
7. Present the decision to the user in a few lines and ask them to accept it
   before implementing anything that depends on it. On acceptance, set the
   status to `Accepted`.

Rules: never reference `definition.md` or other tray extensions' code.
