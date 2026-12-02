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
# Usage: tools/run-integration.sh <extension.zip | staged-extension-dir>
#        A ZIP (as `make test-integration` passes, T-034) is installed with
#        `gnome-extensions install` into the isolated data directory, as users
#        install a release; a directory is copied.
# Env:   CYCLES (default 3), STARTUP_TIMEOUT (default 30 s),
#        LOAD_CYCLES (default 3; 50 for the full cleanup-under-load run, T-028)
# Output: tests/integration/output/shell.log     GNOME Shell output
#         tests/integration/output/session.log   private bus + activated services
#         tests/integration/output/mock-item.log mock SNI application output
#         tests/integration/output/gtk-app.log   GTK test application output

set -euo pipefail

UUID=minimal-system-tray@laszlop88.github.io
PREFIX='[minimal-system-tray]'
CYCLES=${CYCLES:-3}
LOAD_CYCLES=${LOAD_CYCLES:-3}
STARTUP_TIMEOUT=${STARTUP_TIMEOUT:-30}
STATE_TIMEOUT=10
# Large enough for Mutter to offer scale 2 (T-027); the mode ID follows the size.
VIRTUAL_SIZE=2560x1600
VIRTUAL_MODE=${VIRTUAL_SIZE}@60.000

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

    gnome-shell --headless --wayland --no-x11 --virtual-monitor "$VIRTUAL_SIZE" \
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

    # Activation (T-019): the GTK test app's window is moved to another
    # workspace; a click on its tray icon must raise it there (FR-ACT-01).
    # Clicked again while focused, the click must reach Activate()
    # (FR-ACT-02), which hides the window; with no window left, the next click
    # is Activate() again (FR-ACT-03) and the app shows its window. Clicks are
    # emitted on the icon by the test helper extension.
    gnome-extensions enable "$HELPER_UUID"
    gdbus wait --session --timeout "$STATE_TIMEOUT" org.example.MstTestHelper ||
        fail "activation: test helper extension did not start"
    helper() { # helper <method> <args...>
        gdbus call --session --dest org.example.MstTestHelper --object-path /org/example/MstTestHelper \
            --method "org.example.MstTestHelper.$1" "${@:2}"
    }
    app_state() { helper State "$GTK_APP_ID.desktop"; }
    icon_count() { helper TrayGeometry | { grep -o '"styleClasses"' || true; } | wc -l; }
    wait_icons() { # wait_icons <n> <what>
        local n=
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            n=$(icon_count)
            [[ "$n" -eq "$1" ]] && return 0
            sleep 0.1
        done
        fail "$2: $n icons, expected $1"
    }
    wait_app_state() { # wait_app_state <fixed-string> <what>
        local st=
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            st=$(app_state)
            [[ "$st" == *"$1"* ]] && return 0
            sleep 0.1
        done
        fail "$2: expected $1 in $st"
    }
    wait_app_log() { # wait_app_log <fixed-string> <what>
        for _ in $(seq $((STATE_TIMEOUT * 10))); do
            grep -qF -- "$1" "$MST_APP_LOG" && return 0
            sleep 0.1
        done
        fail "$2: line not found in the GTK app output: $1"
    }
    click() { # click <expected-count> <expected-outcome> <what>
        [[ "$(helper ClickTrayIcon 0)" == "(true,)" ]] || fail "$3: no tray icon to click"
        wait_count "[AppActivation] INFO tray icon clicked" "$1" "$3"
        grep -F "[AppActivation] INFO tray icon clicked" "$log" | tail -n1 | grep -qF "outcome=$2" ||
            fail "$3: expected outcome=$2, got: $(grep -F "tray icon clicked" "$log" | tail -n1)"
    }

    mkfifo "$MST_WORK/app.fifo"
    socket=$(find "$XDG_RUNTIME_DIR" -maxdepth 1 -type s -name 'wayland-*' -printf '%f\n' | head -n1)
    [[ -n "$socket" ]] || fail "activation: no Wayland socket in the test runtime dir"
    WAYLAND_DISPLAY=$socket GDK_BACKEND=wayland GSK_RENDERER=cairo \
        gjs -m "$MST_REPO/tests/mocks/gtk-app.js" --stdin <"$MST_WORK/app.fifo" >"$MST_APP_LOG" 2>&1 &
    app_pid=$!
    exec 4>"$MST_WORK/app.fifo"
    wait_app_log "ready " "activation: GTK app registration"
    wait_count "[TrayIcon] INFO tray icon shown" 3 "activation: GTK app icon"
    wait_app_state '"windows":1' "activation: GTK app window"

    # Look (T-025, T-027; FR-ICON-09 … FR-ICON-11): a second item next to the
    # GTK app, drawn from pixmaps only (16, 32, 64 px), in NeedsAttention
    # without an attention icon (dot) and with an overlay. At scale 1, 2 and
    # 1.25 the helper's geometry must show round pills, 2 px gaps, the tray
    # before Quick Settings, the pixmap chosen for the physical size, and the
    # dot and overlay inside the pill without touching; screenshots are kept.
    mkfifo "$MST_WORK/second.fifo"
    gjs -m "$MST_REPO/tests/mocks/sni-item.js" --id org.example.Second --icon '' --pixmaps 16,32,64 \
        <"$MST_WORK/second.fifo" >>"$MST_MOCK_LOG" 2>&1 &
    second_pid=$!
    exec 5>"$MST_WORK/second.fifo"
    wait_count "[TrayIcon] INFO tray icon shown" 4 "look: second icon"
    echo "overlay emblem-important" >&5
    echo "status NeedsAttention" >&5
    wait_log "dotReasons=attention" "look: dot on the second icon"
    display_config() { # display_config <method> <args...>
        gdbus call --session --dest org.gnome.Mutter.DisplayConfig --object-path /org/gnome/Mutter/DisplayConfig \
            --method "org.gnome.Mutter.DisplayConfig.$1" "${@:2}"
    }
    set_scale() { # set_scale <scale>: temporary monitor configuration
        local serial
        serial=$(display_config GetCurrentState | sed -n 's/^(uint32 \([0-9]*\),.*/\1/p')
        display_config ApplyMonitorsConfig "$serial" 1 \
            "[(0, 0, $1, uint32 0, true, [('Meta-0', '$VIRTUAL_MODE', @a{sv} {})])]" "@a{sv} {}" >/dev/null ||
            fail "look: could not apply scale $1"
        sleep 1 # relayout and re-render at the new scale
    }
    check_look() { # check_look <scale>: the second item offers 16, 32 and 64 px pixmaps
        local geometry look
        geometry=$(helper TrayGeometry)
        echo "$geometry" >"$(dirname "$log")/tray-geometry-scale-$1.json"
        look=$(node "$MST_REPO/tests/integration/checkGeometry.js" "$geometry" 16,32,64)
        [[ "$look" == ok* ]] || fail "look at scale $1: $look"
        [[ "$(helper ScreenshotTray "$(dirname "$log")/tray-scale-$1.png")" == "(true,)" ]] ||
            fail "look: screenshot at scale $1 failed"
        echo "look: $look, screenshot tray-scale-$1.png"
    }
    sleep 0.3
    check_look 1
    set_scale 2.0
    check_look 2
    set_scale 1.25
    check_look 1.25
    set_scale 1.0

    # Hover and pressed feedback (T-026, FR-ICON-12): icon 0 hovered, icon 1
    # pressed, in the dark and the light style; the tints are read back from
    # the theme nodes, screenshots kept for review.
    tints() { # tints <variant>: check the hover / active backgrounds
        local g; g=$(helper TrayGeometry)
        node -e '
            const raw = process.argv[1], variant = process.argv[2];
            const g = JSON.parse(raw.slice(raw.indexOf("'"'"'") + 1, raw.lastIndexOf("'"'"'")));
            const [hover, active] = g.icons.map(i => i.background);
            const rgb = variant === "light" ? 0 : 255;
            const isTint = c => c[0] === rgb && c[1] === rgb && c[2] === rgb;
            const problems = [];
            if (!isTint(hover) || hover[3] < 20 || hover[3] > 32) problems.push(`hover ${hover}`);
            if (!isTint(active) || active[3] <= hover[3]) problems.push(`active ${active} not stronger than hover`);
            console.log(problems.length ? problems.join("; ") : `ok hover=${hover} active=${active}`);
        ' "$g" "$1"
    }
    [[ "$(helper SetOverview false)" == "(false,)" ]] || fail "hover: could not leave the overview"
    helper SetIconState 0 hover >/dev/null
    helper SetIconState 1 active >/dev/null
    sleep 0.2
    tint=$(tints dark); [[ "$tint" == ok* ]] || fail "hover (dark): $tint"
    helper ScreenshotTray "$(dirname "$log")/tray-dark-hover-active.png" >/dev/null
    [[ "$(helper SetColorScheme prefer-light)" == "('light',)" ]] || fail "hover: could not switch to the light style"
    sleep 0.5
    tint_light=$(tints light); [[ "$tint_light" == ok* ]] || fail "hover (light): $tint_light"
    helper ScreenshotTray "$(dirname "$log")/tray-light-hover-active.png" >/dev/null
    # Light style in the overview: transparent panel over a dark background.
    [[ "$(helper SetOverview true)" == "(true,)" ]] || fail "hover: could not open the overview"
    tint_overview=$(tints dark); [[ "$tint_overview" == ok* ]] || fail "hover (light, overview): $tint_overview"
    helper ScreenshotTray "$(dirname "$log")/tray-light-overview-hover-active.png" >/dev/null
    helper SetOverview false >/dev/null
    helper SetColorScheme default >/dev/null
    helper SetIconState 0 normal >/dev/null
    helper SetIconState 1 normal >/dev/null
    sleep 0.3
    echo "hover: dark $tint; light $tint_light; light overview $tint_overview"
    echo quit >&5
    exec 5>&-
    wait "$second_pid" 2>/dev/null || true
    wait_count "[TrayIcon] INFO tray icon removed" 3 "look: second icon removed"

    [[ "$(helper MoveAppToWorkspace "$GTK_APP_ID.desktop" 1)" == "(true,)" ]] ||
        fail "activation: could not move the GTK app window"
    wait_app_state '"onActiveWorkspace":false' "activation: window on another workspace"
    wait_app_state '"focusApp":null' "activation: app no longer focused"
    click 1 raised "activation: click with the window on another workspace"
    wait_app_state "\"focusApp\":\"$GTK_APP_ID.desktop\"" "activation: app focused after the click"
    wait_app_state '"onActiveWorkspace":true' "activation: switched to the window's workspace"
    echo "activation: window on another workspace raised, workspace switched, focused"

    click 2 activated "activation: click with the app focused"
    wait_app_log "activate hidden" "activation: Activate() reached the focused app"
    wait_app_state '"windows":0' "activation: app hid its window"
    click 3 activated "activation: click with no window"
    wait_app_log "activate presented" "activation: Activate() with no window"
    echo "activation: focused app got Activate() (hid), windowless app got Activate() (shown)"

    # Notification dot (T-023, FR-NDOT): a notification while the app is not
    # focused sets the dot; focusing it through a tray click clears it; a
    # notification while focused sets none; a dot still set at disable is
    # forgotten with the icon.
    unfocus_app() { # move the window away so the app loses focus
        [[ "$(helper MoveAppToWorkspace "$GTK_APP_ID.desktop" 1)" == "(true,)" ]] ||
            fail "notification: could not move the GTK app window"
        wait_app_state '"focusApp":null' "notification: app not focused"
    }
    app_dot="appId=${GTK_APP_ID,,}"
    unfocus_app
    echo "notify gtk" >&4
    wait_log "route=GtkNotificationDaemonAppSource dot=set" "notification: GTK notification sets the dot"
    wait_log "dotReasons=notification" "notification: dot drawn on the icon"
    click 4 raised "notification: click on the icon with the dot"
    wait_log "[NotificationManager] INFO notification dot cleared ($app_dot reason=focused)" "notification: dot cleared on focus"
    grep -F "[TrayIcon] INFO attention indicator changed" "$log" | tail -n1 | grep -qF "indicator=none" ||
        fail "notification: dot still drawn after focus"
    echo "notification: GTK notification set the dot, focusing the app cleared it"

    wait_app_state "\"focusApp\":\"$GTK_APP_ID.desktop\"" "notification: app focused"
    echo "notify fdo" >&4
    wait_log "route=FdoNotificationDaemonSource dot=focused" "notification: no dot while focused"
    unfocus_app
    echo "notify fdo" >&4
    wait_log "route=FdoNotificationDaemonSource dot=set" "notification: fdo notification sets the dot"
    echo "notification: no dot while focused; fdo notification set the dot"

    # Crash and restart (T-029; NFR-REL-01, FR-DISC-07, FR-ID-05): the GTK
    # app is killed with SIGKILL while its dot is set. Its icon and dot go;
    # the restarted app gets exactly one icon, is resolved again (new PID,
    # same desktop ID) and shows no dot until a new notification arrives.
    exec 4>&-
    kill -KILL "$app_pid"
    wait "$app_pid" 2>/dev/null || true
    wait_count "[TrayIcon] INFO tray icon removed" 4 "crash: icon removed"
    wait_log "[NotificationManager] INFO notification dot forgotten ($app_dot reason=\"no tray item\")" \
        "crash: dot forgotten with the icon"
    wait_icons 0 "crash: no icon left"
    crash_line=$(wc -l <"$log")
    mkfifo "$MST_WORK/app-restart.fifo"
    WAYLAND_DISPLAY=$socket GDK_BACKEND=wayland GSK_RENDERER=cairo \
        gjs -m "$MST_REPO/tests/mocks/gtk-app.js" --stdin <"$MST_WORK/app-restart.fifo" >>"$MST_APP_LOG" 2>&1 &
    app_pid=$!
    exec 4>"$MST_WORK/app-restart.fifo"
    wait_count "[TrayIcon] INFO tray icon shown" 5 "restart: icon shown"
    wait_app_state '"windows":1' "restart: GTK app window"
    sleep 0.3
    wait_icons 1 "restart: exactly one icon"
    pids=$(grep -F "[AppIdentity] INFO application identity resolved" "$log" |
        grep -F "desktopId=${GTK_APP_ID,,} " | grep -o ' pid=[0-9]*' | tail -n2 | sort -u | wc -l)
    [[ "$pids" -eq 2 ]] || fail "restart: the restarted app was not resolved again with a new PID"
    if tail -n +"$((crash_line + 1))" "$log" | grep -qE "dotReasons=[a-z,]*notification|notification dot set"; then
        fail "restart: stale notification dot after the restart"
    fi
    unfocus_app
    echo "notify gtk" >&4
    wait_count "route=GtkNotificationDaemonAppSource dot=set" 2 "restart: notification sets the dot again"
    echo "crash: icon and dot gone after SIGKILL; restart: one icon, new PID, no stale dot, new dot works"

    gnome-extensions disable "$HELPER_UUID"
    gnome-extensions disable "$UUID"
    wait_state '^(INACTIVE|DISABLED)$' "discovery disable"
    wait_count "[TrayIcon] INFO tray icon removed" 5 "notification: GTK app icon removed on disable"
    wait_count "[NotificationManager] INFO notification dot forgotten ($app_dot reason=\"no tray item\")" 2 \
        "notification: dot forgotten on disable"
    echo "notification: dot forgotten with the icon on disable"

    echo quit >&4
    exec 4>&-
    wait "$app_pid" 2>/dev/null || true

    # Load (T-028; FR-LIFE-02/03, NFR-REL-05). The log assertions of the
    # outer part stop here. With 3 items registered, LOAD_CYCLES
    # enable/disable cycles must each show the 3 icons and leave the probe
    # (our actors on stage, handlers on Shell objects, watcher name, the
    # Shell connection's match rules) exactly at its baseline; then 20 items
    # appear and exit at once and must leave no icon behind.
    wc -l <"$log" | tr -d ' ' >"$MST_WORK/main-log-lines"
    gnome-extensions enable "$HELPER_UUID"
    gdbus wait --session --timeout "$STATE_TIMEOUT" org.example.MstTestHelper ||
        fail "load: test helper extension did not start"
    probe() { # LeakProbe JSON, or the D-Bus error and status 1
        local out
        out=$(helper LeakProbe 2>&1) || { echo "LeakProbe failed: $out"; return 1; }
        sed "s/^('//; s/',)\$//" <<<"$out"
    }
    item_pids=()
    start_items() { # start_items <n> <fifo>: n mock items that exit when the fifo's writer closes
        mkfifo "$2"
        for i in $(seq "$1"); do
            gjs -m "$MST_REPO/tests/mocks/sni-item.js" --id "org.example.Load$i" --icon face-smile \
                <"$2" >/dev/null 2>&1 &
            item_pids+=("$!")
        done
    }
    baseline=$(probe) || fail "load: $baseline"
    load_started=$(date +%s)
    start_items 3 "$MST_WORK/load.fifo"
    exec 6>"$MST_WORK/load.fifo"
    for cycle in $(seq "$LOAD_CYCLES"); do
        gnome-extensions enable "$UUID"
        wait_state '^(ACTIVE|ENABLED)$' "load cycle $cycle enable"
        wait_icons 3 "load cycle $cycle"
        if [[ "$cycle" -eq 1 ]]; then # the probe must see our resources while enabled
            enabled_probe=$(probe) || fail "load: $enabled_probe"
            sensitive=$(node -e '
                const [b, e] = process.argv.slice(1).map(JSON.parse);
                const ok = e.trayActors > 0 && e.watcherOwned && !b.watcherOwned &&
                    e.handlers.sourceAdded === b.handlers.sourceAdded + 1 &&
                    e.handlers.sourceRemoved === b.handlers.sourceRemoved + 1 &&
                    e.handlers.focusApp === b.handlers.focusApp + 1 &&
                    e.matchRules > b.matchRules;
                console.log(ok ? "ok" : `probe does not see the extension: ${JSON.stringify(e)}`);
            ' "$baseline" "$enabled_probe")
            [[ "$sensitive" == ok ]] || fail "load: $sensitive"
        fi
        gnome-extensions disable "$UUID"
        wait_state '^(INACTIVE|DISABLED)$' "load cycle $cycle disable"
        after=$(probe) || fail "load: $after"
        [[ "$after" == "$baseline" ]] || fail "load cycle $cycle: leftovers after disable: $after (baseline $baseline)"
    done
    exec 6>&-
    echo "load: $LOAD_CYCLES enable/disable cycles with 3 items, nothing left behind ($baseline)"

    gnome-extensions enable "$UUID"
    wait_state '^(ACTIVE|ENABLED)$' "churn enable"
    wait_icons 0 "churn: load items gone"
    start_items 20 "$MST_WORK/churn.fifo"
    exec 7>"$MST_WORK/churn.fifo"
    wait_icons 20 "churn: 20 items"
    exec 7>&- # all 20 exit at once
    wait_icons 0 "churn: all items removed"
    gnome-extensions disable "$UUID"
    wait_state '^(INACTIVE|DISABLED)$' "churn disable"
    after=$(probe) || fail "churn: $after"
    [[ "$after" == "$baseline" ]] || fail "churn: leftovers after disable: $after (baseline $baseline)"
    wait "${item_pids[@]}" 2>/dev/null || true # never a bare wait: the shell is a child too
    echo "load: 20 items appeared and left at once, no icon left; load pass took $(( $(date +%s) - load_started ))s"

    # Lock pass (T-030; NFR-REL-02, FR-LIFE-03): the watcher vanishes and
    # returns as on a screen lock, which disables extensions. The GTK test
    # app (KDE-style name, also found by the bus scan) and an Ayatana-style
    # item registered by path on its unique name re-register like SNI
    # libraries; each enable must show both exactly once. Then an item with
    # wrong property types and no usable icon gets the fallback icon with a
    # WARN, and nothing throws (the outer part checks the whole log for errors).
    gnome-extensions enable "$UUID"
    wait_state '^(ACTIVE|ENABLED)$' "lock: enable"
    mkfifo "$MST_WORK/lock.fifo" "$MST_WORK/lock-app.fifo"
    WAYLAND_DISPLAY=$socket GDK_BACKEND=wayland GSK_RENDERER=cairo \
        gjs -m "$MST_REPO/tests/mocks/gtk-app.js" --stdin <"$MST_WORK/lock-app.fifo" >>"$MST_APP_LOG" 2>&1 &
    lock_app_pid=$!
    exec 9>"$MST_WORK/lock-app.fifo"
    gjs -m "$MST_REPO/tests/mocks/sni-item.js" --id org.example.Ayatana --no-bus-name --register path \
        --reregister <"$MST_WORK/lock.fifo" >>"$MST_MOCK_LOG" 2>&1 9>&- &
    lock_item_pid=$!
    exec 8>"$MST_WORK/lock.fifo"
    wait_icons 2 "lock: GTK app and path-registered item"
    for cycle in 1 2 3; do
        gnome-extensions disable "$UUID"
        wait_state '^(INACTIVE|DISABLED)$' "lock cycle $cycle: disable"
        gnome-extensions enable "$UUID"
        wait_state '^(ACTIVE|ENABLED)$' "lock cycle $cycle: enable"
        wait_icons 2 "lock cycle $cycle: both items back"
        sleep 0.5 # a late duplicate registration would add an icon now
        [[ "$(icon_count)" -eq 2 ]] || fail "lock cycle $cycle: $(icon_count) icons, expected 2"
    done
    echo "lock: 3 disable/enable cycles, the GTK app and the path-registered item came back once each"

    malformed_line=$(wc -l <"$log")
    # Children must not inherit the fifo writers, or they never see EOF.
    gjs -m "$MST_REPO/tests/mocks/sni-item.js" --malformed <"$MST_WORK/lock.fifo" >>"$MST_MOCK_LOG" 2>&1 8>&- 9>&- &
    malformed_pid=$!
    wait_icons 3 "malformed: item shown"
    for _ in $(seq $((STATE_TIMEOUT * 10))); do
        tail -n +"$((malformed_line + 1))" "$log" | grep -qF "[TrayIcon] WARN no usable icon; showing the fallback" && break
        sleep 0.1
    done
    tail -n +"$((malformed_line + 1))" "$log" | grep -qF "[TrayIcon] WARN no usable icon; showing the fallback" ||
        fail "malformed: no fallback icon warning"
    tail -n +"$((malformed_line + 1))" "$log" | grep -qF "[SNIItem] WARN item property problem" ||
        fail "malformed: property problems not reported"
    echo quit >&9
    exec 9>&-
    exec 8>&- # both mock items exit
    wait_icons 0 "lock: items removed after exit"
    wait "$lock_app_pid" "$lock_item_pid" "$malformed_pid" 2>/dev/null || true
    gnome-extensions disable "$UUID"
    wait_state '^(INACTIVE|DISABLED)$' "lock: disable"
    echo "malformed: wrong types reported, fallback icon shown, removed on exit"
    gnome-extensions disable "$HELPER_UUID"

    stop_shell
    exit 0
fi

# --------------------------------------------------------------------------
# Outer part: prepare an isolated environment, run, assert on the log.
# --------------------------------------------------------------------------
SOURCE=${1:?usage: $0 <extension.zip | staged-extension-dir>}
if [[ -f "$SOURCE" && "$SOURCE" == *.zip ]]; then
    SOURCE=$(realpath "$SOURCE")
elif [[ ! -f "$SOURCE/metadata.json" ]]; then
    echo "$SOURCE is neither a ZIP nor a directory with metadata.json (run make pack)" >&2
    exit 2
fi

REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT_DIR=$REPO/tests/integration/output
LOG=$OUT_DIR/shell.log
SESSION_LOG=$OUT_DIR/session.log # private bus daemon and activated services
MOCK_LOG=$OUT_DIR/mock-item.log
MOCK_APP_ID=org.example.MockTray
APP_LOG=$OUT_DIR/gtk-app.log
GTK_APP_ID=org.example.MockTrayApp
HELPER_UUID=minimal-system-tray-test-helper@laszlop88.github.io
mkdir -p "$OUT_DIR"
: >"$LOG"

WORK=$(mktemp -d -t minimal-system-tray-it.XXXXXX)
cleanup() {
    rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$WORK"/{data/gnome-shell/extensions,config,cache,state,runtime}
chmod 700 "$WORK/runtime"
if [[ -f "$SOURCE" ]]; then
    # Isolated cache and temp: the tool unpacks there before moving into place.
    env -u DBUS_SESSION_BUS_ADDRESS TMPDIR="$WORK/cache" XDG_CACHE_HOME="$WORK/cache" \
        XDG_DATA_HOME="$WORK/data" gnome-extensions install --force "$SOURCE"
    [[ -f "$WORK/data/gnome-shell/extensions/$UUID/metadata.json" ]] ||
        { echo "gnome-extensions install did not create $UUID" >&2; exit 1; }
else
    cp -r "$SOURCE" "$WORK/data/gnome-shell/extensions/$UUID"
fi
cp -r "$REPO/tests/integration/helper" "$WORK/data/gnome-shell/extensions/$HELPER_UUID"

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
# Desktop file of the GTK test application (T-019).
cp "$REPO/tests/mocks/share/applications/$GTK_APP_ID.desktop" "$WORK/data/applications/"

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
    MST_APP_LOG="$APP_LOG" GTK_APP_ID="$GTK_APP_ID" HELPER_UUID="$HELPER_UUID" \
    CYCLES="$CYCLES" LOAD_CYCLES="$LOAD_CYCLES" STARTUP_TIMEOUT="$STARTUP_TIMEOUT" \
    dbus-run-session -- "$0" 2>"$SESSION_LOG" || status=$?
elapsed=$(( $(date +%s) - started ))

# Assertions on the shell log, up to the load pass (which checks itself).
MAIN_LOG=$LOG
if [[ -s "$WORK/main-log-lines" ]]; then
    MAIN_LOG=$WORK/shell-main.log
    head -n "$(cat "$WORK/main-log-lines")" "$LOG" >"$MAIN_LOG"
fi
problems=()
expected=$((CYCLES + 2)) # enable/disable cycles + the discovery run (disabled once mid-way)
enabled=$(grep -cF "$PREFIX [Extension] INFO enabled" "$MAIN_LOG" || true)
disabling=$(grep -cF "$PREFIX [Extension] INFO disabling" "$MAIN_LOG" || true)
[[ "$enabled" -eq "$expected" ]] || problems+=("expected $expected 'enabled' log lines, found $enabled")
[[ "$disabling" -eq "$expected" ]] || problems+=("expected $expected 'disabling' log lines, found $disabling")
# Panel placement (T-013, ADR 0011): once per enable, directly before Quick Settings.
placed=$(grep -F "$PREFIX [PanelPlacement] INFO tray container placed" "$MAIN_LOG" || true)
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
removed_count=$(grep -cF "$PREFIX [PanelPlacement] INFO tray container removed" "$MAIN_LOG" || true)
[[ "$removed_count" -eq "$expected" ]] ||
    problems+=("expected $expected 'tray container removed' lines, found $removed_count")

# Icons (T-015, T-019, T-025, T-029): the mock item's icon is shown once per
# enable it is present in (twice), the GTK app's twice (start and restart
# after the crash), each alone at index 0, and the second item's once at
# index 1 next to the GTK app; each is removed again (disable, mock exit,
# second item exit, crash, disable); no icon is left for the final destroy of
# any disable.
shown=$(grep -F "$PREFIX [TrayIcon] INFO tray icon shown" "$MAIN_LOG" || true)
[[ "$(grep -c . <<<"$shown" || true)" -eq 5 && "$(grep -cF "index=0 icons=1" <<<"$shown")" -eq 4 &&
   "$(grep -cF "index=1 icons=2" <<<"$shown")" -eq 1 ]] ||
    problems+=("expected five 'tray icon shown' lines (four alone, one second), found: ${shown:-none}")
removed_icons=$(grep -F "$PREFIX [TrayIcon] INFO tray icon removed" "$MAIN_LOG" || true)
[[ "$(grep -c . <<<"$removed_icons" || true)" -eq 5 && "$(grep -cF "icons=0" <<<"$removed_icons")" -eq 4 ]] ||
    problems+=("expected five 'tray icon removed' lines, four leaving 0 icons, found: ${removed_icons:-none}")
# Activation (T-019, T-023): four clicks, in order raised, activated, activated,
# raised (the last one clears the notification dot).
outcomes=$(grep -F "$PREFIX [AppActivation] INFO tray icon clicked" "$MAIN_LOG" | grep -o 'outcome=[a-z-]*' | tr '\n' ' ' || true)
[[ "$outcomes" == "outcome=raised outcome=activated outcome=activated outcome=raised " ]] ||
    problems+=("unexpected click outcomes: ${outcomes:-none}")
grep -F "$PREFIX [AppActivation] INFO tray icon clicked" "$MAIN_LOG" | grep -qvF "appId=${GTK_APP_ID,,}" &&
    problems+=("a click was not attributed to ${GTK_APP_ID,,}")
destroyed=$(grep -F "$PREFIX [TrayIcon] INFO tray icons destroyed" "$MAIN_LOG" || true)
destroyed_count=$(grep -c . <<<"$destroyed" || true)
[[ -n "$destroyed" && "$destroyed_count" -eq "$expected" ]] ||
    problems+=("expected $expected 'tray icons destroyed' lines, found ${destroyed_count:-0}")
[[ "$(grep -cF "count=0" <<<"$destroyed" || true)" -eq "$expected" ]] ||
    problems+=("icons left over at disable: $(tr '\n' ';' <<<"$destroyed")")

added=$(grep -F "$PREFIX [TrayManager] INFO tray item added" "$MAIN_LOG" | head -n1 || true)
if [[ -z "$added" ]]; then
    problems+=("mock item was not added to the tray")
elif ! grep -qF "$PREFIX [AppIdentity] INFO application identity resolved" "$MAIN_LOG"; then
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
echo "and removed, attention dot / icon shown and cleared, GTK app raised from another"
echo "workspace and activated by clicks, notification dot set and cleared, GTK app crashed"
echo "and restarted without stale icon or dot, all icons destroyed on every disable, no errors."
echo "  $(head -n1 <<<"$placed" | sed 's/^.*INFO //')"
echo "  ${added#*INFO }"
echo "Shell log: $LOG"
