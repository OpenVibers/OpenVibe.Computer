'use strict';
/**
 * Which coding agents on a machine of yours can take a job, and what to fix when one cannot (plan 49: choose a ready
 * machine for each harness).
 *
 * The reading is the machine's `fleet` as the machine registry answers it at GET /machines (Codes C9c; Contracts
 * bot.device-message@1 `fleet`): for each agent, whether it is installed and signed in, and its limit windows, read on
 * the machine by the OpenVibe.Codes runner's logins probe and stored by Bot at `fleet_at`. It carries no key, token or
 * account name, and nothing here adds one.
 *
 * Installed is not signed in, and a sign-in is not a finished job: "Ready" means only that nothing in the last reading
 * stands in the way of a job on this machine (the agent is installed and signed in, no limit window is full, the
 * machine has the Codes worker role and is online). Every line says when that reading was taken. A missing reading is
 * "no reading yet", never "nothing installed".
 *
 *   harnessesOf(machine, now) → null (not a Codes machine and no reading) | { at, agents: [{ agent, name, ready, reason, fix }] }
 */
// The agents OpenVibe.Codes' logins probe reports (its engine/logins.js); any other id is shown as it came.
const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode', 'command-code': 'Command Code', 'minimax-code': 'MiniMax Code' };
// A window this full takes no new job until it frees: the same line as Codes' router (engine/router.js windowFull).
const FULL_PCT = 95;
const AGENT = /^[a-z0-9-]{1,40}$/;

/** A time as "2026-12-22 08:10 UTC", or '' when it is not one. */
function whenUtc(v) {
    if (v == null || v === '') return '';
    const d = new Date(typeof v === 'number' ? v : String(v));
    return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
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

/** One agent's state on this machine: the first thing that stops a job, in the order a person fixes them. */
function stateOf(machine, a, now) {
    const roles = Array.isArray(machine.roles) ? machine.roles : [];
    if (a.installed !== true) return { ready: false, reason: 'Not installed', fix: 'agent' };
    if (a.signed_in !== true) return { ready: false, reason: 'Installed, not signed in', fix: 'agent' };
    const full = fullWindow(a.windows, now);
    if (full) {
        const frees = whenUtc(full.resets_at);
        return { ready: false, reason: `${String(full.name || 'Limit').slice(0, 40)} limit reached${frees ? `, frees ${frees}` : ''}`, fix: null };
    }
    if (!roles.includes('codes.worker')) return { ready: false, reason: 'This machine does not run Codes jobs', fix: 'role' };
    if (!machine.online) return { ready: false, reason: 'Machine offline', fix: null };
    return { ready: true, reason: 'Signed in, room left', fix: null };
}

function harnessesOf(machine, now = Date.now()) {
    if (!machine || typeof machine !== 'object') return null;
    const worker = Array.isArray(machine.roles) && machine.roles.includes('codes.worker');
    if (!Array.isArray(machine.fleet)) return worker ? { at: '', agents: [] } : null;
    const agents = machine.fleet
        .filter((a) => a && typeof a === 'object' && typeof a.agent === 'string' && AGENT.test(a.agent))
        .slice(0, 16)
        .map((a) => ({ agent: a.agent, name: NAMES[a.agent] || a.agent, ...stateOf(machine, a, now) }));
    return { at: whenUtc(machine.fleet_at), agents };
}

module.exports = { harnessesOf, whenUtc, FULL_PCT, NAMES };
