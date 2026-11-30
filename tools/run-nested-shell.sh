#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Start an interactive nested GNOME Shell (GNOME 49+ devkit workflow) on a
# private D-Bus session, so the primary desktop session is never touched.
# The nested shell is displayed by the Mutter Development Kit viewer.

set -euo pipefail

if command -v rpm >/dev/null 2>&1 && ! rpm -q mutter-devkit >/dev/null 2>&1; then
    echo "mutter-devkit is not installed. It provides the viewer for the nested shell." >&2
    echo "Install it with:  sudo dnf install mutter-devkit" >&2
    exit 1
fi

echo "Starting nested GNOME Shell. Inside it, enable the extension with:"
echo "  gnome-extensions enable minimal-system-tray@laszlop88.github.io"
echo "Logs from the nested shell appear in this terminal."

exec dbus-run-session -- gnome-shell --devkit --wayland
