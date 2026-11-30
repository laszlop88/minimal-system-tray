# 0004. License: GPL-3.0-or-later

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-RELP-05
- **Related tickets:** T-001

## Context

extensions.gnome.org requires a license compatible with GNOME Shell's
GPL-2.0-or-later. The project may later be distributed there and through
Fedora packaging.

## Decision

The project is licensed **GPL-3.0-or-later**. The full text is in `LICENSE`,
and every source file starts with
`// SPDX-License-Identifier: GPL-3.0-or-later` (or the CSS / shell equivalent).

All code is written for this project from its own requirements. Code from
other tray extensions is not consulted, copied or adapted.

## Consequences

Compatible with GNOME Shell and extensions.gnome.org. Derivative works must
stay GPL-3.0-or-later.
