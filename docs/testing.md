# Testing

Strategy: [ADR 0005](adr/0005-test-strategy.md). Nothing here touches your
primary desktop session.

| Layer | Runtime | Where | Command | In `make check` |
|---|---|---|---|---|
| Unit | Node `node:test` | `tests/unit/**/*.test.js` | `make test` | yes |
| D-Bus | gjs + private bus | `tests/dbus/*.test.js` | `make test-dbus` | yes |
| Package | shell + `unzip` | `tools/check-package.sh` | `make check-package` | yes |
| Integration | headless GNOME Shell | `tests/integration/` | `make test-integration` | no |
| Manual | nested shell (devkit) | – | `make nested` | no |

## Package check

`make check-package` builds the ZIP with `make pack` and runs
`tools/check-package.sh`: the ZIP must hold exactly the tracked files of
`RUNTIME_FILES` (no tests, docs, tooling, `.gitkeep` or untracked files in a
shipped folder), and its `metadata.json` must equal the repository's, with
`version-name` equal to `package.json` `version` (NFR-RELP-01, NFR-RELP-03).

## Unit tests

Pure logic from `src/core/` and `logger.js`, which never import `gi://`
(ADR 0006). Collaborators (logger, `/proc` reader, Shell lookups) are
injected, so tests pass plain fakes.

```js
// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';
import assert from 'node:assert/strict';

import {something} from '../../src/core/something.js';

test('does the thing', () => {
    assert.equal(something(1), 2);
});
```

Run one file: `node --test tests/unit/foo.test.js`. Coverage is printed after
each run (no threshold yet).

## D-Bus tests

Run under gjs on a private bus started by `dbus-run-session`;
`tests/dbus/run.js` refuses to run on your session bus. Every
`tests/dbus/*.test.js` is imported automatically.

```js
// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import {test, assert} from './lib/harness.js';

test('name', async () => {
    // async Gio calls work: gjs runs its main loop while run.js awaits
    assert.ok(true);
});
```

Harness API: `test(name, fn)`, `assert.ok`, `assert.equal`,
`assert.deepEqual`, `assert.rejects`. Output is one `ok` / `not ok` line per
test, with the error and stack for failures; exit code 1 on any failure.

Shared D-Bus helpers live in `tests/dbus/lib/dbus.js`: `sessionBus()`,
`call()`, `getAllProperties()`, `nextSignal()`, `nameHasOwner()`,
`waitForNameVanished()`, `waitUntil()` and `captureLogger()`.
`tests/dbus/lib/mockProcess.js` starts the standalone mock item
(`tests/mocks/sni-item.js`) as a child process, `spawnMockItem(args)`, with
its `pid` and bus names and `kill()` (SIGKILL, a crash), `freeze()` /
`thaw()` (SIGSTOP / SIGCONT: owns its names but answers nothing) and
`quit()`; `tests/dbus/crashRestart.test.js` (T-029) uses it for crashes,
restarts and identity races. `tests/dbus/lib/pipeline.js` wires the tray
pipeline of `extension.js` without GNOME Shell (watcher, tray manager with
real item proxies and identity resolver, notification dots; the window
tracker is faked by PID): `startPipeline({beforePid, callTimeout})` and
`withPipeline(options, fn)`, which also kills the children started with
`p.spawn(args)`. `tests/dbus/malformedItems.test.js` (T-030) uses it for
wrong types, missing properties, late and hung items, and the watcher
vanishing and returning.

Always `await nextSignal(...)` **before** triggering the signal: subscribing
installs a match rule asynchronously, and the helper does a bus round trip so
the rule is guaranteed to be active. Forgetting this gives rare, load-dependent
failures. Use `waitUntil()` instead of fixed sleeps.

Mock D-Bus services (SNI items, LauncherEntry senders, notifications) go in
`tests/mocks/`. Owned test names use the `io.github.laszlop88.MinimalSystemTray.*`
prefix, except where a protocol prescribes a name.

### Mock SNI item

`tests/mocks/statusNotifierItem.js` exports `MockStatusNotifierItem`. Each
instance uses **its own bus connection**, so `stop()` makes its names vanish
exactly like an exiting application.

