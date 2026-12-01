#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Headless GNOME Shell integration smoke test (T-005, ADR 0005).
#
# Starts a headless GNOME Shell with a virtual monitor on a private D-Bus
# session, with private XDG directories and an in-memory GSettings backend,
# so neither the running desktop session nor the user's settings are touched.
# Then enables and disables the staged extension CYCLES times and checks the
# shell log.
#
# Usage: tools/run-integration.sh <staged-extension-dir>
# Env:   CYCLES (default 3), STARTUP_TIMEOUT (default 30 s)
# Output: tests/integration/output/shell.log     GNOME Shell output
#         tests/integration/output/session.log   private bus + activated services
#         tests/integration/output/mock-item.log mock SNI application output

set -euo pipefail

UUID=minimal-system-tray@laszlop88.github.io
PREFIX='[minimal-system-tray]'
CYCLES=${CYCLES:-3}
STARTUP_TIMEOUT=${STARTUP_TIMEOUT:-30}
STATE_TIMEOUT=10

# --------------------------------------------------------------------------
# Inner part: runs inside dbus-run-session with the isolated environment.
# --------------------------------------------------------------------------
if [[ "${MST_INTEGRATION_INNER:-}" == 1 ]]; then
    log=$MST_LOG
    shell_pid=

    stop_shell() {
        if [[ -n "$shell_pid" ]] && kill -0 "$shell_pid" 2>/dev/null; then
            kill -TERM "$shell_pid" 2>/dev/null || true
            for _ in $(seq 50); do
                kill -0 "$shell_pid" 2>/dev/null || break
                sleep 0.1
            done
            kill -KILL "$shell_pid" 2>/dev/null || true
            wait "$shell_pid" 2>/dev/null || true
        fi
        shell_pid=
    }
    trap stop_shell EXIT

    fail() {
        echo "FAIL: $*" # stdout: stderr goes to the session log
        exit 1
    }

    state() {
        gnome-extensions info "$UUID" 2>/dev/null |
            sed -n 's/^[[:space:]]*State:[[:space:]]*//p' | head -n1
    }

    wait_state() { # wait_state <expected-state-regex> <what>
        local s=
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            s=$(state)
            [[ "$s" =~ $1 ]] && return 0
            [[ "$s" == ERROR || "$s" == OUT_OF_DATE ]] && fail "$2: extension state is $s"
            sleep 0.1
        done
        fail "$2: extension state is '${s:-unknown}', expected $1"
    }

    gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 \
        >"$log" 2>&1 &
    shell_pid=$!

    gdbus wait --session --timeout "$STARTUP_TIMEOUT" org.gnome.Shell ||
        fail "GNOME Shell did not appear on the bus within ${STARTUP_TIMEOUT}s"

    # The extension is discovered during startup; wait until the shell knows it.
    for _ in $(seq $((STARTUP_TIMEOUT * 10))); do
        [[ -n "$(state)" ]] && break
        kill -0 "$shell_pid" 2>/dev/null || fail "GNOME Shell exited during startup"
        sleep 0.1
    done
    [[ -n "$(state)" ]] || fail "extension $UUID was not discovered by the shell"
    echo "shell started; initial state: $(state)"

    for cycle in $(seq "$CYCLES"); do
        gnome-extensions enable "$UUID"
        wait_state '^(ACTIVE|ENABLED)$' "cycle $cycle enable"
        gnome-extensions disable "$UUID"
        wait_state '^(INACTIVE|DISABLED)$' "cycle $cycle disable"
        echo "cycle $cycle: enable/disable ok"
    done

    wait_log() { # wait_log <fixed-string> <what>
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            grep -qF -- "$1" "$log" && return 0
            sleep 0.1
        done
        fail "$2: log line not found: $1"
    }

    # Discovery: a mock SNI application registers with the extension's
    # watcher, is resolved to the fake desktop file, then exits (T-012).
    gnome-extensions enable "$UUID"
    wait_state '^(ACTIVE|ENABLED)$' "discovery enable"
    wait_log "[SNIWatcher] INFO watcher name acquired" "watcher"

    fifo=$MST_WORK/mock.fifo
    mkfifo "$fifo"
    gjs -m "$MST_REPO/tests/mocks/sni-item.js" --id "$MOCK_APP_ID" --icon dialog-information \
        <"$fifo" >"$MST_MOCK_LOG" 2>&1 &
    mock_pid=$!
    exec 3>"$fifo"
    wait_log "[TrayManager] INFO tray item added" "mock item discovery"
    wait_log "[TrayIcon] INFO tray icon shown" "mock item icon"
    echo "discovery: mock item added, icon shown"

    # Disable with the icon present, then enable again: the icon is removed
    # (the watcher goes first, so removal flows through the manager), and the
    # still-running item is picked up again exactly once (FR-LIFE-03).
    gnome-extensions disable "$UUID"
    wait_state '^(INACTIVE|DISABLED)$' "re-enable: disable"
    wait_log "[TrayIcon] INFO tray icon removed" "icon removed on disable"
    gnome-extensions enable "$UUID"
    wait_state '^(ACTIVE|ENABLED)$' "re-enable: enable"
    for _ in $(seq $((STATE_TIMEOUT * 10))); do
        [[ "$(grep -cF "[TrayIcon] INFO tray icon shown" "$log")" -ge 2 ]] && break
        sleep 0.1
    done
    [[ "$(grep -cF "[TrayIcon] INFO tray icon shown" "$log")" -eq 2 ]] ||
        fail "re-enable: the running item's icon was not shown again"
    echo "re-enable: icon removed on disable and shown again after enable"

    # Attention (T-016): NeedsAttention without an attention icon gets the
    # dot; with a resolvable attention icon, the icon replaces the dot; back
    # to Active removes the indicator (FR-ATT-02…04).
    echo "status NeedsAttention" >&3
    wait_log "[TrayIcon] INFO attention indicator changed" "attention dot"
    grep -F "[TrayIcon] INFO attention indicator changed" "$log" | tail -n1 | grep -qF "indicator=dot" ||
        fail "attention: expected the dot first"
    echo "attention dialog-warning" >&3
    wait_count() { # wait_count <fixed-string> <n> <what>
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            [[ "$(grep -cF -- "$1" "$log")" -ge "$2" ]] && return 0
            sleep 0.1
        done
        fail "$3: expected $2 lines of: $1"
    }
    wait_count "[TrayIcon] INFO attention indicator changed" 2 "attention icon"
    grep -F "[TrayIcon] INFO attention indicator changed" "$log" | tail -n1 | grep -qF "indicator=attention-icon" ||
        fail "attention: expected the attention icon to replace the dot"
    echo "status Active" >&3
    wait_count "[TrayIcon] INFO attention indicator changed" 3 "attention cleared"
    grep -F "[TrayIcon] INFO attention indicator changed" "$log" | tail -n1 | grep -qF "indicator=none" ||
        fail "attention: expected the indicator to disappear on Active"
    echo "attention: dot, attention icon, cleared"

    echo quit >&3
    exec 3>&-
    wait "$mock_pid" 2>/dev/null || true
    wait_log "[TrayManager] INFO tray item removed" "mock item removal"
    wait_log "[TrayIcon] INFO tray icon removed" "mock item icon removal"
    echo "discovery: mock item and its icon removed after exit"

    gnome-extensions disable "$UUID"
    wait_state '^(INACTIVE|DISABLED)$' "discovery disable"

    stop_shell
    exit 0
