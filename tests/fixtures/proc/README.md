# Fake /proc tree

Synthetic fixtures for identity-resolution tests (T-010, T-011). No real
process data; never add `cmdline` files or real application output here.

| PID | Situation | Expected |
|---|---|---|
| 1001 | host app in `app-gnome-*` scope | desktop ID `org.example.Editor` |
| 1002 | Flatpak (cgroup and `.flatpak-info`) | `org.example.Chat` |
| 1003 | Snap scope | `examplesnap_examplesnap` |
| 1004 | Electron-style helper in a non-app scope, parent 1005 | via parent walk: `com.example.Electron` |
| 1005 | parent of 1004 in `app-gnome-*` scope | `com.example.Electron` |
| 1006 | session service, parent 1 | unresolvable |
| 1007 | desktop ID with escaped dash (`\x2d`) | `example-browser` |
| 1008 | unhelpful cgroup but `.flatpak-info` present | `org.example.Sandboxed` |
| 1009 | command name with spaces/parentheses, parent 1004 | via two-level parent walk |
| (none) | process that exited | every read returns null |
