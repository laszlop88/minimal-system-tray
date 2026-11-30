# 0007. Development tooling: ESLint, Makefile, one runtime-file list

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** NFR-DEP-03, NFR-ARCH-07, NFR-RELP-03, FR-INST-02, FR-INST-03
- **Related tickets:** T-001

## Context

The extension must ship only runtime files, and installation, packaging and
the README's manual install steps must agree on what those are. Static
analysis is wanted from the start. Node is available for development only.

## Decision

- **ESLint** (flat config, `eslint.config.js`) with `@eslint/js` recommended
  rules and `@stylistic/eslint-plugin`, installed as `devDependencies` in a
  private `package.json`. No Prettier. Style follows GNOME Shell: 4-space
  indent, single quotes, semicolons, trailing commas on multiline, camelCase,
  `_` prefix for private members.
- **Makefile** is the single entry point: `lint`, `test`, `test-dbus`,
  `check`, `test-integration`, `nested`, `install`, `uninstall`, `pack`,
  `clean`.
- **`RUNTIME_FILES`** in the Makefile is the one list of shipped files.
  `make stage` copies exactly that list (dropping `.gitkeep` placeholders) to
  `build/<uuid>/`; `install` copies the stage into the extensions directory;
  `pack` runs `gnome-extensions pack` on the stage. The README's manual install
  section copies the same files.

## Consequences

Adding a shipped file or directory means updating `RUNTIME_FILES` and the
README install section together. Node and npm are required for development,
never at runtime.