fi

# --------------------------------------------------------------------------
# Outer part: prepare an isolated environment, run, assert on the log.
# --------------------------------------------------------------------------
STAGE=${1:?usage: $0 <staged-extension-dir>}
[[ -f "$STAGE/metadata.json" ]] || { echo "no metadata.json in $STAGE (run make stage)" >&2; exit 2; }

REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT_DIR=$REPO/tests/integration/output
LOG=$OUT_DIR/shell.log
SESSION_LOG=$OUT_DIR/session.log # private bus daemon and activated services
MOCK_LOG=$OUT_DIR/mock-item.log
MOCK_APP_ID=org.example.MockTray
mkdir -p "$OUT_DIR"
: >"$LOG"

WORK=$(mktemp -d -t minimal-system-tray-it.XXXXXX)
cleanup() {
    rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$WORK"/{data/gnome-shell/extensions,config,cache,state,runtime}
chmod 700 "$WORK/runtime"
cp -r "$STAGE" "$WORK/data/gnome-shell/extensions/$UUID"

# Desktop file the mock item's SNI Id resolves to (FR-ID-03 via Shell.AppSystem).
mkdir -p "$WORK/data/applications"
cat >"$WORK/data/applications/$MOCK_APP_ID.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Mock Tray App
Exec=true
Icon=dialog-information
NoDisplay=true
DESKTOP

started=$(date +%s)
status=0
env -u DISPLAY -u WAYLAND_DISPLAY \
    XDG_DATA_HOME="$WORK/data" \
    XDG_CONFIG_HOME="$WORK/config" \
    XDG_CACHE_HOME="$WORK/cache" \
    XDG_STATE_HOME="$WORK/state" \
    XDG_RUNTIME_DIR="$WORK/runtime" \
    GSETTINGS_BACKEND=memory \
    GIO_USE_VFS=local \
    MST_INTEGRATION_INNER=1 \
    MST_LOG="$LOG" \
    MST_WORK="$WORK" MST_REPO="$REPO" MST_MOCK_LOG="$MOCK_LOG" MOCK_APP_ID="$MOCK_APP_ID" \
    CYCLES="$CYCLES" STARTUP_TIMEOUT="$STARTUP_TIMEOUT" \
    dbus-run-session -- "$0" 2>"$SESSION_LOG" || status=$?
elapsed=$(( $(date +%s) - started ))

# Assertions on the shell log.
problems=()
expected=$((CYCLES + 2)) # enable/disable cycles + the discovery run (disabled once mid-way)
enabled=$(grep -cF "$PREFIX [Extension] INFO enabled" "$LOG" || true)
disabling=$(grep -cF "$PREFIX [Extension] INFO disabling" "$LOG" || true)
[[ "$enabled" -eq "$expected" ]] || problems+=("expected $expected 'enabled' log lines, found $enabled")
[[ "$disabling" -eq "$expected" ]] || problems+=("expected $expected 'disabling' log lines, found $disabling")
# Panel placement (T-013, ADR 0011): once per enable, directly before Quick Settings.
placed=$(grep -F "$PREFIX [PanelPlacement] INFO tray container placed" "$LOG" || true)
placed_count=$(grep -c . <<<"$placed" || true)
[[ -n "$placed" && "$placed_count" -eq "$expected" ]] ||
    problems+=("expected $expected 'tray container placed' lines, found ${placed_count:-0}")
while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    if [[ "$line" =~ mode=before-quick-settings\ index=([0-9]+)\ quickSettingsIndex=([0-9]+) ]]; then
        (( BASH_REMATCH[2] == BASH_REMATCH[1] + 1 )) ||
            problems+=("tray not directly before Quick Settings: ${line#*INFO }")
    else
        problems+=("unexpected placement: ${line#*INFO }")
    fi
done <<<"$placed"
removed_count=$(grep -cF "$PREFIX [PanelPlacement] INFO tray container removed" "$LOG" || true)
[[ "$removed_count" -eq "$expected" ]] ||
    problems+=("expected $expected 'tray container removed' lines, found $removed_count")

# Icons (T-015): the mock item's icon is shown once per enable it is present
# in (twice), always alone at index 0, and removed twice (disable, then exit);
# no icon is left for the final destroy of any disable.
shown=$(grep -F "$PREFIX [TrayIcon] INFO tray icon shown" "$LOG" || true)
[[ "$(grep -c . <<<"$shown" || true)" -eq 2 && "$(grep -cF "index=0 icons=1" <<<"$shown")" -eq 2 ]] ||
    problems+=("expected two 'tray icon shown' lines at index 0, found: ${shown:-none}")
removed_icons=$(grep -F "$PREFIX [TrayIcon] INFO tray icon removed" "$LOG" || true)
[[ "$(grep -c . <<<"$removed_icons" || true)" -eq 2 && "$(grep -cF "icons=0" <<<"$removed_icons")" -eq 2 ]] ||
    problems+=("expected two 'tray icon removed' lines leaving 0 icons, found: ${removed_icons:-none}")
destroyed=$(grep -F "$PREFIX [TrayIcon] INFO tray icons destroyed" "$LOG" || true)
destroyed_count=$(grep -c . <<<"$destroyed" || true)
[[ -n "$destroyed" && "$destroyed_count" -eq "$expected" ]] ||
    problems+=("expected $expected 'tray icons destroyed' lines, found ${destroyed_count:-0}")
[[ "$(grep -cF "count=0" <<<"$destroyed" || true)" -eq "$expected" ]] ||
    problems+=("icons left over at disable: $(tr '\n' ';' <<<"$destroyed")")

added=$(grep -F "$PREFIX [TrayManager] INFO tray item added" "$LOG" | head -n1 || true)
if [[ -z "$added" ]]; then
    problems+=("mock item was not added to the tray")
elif ! grep -qF "$PREFIX [AppIdentity] INFO application identity resolved" "$LOG"; then
    problems+=("mock item identity was not resolved")
fi
if grep -E "\\[minimal-system-tray\\] \\[[A-Za-z]+\\] ERROR" "$LOG" >/dev/null; then
    problems+=("extension logged ERROR lines")
fi
# GNOME Shell reports exceptions from enable()/disable() as
# "Extension <uuid>: <error>", and uncaught errors as "JS ERROR ... <uuid>".
if grep -F "Extension $UUID:" "$LOG" >/dev/null ||
   grep -E "JS ERROR|JS WARNING" "$LOG" | grep -F "$UUID" >/dev/null; then
    problems+=("GNOME Shell reported errors from the extension")
fi

if [[ "$status" -ne 0 || ${#problems[@]} -gt 0 ]]; then
    echo
    echo "Integration test FAILED after ${elapsed}s (runner exit $status)."
    for p in "${problems[@]}"; do echo "  - $p"; done
    echo "Extension log lines:"
    grep -F "$PREFIX" "$LOG" | sed 's/^/  /' || true
    echo "Full shell log: $LOG"
    echo "D-Bus session log: $SESSION_LOG"
    exit 1
fi

echo "Integration test passed in ${elapsed}s: $CYCLES enable/disable cycles, tray placed before"
echo "Quick Settings and removed each time, mock item discovered, resolved, shown as an icon"
echo "and removed, attention dot / icon shown and cleared, all icons destroyed on every"
echo "disable, no errors."
echo "  $(head -n1 <<<"$placed" | sed 's/^.*INFO //')"
echo "  ${added#*INFO }"
echo "Shell log: $LOG"
