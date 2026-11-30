# Testing

Strategy: [ADR 0005](adr/0005-test-strategy.md). Nothing here touches your
primary desktop session.

| Layer | Runtime | Where | Command | In `make check` |
|---|---|---|---|---|
| Unit | Node `node:test` | `tests/unit/**/*.test.js` | `make test` | yes |
| D-Bus | gjs + private bus | `tests/dbus/*.test.js` | `make test-dbus` | yes |
| Integration | headless GNOME Shell | `tests/integration/` | `make test-integration` | no |
| Manual | nested shell (devkit) | – | `make nested` | no |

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

Mock D-Bus services (SNI items, LauncherEntry senders, notifications) go in
`tests/mocks/`. Owned test names use the `io.github.laszlop88.MinimalSystemTray.*`
prefix.

## Integration tests

Ticket T-005. A headless GNOME Shell with a virtual monitor on a private bus,
enabling and disabling the staged extension and checking the log for errors.
Expected run time 10–20 s, hard limit 90 s.

## Fixtures and privacy

Fake `/proc` trees and captured D-Bus data live in `tests/fixtures/`.
Never commit real notification content, sender names, `dbus-monitor`
captures of real traffic, or real process command lines.

## Real-application testing (before release)

Record for each application (Signal, Discord, Zoom, VLC, …): the resolved
desktop ID and which resolution step succeeded; whether clicking raises it
from another workspace; whether it publishes LauncherEntry counts; which
notification route and ID it uses. Useful commands:

```bash
dbus-monitor --session "interface='com.canonical.Unity.LauncherEntry'"
dbus-monitor --session "interface='org.freedesktop.Notifications'" \
  "interface='org.gtk.Notifications'" "interface='org.freedesktop.portal.Notification'"
busctl --user get-property org.kde.StatusNotifierWatcher /StatusNotifierWatcher \
  org.kde.StatusNotifierWatcher RegisteredStatusNotifierItems
```

Captures contain message text: do not share or commit them.