```js
const item = new MockStatusNotifierItem({id: 'mock-chat', iconName: 'mail-unread'}).start();
await item.register();               // 'service' (KDE: bus name) or 'path' (Ayatana)
item.setStatus('NeedsAttention');    // emits NewStatus; also setIconName, setIconPixmap,
                                     // setAttentionIconName, setOverlayIconName, setTitle, setToolTip
item.calls;                          // [{method: 'Activate', args: [x, y], sender}]
item.stop();
```

Options: any SNI property in camelCase, `busName` (default
`org.kde.StatusNotifierItem-<pid>-<n>`; `null` for unique name only),
`objectPath`, `failActivate` (Activate replies `UnknownMethod`),
`reregister` (register again whenever the watcher reappears, as SNI
libraries do; `registrations` counts the calls).
`solidPixmap(size)` builds a valid ARGB32 pixmap.

`RawStatusNotifierItem({Name: [type, value], …})` exports exactly the given
properties with the given D-Bus types (for example `Status: ['u', 7]`), for
malformed and incomplete items; it registers by path and has no signals.

Standalone, for a nested shell or manual checks:

```bash
gjs -m tests/mocks/sni-item.js --id demo --icon mail-unread [--register service|path|none] [--fail-activate] \
    [--no-bus-name] [--reregister] [--pixmaps 16,32,64]
gjs -m tests/mocks/sni-item.js --malformed   # wrong types, no usable icon; exits on EOF or quit
# stdin commands: status NeedsAttention | icon <name> | title <text> |
#                 attention <name> | overlay <name> | calls | quit
```

## GTK test application

`tests/mocks/gtk-app.js` (T-019) is a GTK 4 application with a real window
and an SNI item (the mock above), application ID `org.example.MockTrayApp`.
Its desktop file is `tests/mocks/share/applications/org.example.MockTrayApp.desktop`;
the shell must see it (through `XDG_DATA_DIRS`) to match the window to the
application. The SNI item registers once the window is mapped, so identity
resolution finds the app through its window (`step=window-tracker`). It
registers again whenever the watcher reappears.

```bash
gjs -m tests/mocks/gtk-app.js [--ignore-activate] [--icon NAME] [--attention-icon NAME] \
    [--notify gtk|fdo] [--stdin]
# stdin commands (with --stdin): notify gtk|fdo | attention on|off | quit
```

Notifications carry placeholder text only (`Test notification <n>`). `gtk`
uses `GApplication.send_notification()` (`org.gtk.Notifications`); `fdo`
calls `org.freedesktop.Notifications.Notify` with the `desktop-entry` hint.
`--notify` sends one as soon as the item is registered.

`Activate()` hides the window when it is shown and presents it otherwise
(like a "hide to tray" application); `--ignore-activate`, or the checkbox in
the window, makes it accept `Activate()` and do nothing. The window also
toggles `NeedsAttention`, the attention icon, and the main icon. Output: one
line per event (`ready <busName>`, `call Activate <x> <y>`,
`activate hidden|presented|ignored`, `notified gtk|fdo <n>`).

