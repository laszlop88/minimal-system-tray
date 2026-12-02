#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Smoke check of one installed Flatpak against the extension (ADR 0014).
#
# Runs the staged extension in a headless GNOME Shell on a private D-Bus
# session with a temporary HOME and XDG directories, as the integration test
# does, so neither the desktop session nor the user's application profiles
# are touched. Starts the Flatpak there, waits for its tray item, sends one
# portal notification with placeholder text from inside its sandbox, and
# reports what the extension logged. Informative only: with a fresh profile
# many applications show no tray icon (first-run dialogs, X11-only builds).
#
# Usage: tools/real-app-smoke.sh <staged-extension-dir> <flatpak-app-id> [app args...]
# Env:   WAIT (seconds to wait for a tray item, default 40)
# Output: tests/integration/output/real-app-<app-id>/
#           report.txt  extension log lines, cgroup scope, tray geometry
#           shell.log   GNOME Shell output     app.log  application output
#           tray.png    screenshot of the tray area

set -euo pipefail

UUID=minimal-system-tray@laszlop88.github.io
HELPER_UUID=minimal-system-tray-test-helper@laszlop88.github.io
PREFIX='[minimal-system-tray]'
WAIT=${WAIT:-40}

if [[ "${MST_SMOKE_INNER:-}" == 1 ]]; then
    shell_pid=
    app_pid=
    finish() {
        if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
        flatpak kill "$APP_ID" 2>/dev/null || true
        if [[ -n "$shell_pid" ]]; then
            kill -TERM "$shell_pid" 2>/dev/null || true
            wait "$shell_pid" 2>/dev/null || true
        fi
    }
    trap finish EXIT
    helper() {
        gdbus call --session --dest org.example.MstTestHelper --object-path /org/example/MstTestHelper \
            --method "org.example.MstTestHelper.$1" "${@:2}"
    }

    gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1080 >"$OUT/shell.log" 2>&1 &
    shell_pid=$!
    gdbus wait --session --timeout 30 org.gnome.Shell
    for _ in $(seq 100); do
        gnome-extensions info "$UUID" >/dev/null 2>&1 && break
        sleep 0.2
    done
    gnome-extensions enable "$UUID"
    gnome-extensions enable "$HELPER_UUID"
    gdbus wait --session --timeout 10 org.example.MstTestHelper
    socket=$(find "$XDG_RUNTIME_DIR" -maxdepth 1 -type s -name 'wayland-*' -printf '%f\n' | head -n1)

    WAYLAND_DISPLAY=$socket flatpak run "$APP_ID" "$@" >"$OUT/app.log" 2>&1 &
    app_pid=$!
    for _ in $(seq "$WAIT"); do
        grep -qF "[TrayManager] INFO tray item added" "$OUT/shell.log" && break
        sleep 1
    done
    sleep 2

    {
        echo "# $APP_ID $*"
        echo
        echo "## Flatpak instances and cgroup scopes"
        flatpak ps --columns=instance,pid,application | while read -r instance pid app; do
            [[ "$app" == "$APP_ID" ]] || continue
            echo "$instance pid=$pid $(sed -n 's/^0:://p' "/proc/$pid/cgroup" 2>/dev/null | sed 's|.*/||')"
        done
        echo
        echo "## Portal notification from inside the sandbox (placeholder text)"
        # Sent by gdbus running as a command in the application's own sandbox,
        # so the portal sees exactly this application's identity.
        sent=
        if out=$(flatpak run --command=gdbus "$APP_ID" call --session --dest org.freedesktop.portal.Desktop \
            --object-path /org/freedesktop/portal/desktop \
            --method org.freedesktop.portal.Notification.AddNotification \
            smoke "{'title': <'Test title'>, 'body': <'Test body'>}" 2>&1); then
            sent="sent from the $APP_ID sandbox"
        fi
        echo "${sent:-not sent: $(tail -n1 <<<"$out")}"
        if [[ -n "$sent" ]]; then # the portal may still be starting on first use
            for _ in $(seq 150); do
                grep -qF "[NotificationManager] INFO notification arrived" "$OUT/shell.log" && break
                sleep 0.1
            done
        fi
        echo
        echo "## Tray geometry"
        helper TrayGeometry || true
        helper ScreenshotTray "$OUT/tray.png" >/dev/null || true
    } >"$OUT/report.txt" 2>&1
    exit 0
fi

STAGE=${1:?usage: $0 <staged-extension-dir> <flatpak-app-id> [app args...]}
APP_ID=${2:?usage: $0 <staged-extension-dir> <flatpak-app-id> [app args...]}
shift 2
[[ -f "$STAGE/metadata.json" ]] || { echo "no metadata.json in $STAGE (run make stage)" >&2; exit 2; }
flatpak info "$APP_ID" >/dev/null 2>&1 || { echo "$APP_ID is not installed" >&2; exit 2; }

REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT=$REPO/tests/integration/output/real-app-$APP_ID
rm -rf "$OUT"
mkdir -p "$OUT"
WORK=$(mktemp -d -t minimal-system-tray-smoke.XXXXXX)
cleanup() {
    # The document portal mounts a FUSE file system in the runtime dir.
    fusermount3 -u "$WORK/runtime/doc" 2>/dev/null || fusermount -u "$WORK/runtime/doc" 2>/dev/null || true
    rm -rf "$WORK"
    # Session services started on the private bus may still write for a moment.
    sleep 2
    rm -rf "$WORK"
}
trap cleanup EXIT
mkdir -p "$WORK"/{home,data/gnome-shell/extensions,config,cache,state,runtime}
chmod 700 "$WORK/runtime"
cp -r "$STAGE" "$WORK/data/gnome-shell/extensions/$UUID"
cp -r "$REPO/tests/integration/helper" "$WORK/data/gnome-shell/extensions/$HELPER_UUID"

status=0
env -u DISPLAY -u WAYLAND_DISPLAY \
    HOME="$WORK/home" \
    XDG_DATA_HOME="$WORK/data" \
    XDG_CONFIG_HOME="$WORK/config" \
    XDG_CACHE_HOME="$WORK/cache" \
    XDG_STATE_HOME="$WORK/state" \
    XDG_RUNTIME_DIR="$WORK/runtime" \
    GSETTINGS_BACKEND=memory \
    GIO_USE_VFS=local \
    MST_SMOKE_INNER=1 OUT="$OUT" APP_ID="$APP_ID" WAIT="$WAIT" \
    timeout $((WAIT + 90)) dbus-run-session -- "$0" "$@" 2>"$OUT/session.log" || status=$?

{
    echo
    echo "## Extension log (IDs only, NFR-PRIV-04)"
    grep -F "$PREFIX" "$OUT/shell.log" |
        grep -E "\\[(SNIItem|AppIdentity|TrayManager|TrayIcon|NotificationManager)\\]" |
        sed 's/^.*\[minimal-system-tray\] //' || echo "(none)"
} >>"$OUT/report.txt"
cat "$OUT/report.txt"
echo
echo "Output: $OUT (runner exit $status)"
exit "$status"
