'use strict';
/**
 * The machine registry, read and used as the person (plan §AD.15: machines are Computer's). Bot holds the registry
 * until the move (its devices table: your own computers through the OpenVibe Link, and shared nodes); Computer is the
 * front door now, and every call carries the person's own token, so Bot answers exactly what it answers them.
 *
 *   list(token)                         → { machines: [machine] }
 *   get(token, id)                      → { machine }   (only the person's own machines; any other is 404)
 *   desks(token, id), shares(token, id)
 *   leaseCreate(token, id, body), leaseGet(token, id, desk), leaseCommand(token, id, desk, body), leaseEnd(token, id, desk)
 *   nodes()                             → Bot's public GET /nodes { nodes: [{ id, official, online, … }] } (the machines that
 *                                         serve other people: official ones by id, a community one never named), or null
 *
 * nodes() carries no token: the list is public (official machines by name, community ones unnamed). It is read at most
 * every nodesTtlMs (Bot caches it 30 s too); a failed read is null for that while, never an old answer.
 */
class MachinesError extends Error {
    constructor(status, body) { super(body.detail || body.title || body.error || `Machines answered ${status}`); this.status = status; this.code = body.code || 'computer.machines.upstream_error'; this.body = body; }
}

function createMachinesClient({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 10000, nodesTtlMs = 30000, now = () => Date.now() }) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    const id = (v) => encodeURIComponent(String(v || ''));
    async function request(token, path, { method = 'GET', body } = {}) {
        let res;
        try {
            res = await fetchImpl(`${base}/api/v1${path}`, {
                method, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
                ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (err) { throw new MachinesError(502, { detail: 'the machine registry could not be reached', code: 'computer.machines.unreachable' }); }
        const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
        if (!res.ok) throw new MachinesError(res.status, data);
        return data;
    }
    let shared = { at: -Infinity, value: null, inflight: null };
    async function readNodes() {
        try {
            const res = await fetchImpl(`${base}/api/v1/nodes`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
            const data = res.ok ? await res.json() : null;
            return data && Array.isArray(data.nodes) ? data : null;
        } catch { return null; }
    }
    async function nodes() {
        // A wall clock set back (NTP, a resumed VM) makes the age negative: that reading is read again, not kept until
        // the clock catches up with it.
        const age = now() - shared.at;
        if (age >= 0 && age < nodesTtlMs) return shared.value;
        shared.inflight = shared.inflight || readNodes().then((value) => { shared = { at: now(), value, inflight: null }; return value; });
        return shared.inflight;
    }
    return {
        nodes,
        list: (token) => request(token, '/machines'),
        get: (token, m) => request(token, `/machines/${id(m)}`),
        desks: (token, m) => request(token, `/machines/${id(m)}/desks`),
        shares: (token, m) => request(token, `/machines/${id(m)}/shares`),
        leaseCreate: (token, m, body) => request(token, `/machines/${id(m)}/desk-leases`, { method: 'POST', body: body || {} }),
        leaseGet: (token, m, desk) => request(token, `/machines/${id(m)}/desk-leases/${id(desk)}`),
        leaseCommand: (token, m, desk, body) => request(token, `/machines/${id(m)}/desk-leases/${id(desk)}/commands`, { method: 'POST', body: body || {} }),
        leaseEnd: (token, m, desk) => request(token, `/machines/${id(m)}/desk-leases/${id(desk)}`, { method: 'DELETE' }),
    };
}

module.exports = { createMachinesClient, MachinesError };