Manual checks in the nested shell: `WITH_TEST_APP=1 make nested`, then enable
the extension in the nested session (see [development.md](development.md#nested-gnome-shell)).

- Move the app's window to another workspace (Super+Shift+Page Down), go back,
  click its tray icon: the shell switches workspace and focuses the window
  (`outcome=raised`).
- Click again while it is focused: `Activate()` hides it (`outcome=activated`);
  click once more: it comes back (`outcome=activated`, no windows).
- Tick "Ignore Activate()" and click while focused: nothing happens, as the
  app decided (FR-ACT-02).
- Toggle "Needs attention" with and without the attention icon: the attention
  icon or the red dot appears and disappears immediately.
- Focus another window, then press "Send notification (GTK)" or
  "(freedesktop)" from a timer-free route, for example
  `gjs -m tests/mocks/gtk-app.js --notify gtk` started while another window
  has focus: the red dot appears; focus the app (click its icon or Alt+Tab):
  it disappears. With the app focused, a notification sets no dot.

## Integration tests

`make test-integration` (script: `tools/run-integration.sh`) builds the
release ZIP (`make pack`), installs it with `gnome-extensions install` into
the isolated data directory below, as users install a release (T-034), and starts a headless GNOME Shell (`--headless --wayland --no-x11
--virtual-monitor 2560x1600`, large enough for scale 2) inside `dbus-run-session`, with:

- temporary `XDG_DATA_HOME` / `XDG_CONFIG_HOME` / `XDG_CACHE_HOME` /
  `XDG_STATE_HOME` / `XDG_RUNTIME_DIR` (the staged extension is copied into
  the temporary data dir),
- `GSETTINGS_BACKEND=memory`, so enabling the extension never changes your
  real settings,
- no `DISPLAY` / `WAYLAND_DISPLAY` from your session.

It then enables and disables the extension `CYCLES` times (default 3) with
`gnome-extensions`, waiting for the `ACTIVE` / `INACTIVE` state each time and
failing immediately on `ERROR`. Next it runs a **discovery** pass: enable,
start the mock SNI app (`tests/mocks/sni-item.js --id org.example.MockTray`),
wait for `tray item added` and `tray icon shown`, disable and enable again
while the mock keeps running (its icon is removed, then shown again exactly
once), switch the mock to `NeedsAttention` (expect `attention indicator
changed … indicator=dot`), give it a resolvable attention icon
(`indicator=attention-icon`) and set it back to `Active` (`indicator=none`),
make the mock exit, wait for `tray item removed` and `tray icon removed`. Then the **activation** pass: enable the test helper
extension (`tests/integration/helper/`, installed only into the temporary
data dir; it exposes `org.example.MstTestHelper` to click tray icons, move
windows and report focus), start the GTK test app on the test shell's Wayland
display, start a second mock item next to it (pixmaps only, 16/32/64 px, in
`NeedsAttention` with an overlay) and check the **look** at scale 1, 2 and
1.25 (switched through `org.gnome.Mutter.DisplayConfig`): from the helper's
`TrayGeometry`, `tests/integration/checkGeometry.js` asserts round pills of
icon size + 10 px, 2 px gaps, the tray directly before Quick Settings, no
`panel-button` frame, the pixmap chosen for icon size × resource scale, the
overlay bottom-right above the icon and the dot top-right on top, all inside
the pill (saved as `tray-geometry-scale-*.json` and `tray-scale-*.png`). Then
check the
**hover and pressed tints** (helper `SetIconState`, `SetColorScheme`,
`SetOverview`; tints read back from the theme nodes) for the dark style, the
light style and the light style in the overview, with a screenshot of each,
stop the second item, move the GTK app's window to workspace 1 and go to workspace 0, click its icon
(expect `outcome=raised`, the app focused and its workspace active), click
again (`outcome=activated`, the app hides its window), click once more
(`outcome=activated` with no window, the app shows it again). Then the
**notification dot** pass (T-023): move the app's window away so it is not
focused, send a GTK notification (expect `notification arrived … route=GtkNotificationDaemonAppSource dot=set`
and the dot drawn), click the icon (`outcome=raised`, `notification dot
cleared … reason=focused`), send an fdo notification while focused
(`dot=focused`), unfocus and send another (`dot=set`). The **crash** pass
(T-029) kills the app with SIGKILL while the dot is set (icon removed, `dot
forgotten … reason="no tray item"`), restarts it and expects exactly one
icon, a second `application identity resolved` line with a new PID and the
same desktop ID, no dot until a new notification, and `dot=set` again after
one. Then disable with the dot still set (`notification dot forgotten … reason="no tray item"`) and stop
the app. A fake `org.example.MockTray.desktop` in the temporary data dir lets
the identity resolver match the item through the real `Shell.AppSystem`.
Last comes the **load** pass (T-028): with the test helper's `LeakProbe`
(actors with a `minimal-system-tray` style class anywhere on stage; handlers
on `Main.messageTray` `source-added` / `source-removed`, on message tray
sources' `notification-added` and on `Shell.WindowTracker`
`notify::focus-app`, counted by blocking and unblocking matching handlers;
whether `org.kde.StatusNotifierWatcher` is owned; the Shell connection's
D-Bus match rules from `org.freedesktop.DBus.Debug.Stats`) a baseline is
taken with the extension disabled. Three mock items stay registered while
the extension is enabled and disabled `LOAD_CYCLES` times (default 3); each
enable must show the 3 icons, and each disable must bring the probe back to
the baseline exactly. In the first cycle the probe must also *see* the
extension (actors, owned watcher, one extra handler per signal, more match
rules), so a blind probe cannot pass. Then 20 items appear and all exit at
once and must leave no icon. Run the full version with
`LOAD_CYCLES=50 make test-integration` (about 20 s). Last, the **lock** pass
(T-030): with the GTK test app and an item registered by path on its unique
name (both re-registering, the second invisible to the watcher's bus scan),
the extension is disabled and enabled 3 times, as on a screen lock; each
enable must show both exactly once. Then `sni-item.js --malformed` must be
shown with the fallback icon (`no usable icon; showing the fallback`) and its
`item property problem` warnings, and all icons go when the items exit.

The shell log up to the load pass is then checked (the load pass checks
itself as it goes):

- one `enabled` and one `disabling` line per cycle plus the two enables of the
  discovery pass,
- the tray container was placed directly before Quick Settings on every enable
  (`index + 1 == quickSettingsIndex`) and removed on every disable,
- the mock item was added and its application identity resolved,
- icons were shown five times (mock twice and GTK app twice, alone at index 0;
  the second item once at index 1) and removed five times; every disable reports `tray icons destroyed (count=0)`,
- the four clicks had the outcomes `raised`, `activated`, `activated`,
  `raised`, all
  attributed to `org.example.mocktrayapp`,
- no `[minimal-system-tray] [...] ERROR` lines,
- no `Extension <uuid>: …` or `JS ERROR` reports from GNOME Shell.

Typical run: a few seconds; hard limit 90 s (`INTEGRATION_TIMEOUT` in the
Makefile). The temporary directory and shell are removed even on failure.
Not part of `make check`.

Output (git-ignored, kept after the run):

| File | Content |
|---|---|
| `tests/integration/output/shell.log` | GNOME Shell output, including all extension log lines |
| `tests/integration/output/mock-item.log` | output of the mock SNI app |
| `tests/integration/output/gtk-app.log` | output of the GTK test app |
| `tests/integration/output/tray-geometry.json`, `tray-scale-*.png` | tray geometry and screenshots of the panel's right part, for visual review |
| `tests/integration/output/session.log` | private bus daemon and services it activated (portals etc.); noise, useful only when the shell fails to start |

On failure the script lists the failed assertions and the extension's log
lines. Variables: `CYCLES`, `STARTUP_TIMEOUT` (default 30 s), e.g.
`CYCLES=10 make test-integration`; the cleanup-under-load cycles with
`LOAD_CYCLES=50 make test-integration`.

## Fixtures and privacy

Fake `/proc` trees and captured D-Bus data live in `tests/fixtures/`.
`tests/fixtures/proc/` is a synthetic process tree (host, Flatpak, Snap,
helper-process and unresolvable cases); its README lists what each PID
represents. Pass it as `procRoot` to `ProcessInfo`.
Never commit real notification content, sender names, `dbus-monitor`
captures of real traffic, or real process command lines.

## Real-application testing (before release)

Done by hand in a real GNOME Shell 51 session, following the checklist in
[real-apps.md](real-apps.md) (ADR 0014), where the results are recorded:
resolved desktop ID and step, raising from another workspace, clicks while
focused and without a window, notification route and ID, dot, restart and
screen lock. `tools/real-app-smoke.sh <stage-dir> <flatpak-app-id> [args]`
is the optional isolated check: one installed Flatpak in a headless shell
on a private bus with a temporary `HOME`, one portal notification with
placeholder text sent from its sandbox (`flatpak run --command=gdbus`), and
a report of the extension's log lines, the app's cgroup scope and a tray
screenshot in `tests/integration/output/real-app-<app-id>/`. Useful
commands for looking further (in the real session):

```bash
dbus-monitor --session "interface='com.canonical.Unity.LauncherEntry'"
dbus-monitor --session "interface='org.freedesktop.Notifications'" \
  "interface='org.gtk.Notifications'" "interface='org.freedesktop.portal.Notification'"
busctl --user get-property org.kde.StatusNotifierWatcher /StatusNotifierWatcher \
  org.kde.StatusNotifierWatcher RegisteredStatusNotifierItems
```

Captures contain message text: do not share or commit them.
