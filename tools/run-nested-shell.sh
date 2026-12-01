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

if [[ "${WITH_TEST_APP:-}" != 1 ]]; then
    exec dbus-run-session -- gnome-shell --devkit --wayland
fi

# WITH_TEST_APP=1: also start the GTK test application (T-019) inside the
# nested session, on its private bus and Wayland display. Its desktop file is
# made visible to the nested shell only, through XDG_DATA_DIRS.
REPO=$(cd "$(dirname "$0")/.." && pwd)
export MST_REPO=$REPO
export XDG_DATA_DIRS="$REPO/tests/mocks/share:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
echo "The GTK test app starts once the shell is up; enable the extension, then"
echo "use the app's window to toggle attention or ignore Activate()."
exec dbus-run-session -- bash -c '
    runtime=${XDG_RUNTIME_DIR:?}
    before=$(find "$runtime" -maxdepth 1 -type s -name "wayland-*" -printf "%f\n" | sort)
    gnome-shell --devkit --wayland &
    shell=$!
    trap "kill $shell 2>/dev/null" EXIT
    gdbus wait --session --timeout 60 org.gnome.Shell || exit 1
    socket=$(comm -13 <(echo "$before") \
        <(find "$runtime" -maxdepth 1 -type s -name "wayland-*" -printf "%f\n" | sort) | head -n1)
    if [[ -z "$socket" ]]; then
        echo "could not find the nested Wayland display; not starting the test app" >&2
    else
        WAYLAND_DISPLAY=$socket GDK_BACKEND=wayland gjs -m "$MST_REPO/tests/mocks/gtk-app.js" &
    fi
    wait "$shell"
'
