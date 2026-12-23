'use strict';
/**
 * A computer Run still counts as open whose machine the registry says is offline (plan 285: a connected personal node's
 * disconnect behavior, and what is spent while it is gone).
 *
 * Run ends a session with host_lost only when Bot answers that the machine no longer holds its desk (OpenVibe.Run
 * server/sessions/service.js: a failed lease check counts as nothing, and the session stays running). Until then the
 * session reads running, and Run meters its desk time a minute at a time (run:<session>:<minute>). So a computer whose
 * machine went offline still says running here, and on OpenVibe's machines its minutes still count. This says so, and
 * points at Stop, which ends it at Run and its desk time with it.
 *
 * Only a firm answer counts: the machine must be in the registry's answer with online === false. A failed lookup, a
 * machine not in the answer, or an online that is not a boolean is "not known", never "offline".
 *
 * Where the answer comes from: Bot answers /machines and /machines/:id only for the person's own machines (any other is
 * 404 "no such machine of yours"), so an OpenVibe machine is looked up in Bot's public /nodes, which names official
 * machines by id with their online state. A community machine is never named there, so it stays "not known".
 *
 * What it says about money agrees with the pricing page: while charging is off (config.charging) OpenVibe's machines
 * are free today, so the note says nothing about minutes counting.
 *
 *   hostOffline(session, machine, { charging }) → null | { machine, cost: 'free' | 'free-today' | 'counts' | 'unknown', note }
 *   machineOf(session, mine)      → the registry's machine the session runs on, or null
 *   nodeOf(session, nodes)        → the official machine from Bot's /nodes the session runs on, or null
 */
const OPEN = new Set(['starting', 'running']);
const PAID = new Set(['first-party', 'partner', 'community']);

/** The machine the session's placement names, from the registry's list; null when either is missing. */
function machineOf(session, mine) {
    const id = session && session.placement && session.placement.machine;
    if (!id || !Array.isArray(mine)) return null;
    return mine.find((m) => m && typeof m === 'object' && m.id === id) || null;
}

/** The official machine the session's placement names, from Bot's public /nodes; null for a community one or none. */
function nodeOf(session, nodes) {
    const id = session && session.placement && session.placement.machine;
    if (!id || !Array.isArray(nodes)) return null;
    return nodes.find((n) => n && typeof n === 'object' && n.official === true && n.id === id) || null;
}

function hostOffline(session, machine, { charging = false } = {}) {
    if (!session || !OPEN.has(session.state)) return null;
    const placed = session.placement && session.placement.machine;
    if (!placed || !machine || typeof machine !== 'object' || machine.id !== placed || machine.online !== false) return null;
    // A session from before Run reported trust has none: its minutes may count, so say "may", never "free".
    const trust = session.placement.trust;
    // Charging off: your own machines are free and OpenVibe's are free today (the pricing page), so no word of money.
    const cost = trust === 'user-owned' ? 'free' : !charging ? 'free-today' : PAID.has(trust) ? 'counts' : 'unknown';
    const spend = cost === 'counts' ? ' Its minutes still count until it ends.' : cost === 'unknown' ? ' Its minutes may still count.' : '';
    return { machine: placed, cost, note: `Its machine is offline, so Run has not seen this computer stop.${spend} Stop it to end it now.` };
}

module.exports = { hostOffline, machineOf, nodeOf };
