# 0011. Panel placement: insert before the Quick Settings actor

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** FR-PANEL-01, FR-PANEL-02, FR-PANEL-03, NFR-ARCH-04
- **Related tickets:** T-013

## Context

The tray must sit in the existing top panel, immediately before Quick Settings,
located by reference to that actor rather than by coordinates or a fixed index
(FR-PANEL-02). GNOME Shell offers `Main.panel.addToStatusArea(role, indicator,
position, box)`, but it takes a numeric index, which would have to be computed
from the private `Main.panel._rightBox`, and it expects one `PanelMenu.Button`,
which would give the whole tray a single hover/press highlight instead of one
per icon.

`Main.panel.statusArea.quickSettings` is the established way to reach the
Quick Settings indicator; its `container` actor and that actor's parent are
plain Clutter API.

Options considered:

1. Insert our own container directly before `statusArea.quickSettings.container`
   in its parent (`insert_child_below`).
2. Register through `addToStatusArea()` at an index computed from `_rightBox`.

## Decision

We will use **option 1**:

- The tray is one `St.BoxLayout` (`minimal-system-tray` style class) holding
  one button per icon.
- On enable it is inserted with
  `anchor.get_parent().insert_child_below(container, anchor)` where `anchor` is
  `Main.panel.statusArea.quickSettings.container`.
- **Fallback** when Quick Settings is missing or not yet parented: append the
  container to the end of `Main.panel._rightBox` and log a WARN. This is the
  only use of a private panel member.
- On disable the container is removed from its parent and destroyed, leaving
  the panel as before.
- All of this lives in `src/ui/panelPlacement.js` (FR-PANEL-03), which logs
  the placement mode and the resulting indices so tests can verify it.

## Consequences

- Placement relies only on `statusArea.quickSettings` and Clutter in the normal
  case; a GNOME release that renames Quick Settings degrades to the fallback
  instead of breaking.
- The tray is not registered in `statusArea`, so other extensions cannot find
  it by role; nothing requires that.
- If another extension later inserts actors at fixed indices, the tray may no
  longer be directly adjacent to Quick Settings until the next enable. Revisit
  if that turns out to matter in practice.
