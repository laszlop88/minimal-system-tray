// SPDX-License-Identifier: GPL-3.0-or-later
//
// Application identity resolution (FR-ID-01…08).
//
// Every tray item (and later every notification and LauncherEntry sender)
// is resolved to one canonical desktop ID: lowercase, without `.desktop`.
// Pure JavaScript (ADR 0006); dependencies are injected:
//
//   processInfo: {getPidForBusName(name), readCgroup(pid),
//                 readFlatpakInfo(pid), readParentPid(pid)}   (async)
//   shellApps:   {appIdForPid(pid) -> desktop ID | null,
//                 lookupDesktopId(candidate) -> desktop ID | null}
//
// Resolution order for a bus name (FR-ID-01..03):
//   PID → for the process and then each ancestor (FR-ID-02):
//       window tracker → cgroup app unit → .flatpak-info
//   → SNI Id / Title looked up in the app system
//   → unresolved
// No application-specific rules live here (FR-ID-08).

export const MAX_PARENT_DEPTH = 8;

export const Step = Object.freeze({
    WINDOW_TRACKER: 'window-tracker',
    CGROUP_APP: 'cgroup-app',
    CGROUP_FLATPAK: 'cgroup-flatpak',
    CGROUP_SNAP: 'cgroup-snap',
    FLATPAK_INFO: 'flatpak-info',
    SNI_ID: 'sni-id',
    SNI_TITLE: 'sni-title',
    UNRESOLVED: 'unresolved',
});

const CGROUP_STEPS = {app: Step.CGROUP_APP, flatpak: Step.CGROUP_FLATPAK, snap: Step.CGROUP_SNAP};

/**
 * Canonical form of a desktop ID: lowercase, without `application://`
 * prefix and `.desktop` suffix.
 *
 * @param {string} value desktop ID, file name or application URI
 * @returns {string|null} canonical ID, or null if empty/invalid
 */
export function canonicalDesktopId(value) {
    if (typeof value !== 'string')
        return null;
    let id = value.trim();
    if (id.startsWith('application://'))
        id = id.slice('application://'.length);
    if (id.toLowerCase().endsWith('.desktop'))
        id = id.slice(0, -'.desktop'.length);
    id = id.toLowerCase();
    return id === '' ? null : id;
}

/**
 * Lookup candidates derived from an SNI Id or Title (FR-ID-03).
 *
 * @param {string} value Id or Title
 * @returns {string[]} distinct, non-empty candidates
 */
export function nameCandidates(value) {
    if (typeof value !== 'string')
        return [];
    const trimmed = value.trim();
    if (trimmed === '')
        return [];
    const lower = trimmed.toLowerCase();
    return [...new Set([trimmed, lower, lower.replace(/\s+/g, '-'), lower.replace(/\s+/g, '')])];
}

export class ApplicationIdentityResolver {
    /**
     * @param {object} options options
     * @param {object} options.processInfo see module comment
     * @param {object} options.shellApps see module comment
     * @param {object} options.logger logger (category AppIdentity)
     */
    constructor({processInfo, shellApps, logger}) {
        this._proc = processInfo;
        this._shell = shellApps;
        this._log = logger;
        this._cache = new Map(); // busName -> Promise<result>
    }

    /**
     * Resolve the application behind a bus name. Cached per bus name; the
     * SNI Id/Title are only used as a last resort.
     *
     * @param {string} busName item bus name (unique or well-known)
     * @param {{id?: string, title?: string}} [sni] SNI Id and Title
     * @returns {Promise<{desktopId: string|null, step: string, depth: number,
     *   pid: number|null}>} result; never rejects
     */
    resolve(busName, sni = {}) {
        let pending = this._cache.get(busName);
        if (!pending) {
            pending = this._resolve(busName, sni);
            this._cache.set(busName, pending);
        }
        return pending;
    }

    /** Drop the cached identity of a bus name (owner vanished, FR-ID-05). */
    forget(busName) {
        this._cache.delete(busName);
    }

    /** Drop all cached identities. */
    clear() {
        this._cache.clear();
    }

    /** @returns {number} number of cached bus names */
    get cacheSize() {
        return this._cache.size;
    }

    // --- resolution chain -------------------------------------------------------------

    async _resolve(busName, sni) {
        const pid = await this._safe('getPidForBusName', () => this._proc.getPidForBusName(busName), busName);

        let result = null;
        if (pid)
            result = await this._resolveProcessChain(pid, busName);
        result ??= this._resolveByName(sni);
        result ??= {desktopId: null, step: Step.UNRESOLVED, depth: 0};
        result.pid = pid ?? null;

        if (result.desktopId) {
            this._log.info('application identity resolved', {
                busName, pid: result.pid, desktopId: result.desktopId,
                step: result.step, depth: result.depth,
            });
        } else {
            this._log.info('application identity unresolved', {busName, pid: result.pid});
        }
        return result;
    }

    async _resolveProcessChain(startPid, busName) {
        const seen = new Set();
        let pid = startPid;
        for (let depth = 0; pid && depth <= MAX_PARENT_DEPTH && !seen.has(pid); depth++) {
            seen.add(pid);

            const fromWindow = canonicalDesktopId(
                await this._safe('appIdForPid', () => this._shell.appIdForPid(pid), busName));
            if (fromWindow)
                return {desktopId: fromWindow, step: Step.WINDOW_TRACKER, depth};

            const unit = await this._safe('readCgroup', () => this._proc.readCgroup(pid), busName);
            const fromCgroup = canonicalDesktopId(unit?.appId);
            if (fromCgroup)
                return {desktopId: fromCgroup, step: CGROUP_STEPS[unit.kind] ?? Step.CGROUP_APP, depth};

            const fromFlatpak = canonicalDesktopId(
                await this._safe('readFlatpakInfo', () => this._proc.readFlatpakInfo(pid), busName));
            if (fromFlatpak)
                return {desktopId: fromFlatpak, step: Step.FLATPAK_INFO, depth};

            pid = await this._safe('readParentPid', () => this._proc.readParentPid(pid), busName);
        }
        return null;
    }

    _resolveByName(sni) {
        for (const [field, step] of [['id', Step.SNI_ID], ['title', Step.SNI_TITLE]]) {
            for (const candidate of nameCandidates(sni?.[field])) {
                let found = null;
                try {
                    found = canonicalDesktopId(this._shell.lookupDesktopId(candidate));
                } catch (error) {
                    this._log.warn('app lookup failed', {operation: 'lookupDesktopId', error});
                }
                if (found)
                    return {desktopId: found, step, depth: 0};
            }
        }
        return null;
    }

    /** Run one injected lookup; failures are logged and treated as "no data". */
    async _safe(operation, fn, busName) {
        try {
            return (await fn()) ?? null;
        } catch (error) {
            this._log.warn('identity lookup step failed', {operation, busName, error});
            return null;
        }
    }
}
