// SPDX-License-Identifier: GPL-3.0-or-later
//
// Parsers for /proc data used in application identity resolution (FR-ID-01,
// FR-ID-02). Pure JavaScript (ADR 0006): callers pass file contents in.
// Command lines are never parsed or needed (NFR-PRIV-04).

/**
 * Undo systemd unit-name escaping (`\x2d` -> `-`).
 *
 * @param {string} s escaped string
 * @returns {string} unescaped string
 */
export function unescapeUnitName(s) {
    return s.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Interpret one cgroup path component as an application unit, following the
 * systemd XDG naming scheme:
 *   app[-<launcher>]-<appid>-<random>.scope
 *   app[-<launcher>]-<appid>[@<random>].service
 * and Snap's  snap.<name>.<app>[-<random>].scope|service
 *
 * Literal `-` only separates fields; dashes inside IDs are escaped.
 *
 * @param {string} unit unit name, e.g. `app-gnome-org.gnome.Foo-123.scope`
 * @returns {{kind: 'flatpak'|'app'|'snap', appId: string, launcher?: string,
 *   snapName?: string, snapApp?: string}|null} parsed unit or null
 */
export function parseAppUnit(unit) {
    if (typeof unit !== 'string')
        return null;

    const snap = /^snap\.([^.]+)\.([^.]+?)(?:-[^.]*)?\.(?:scope|service)$/.exec(unit);
    if (snap) {
        const [, snapName, snapApp] = snap;
        return {kind: 'snap', appId: `${snapName}_${snapApp}`, snapName, snapApp};
    }

    let body;
    const scope = /^app-(.+)-[^-]+\.scope$/.exec(unit);
    const service = /^app-(.+?)(?:@[^@]*)?\.service$/.exec(unit);
    if (scope)
        body = scope[1];
    else if (service)
        body = service[1];
    else
        return null;

    const parts = body.split('-');
    let launcher = null;
    let escapedId;
    if (parts.length === 1) {
        escapedId = parts[0];
    } else if (parts.length === 2) {
        [launcher, escapedId] = parts;
    } else {
        return null;
    }

    let appId = unescapeUnitName(escapedId);
    // D-Bus activated: app-dbus\x2d:1.2\x2dorg.example.App@0.service
    const dbus = /^dbus-:[0-9.]+-(.+)$/.exec(appId);
    if (dbus) {
        launcher = 'dbus';
        appId = dbus[1];
    }
    if (appId === '')
        return null;

    const kind = launcher === 'flatpak' ? 'flatpak' : 'app';
    return launcher ? {kind, appId, launcher} : {kind, appId};
}

/**
 * Find the application unit in the contents of /proc/<pid>/cgroup.
 * Supports cgroup v2 (`0::/path`) and v1 (`N:name=systemd:/path`).
 *
 * @param {string} text file contents
 * @returns {object|null} result of parseAppUnit for the innermost app unit
 */
export function parseCgroup(text) {
    if (typeof text !== 'string')
        return null;
    const lines = text.split('\n').filter(l => l.trim() !== '');
    const line = lines.find(l => l.startsWith('0::')) ??
        lines.find(l => /^\d+:name=systemd:/.test(l));
    if (!line)
        return null;

    const path = line.slice(line.indexOf(':', line.indexOf(':') + 1) + 1);
    const components = path.split('/').filter(Boolean);
    for (let i = components.length - 1; i >= 0; i--) {
        const parsed = parseAppUnit(components[i]);
        if (parsed)
            return parsed;
    }
    return null;
}

/**
 * Parse /proc/<pid>/stat. The command name is in parentheses and may itself
 * contain spaces and parentheses, so fields are split after the last `)`.
 *
 * @param {string} text file contents
 * @returns {{pid: number, comm: string, state: string, ppid: number}|null}
 *   parsed fields or null when malformed
 */
export function parseStat(text) {
    if (typeof text !== 'string')
        return null;
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (open <= 0 || close < open)
        return null;
    const pid = Number.parseInt(text.slice(0, open).trim(), 10);
    const comm = text.slice(open + 1, close);
    const rest = text.slice(close + 1).trim().split(/\s+/);
    const state = rest[0];
    const ppid = Number.parseInt(rest[1], 10);
    if (!Number.isInteger(pid) || !state || !Number.isInteger(ppid))
        return null;
    return {pid, comm, state, ppid};
}

/**
 * Read `[Application] name=` from a .flatpak-info key file.
 *
 * @param {string} text file contents
 * @returns {string|null} Flatpak application ID
 */
export function parseFlatpakInfo(text) {
    if (typeof text !== 'string')
        return null;
    let section = null;
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (line === '' || line.startsWith('#'))
            continue;
        const header = /^\[(.+)\]$/.exec(line);
        if (header) {
            section = header[1];
            continue;
        }
        if (section === 'Application') {
            const kv = /^name\s*=\s*(.+)$/.exec(line);
            if (kv)
                return kv[1].trim();
        }
    }
    return null;
}
