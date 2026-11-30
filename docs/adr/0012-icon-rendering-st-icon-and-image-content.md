# 0012. Icon rendering: St.Icon for names, St.ImageContent for pixmaps

- **Status:** Accepted
- **Date:** 2026-11-30
- **Related requirements:** FR-ICON-02, FR-ICON-03, FR-ICON-05, FR-ICON-07, FR-ICON-08, FR-ICON-09, NFR-PERF-02
- **Related tickets:** T-014

## Context

An SNI item describes its icon in two ways (FR-ICON-02):

- `IconName`, to be looked up in the icon theme, optionally extended by the
  item's own `IconThemePath` directory;
- `IconPixmap`, an array of raw ARGB32 images (network byte order) at one or
  more sizes.

The same two forms exist for attention and overlay icons. Icons must look like
the other panel status icons, follow text scaling, and stay sharp with HiDPI
and fractional scaling (FR-ICON-08, FR-ICON-09). Pixmaps may change often
(some applications draw an unread count into them), so whatever we do must
not keep old images around (NFR-PERF-02).

Facts checked against the installed GNOME Shell 51.1 (`St-51`, `Clutter-51`,
`Cogl-51` typelibs and the shipped theme):

- The shell theme sizes panel icons with
  `#panel .panel-button .system-status-icon { icon-size: 1.091em; … }`, so an
  `St.Icon` with style class `system-status-icon` inside a `panel-button`
  widget gets the standard size, padding and hover highlight with no
  hardcoded pixels.
- `St.Icon` renders a `GIcon` (`Gio.ThemedIcon`, `Gio.FileIcon`, …) through the
  shared `St.TextureCache`, at the actor's resource scale, with a
  `fallback-icon-name`.
- `St.IconTheme.new()` + `append_search_path()` + `lookup_icon_for_scale()`
  returns an `St.IconInfo` whose `get_filename()` gives the file to load.
- `St.ImageContent.new_with_preferred_size()` and
  `set_bytes(coglContext, bytes, Cogl.PixelFormat.RGBA_8888, w, h, stride)`
  upload raw pixels to a texture owned by that content object; the Cogl
  context is reachable through `actor.get_context().get_backend().get_cogl_context()`.

Options for pixmaps:

1. **`GdkPixbuf` as `GIcon` in `St.Icon`.** Least code, but every new pixbuf
   becomes a new key in the shared texture cache, which is not evicted when
   our icon changes; frequently changing pixmaps would grow memory.
2. **Encode to PNG and use `Gio.BytesIcon` in `St.Icon`.** Same cache, keyed by
   content, so identical images are shared, but still never evicted, and every
   change costs a PNG encode and decode.
3. **`St.ImageContent` on a plain widget.** Raw pixels go straight to a texture
   we own; it is freed with the actor or replaced on the next change. We size
   the widget ourselves from the theme's `icon-size`, and pick the pixmap for
   that size × resource scale.

Options for `IconThemePath`:

1. Ignore it. Breaks applications that ship their icons outside the standard
   theme directories (common for Electron and bundled apps).
2. **Private `St.IconTheme` per distinct path**, searching only that path
   (`set_search_path`); a hit is shown as `Gio.FileIcon`, a miss falls back to
   the default theme.
3. Add the path to the global default theme. Pollutes the shell-wide theme and
   cannot be undone cleanly on disable.

## Decision

We will render each tray icon as an `St.Bin` with style class `panel-button`
containing a stack of:

- the **main icon**: an `St.Icon` with style class `system-status-icon` when the
  item has a usable `IconName`: a `Gio.FileIcon` when a private `St.IconTheme`
  searching only the item's `IconThemePath` finds the name (the application's
  own icon wins, FR-ICON-07), otherwise a `Gio.ThemedIcon` from the default
  theme; otherwise an `St.ImageContent` widget for
  `IconPixmap`, sized to the same theme `icon-size`;
- an optional **overlay icon** in the bottom-right corner, rendered the same
  way at a fraction of the icon size;
- a generic fallback icon (`image-missing`) whenever neither form is usable or
  a lookup fails, never an empty slot.

Pixmap bytes are converted from ARGB32 (network order) to RGBA by a pure core
helper, and the pixmap is chosen by a pure helper from logical size × resource
scale. The widget re-renders only when the relevant part of the state changed
(name, theme path, pixmap bytes, size or scale), and redraws on
`resource-scale-changed` and style changes.

## Consequences

- No shared-cache growth from changing pixmaps; textures die with the widget.
- Themed icons keep following the user's icon theme and text scaling for free.
- `St.ImageContent.set_bytes` takes a Cogl context argument whose signature has
  changed between GNOME releases; this call is isolated in `src/ui/trayIcon.js`
  and must be rechecked when supporting another Shell version.
- One `St.IconTheme` per distinct `IconThemePath` is kept while an item uses
  it and dropped with the item.
- Revisit if St gains a public way to show raw pixel data as a `GIcon`
  without the texture cache, or if the panel stops styling
  `.system-status-icon` inside `.panel-button`.
