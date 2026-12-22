'use strict';
/**
 * Which coding agents on a machine of yours can take a job, and what to fix when one cannot (plan 49: choose a ready
 * machine for each harness).
 *
 * The reading is the machine's `fleet` as the machine registry answers it at GET /machines (Codes C9c; Contracts
 * bot.device-message@1 `fleet`): for each agent, whether it is installed and signed in, and its limit windows, read on
 * the machine by the OpenVibe.Codes runner's logins probe. It carries no key, token or account name, and nothing here
 * adds one.
 *
 * When it was checked. `fleet_at` is when Bot stored a heartbeat that carried the reading, not when the probe ran: the
 * Link sends its last good reading with every heartbeat, keeps it when a probe fails, and Bot stores an unchanged one
 * again every minute. So `fleet_at` only says a report was received. The time of the check itself is the machine's
 * `fleet_checked_at` (when its logins probe last succeeded), and a reading counts only through it:
 *   fresh    checked within FRESH_MS (the Link probes every 60 s)
 *   stale    checked longer ago: the probe has stopped succeeding, or the machine has stopped reporting
 *   unknown  no check time (only a receipt time, or none), or one too far in the future to trust
 * An agent is Ready, the one confirmed state, only on a fresh check; a reading of unknown or stale age that has nothing
 * against it is "not confirmed", never Ready.
 *
 * Whether it runs Codes jobs. A saved `codes.worker` role is the owner's request, not a capability: the Link starts its
 * job worker for it only where the machine was installed with one and its sandbox probe passes. Bot sends a Codes job
 * (runtime class `code`) to a machine only when its Link reports a worker with that class (`worker.classes`), so that
 * report decides:
 *   current  the Link reports a `code` worker and the role is saved
 *   legacy   the Link reports a `code` worker set up on the machine itself, without the role (before roles existed)
 *   missing  no `code` worker is reported, whatever the role says
 *
 * Installed is not signed in, and a sign-in is not a finished job: "Ready" means only that nothing in a fresh check
 * stands in the way of a job on this machine. A missing reading is "no reading yet", never "nothing installed".
 *
 *   harnessesOf(machine, now) → null (no Codes runner reported or asked for, and no reading)
 *                             | { check: { state, at, received }, worker, agents: [{ agent, name, state, ready, reason, fix }] }
 */
// The agents OpenVibe.Codes' logins probe reports (its engine/logins.js); any other id is shown as it came.
const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode', 'command-code': 'Command Code', 'minimax-code': 'MiniMax Code' };
// A window this full takes no new job until it frees: the same line as Codes' router (engine/router.js windowFull).
const FULL_PCT = 95;
// A check is fresh for five of the Link's 60-second probes (OpenVibe.Link internal/fleet DefaultInterval).
const FRESH_MS = 5 * 60_000;
// A check time this far ahead of our clock is not a time to trust.
const SKEW_MS = 2 * 60_000;
// The runtime class Codes' jobs run in (OpenVibe.Codes server/domain/run-client.js `class: 'code'`).
const CODE_CLASS = 'code';
const ROLE = 'codes.worker';
const AGENT = /^[a-z0-9-]{1,40}$/;

/** A time as milliseconds, or NaN when it is not one. */
function msOf(v) {
    if (v == null || v === '') return NaN;
    const t = typeof v === 'number' ? v : Date.parse(String(v));
    return Number.isFinite(t) ? t : NaN;
}

/** A time as "2026-12-22 08:10 UTC", or '' when it is not one. */
function whenUtc(v) {
    const t = msOf(v);
    return Number.isNaN(t) ? '' : `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** When the agents were last checked, and what that is worth: fresh, stale or unknown. `received` is Bot's receipt. */
function checkOf(machine, now) {
    const received = whenUtc(machine.fleet_at);
    const checked = msOf(machine.fleet_checked_at);
    if (Number.isNaN(checked) || checked > now + SKEW_MS) return { state: 'unknown', at: '', received };
    return { state: now - checked <= FRESH_MS ? 'fresh' : 'stale', at: whenUtc(checked), received };
}

/** Whether the machine's Link reports a worker that runs Codes jobs: current, legacy (no role saved) or missing. */
function workerOf(machine) {
    const w = machine.worker;
    const classes = w && typeof w === 'object' && Array.isArray(w.classes) ? w.classes : [];
    if (!classes.includes(CODE_CLASS)) return 'missing';
    return Array.isArray(machine.roles) && machine.roles.includes(ROLE) ? 'current' : 'legacy';
}

/** The first window that has no room for a new job, read as Codes' router reads it. */
function fullWindow(windows, now) {
    for (const w of Array.isArray(windows) ? windows : []) {
        if (!w || typeof w !== 'object') continue;
        const resets = w.resets_at ? Date.parse(String(w.resets_at)) : NaN;
        if (Number.isFinite(resets) && resets <= now) continue;   // it has freed since it was read
        const used = Number(w.used); const limit = Number(w.limit);
        if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0 && (used / limit) * 100 >= FULL_PCT) return w;
    }
    return null;
}

const blocked = (reason, fix = null) => ({ state: 'blocked', ready: false, reason, fix });

/** One agent's state on this machine: the first thing that stops a job, in the order a person fixes them. */
function stateOf(machine, a, ctx, now) {
    if (a.installed !== true) return blocked('Not installed', 'agent');
    if (a.signed_in !== true) return blocked('Installed, not signed in', 'agent');
    const full = fullWindow(a.windows, now);
    if (full) {
        const frees = whenUtc(full.resets_at);
        return blocked(`${String(full.name || 'Limit').slice(0, 40)} limit reached${frees ? `, frees ${frees}` : ''}`);
    }
    if (ctx.worker === 'missing') {
        return ctx.role
            ? blocked('Codes worker role is on, but the machine reports no Codes job runner', 'worker')
            : blocked('This machine does not run Codes jobs', 'role');
    }
    if (!machine.online) return blocked('Machine offline');
    if (ctx.check.state === 'unknown') return { state: 'unconfirmed', ready: false, reason: 'Signed in, room left in its last report, but when that was checked is not known', fix: null };
    if (ctx.check.state === 'stale') return { state: 'unconfirmed', ready: false, reason: 'Signed in, room left when last checked, but that check is stale', fix: null };
    return { state: 'ready', ready: true, reason: 'Signed in, room left', fix: null };
}

function harnessesOf(machine, now = Date.now()) {
    if (!machine || typeof machine !== 'object') return null;
    const role = Array.isArray(machine.roles) && machine.roles.includes(ROLE);
    const worker = workerOf(machine);
    const check = checkOf(machine, now);
    if (!Array.isArray(machine.fleet)) return role || worker !== 'missing' ? { check, worker, agents: [] } : null;
    const ctx = { role, worker, check };
    const agents = machine.fleet
        .filter((a) => a && typeof a === 'object' && typeof a.agent === 'string' && AGENT.test(a.agent))
        .slice(0, 16)
        .map((a) => ({ agent: a.agent, name: NAMES[a.agent] || a.agent, ...stateOf(machine, a, ctx, now) }));
    return { check, worker, agents };
}

module.exports = { harnessesOf, whenUtc, FULL_PCT, FRESH_MS, CODE_CLASS, NAMES };
