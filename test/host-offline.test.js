'use strict';
// Plan 285 (a connected personal node's disconnect behavior): Run ends a computer with host_lost only when Bot says the
// machine no longer holds its desk, so a computer whose machine went offline still reads running, and its desk time is
// still metered. The home list and the computer page say so beside Stop, and only on a firm "offline" from the registry.
//   node --test test/host-offline.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { hostOffline, machineOf, nodeOf } = require('../server/host-offline');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', machinesUrl: 'https://openvibe.bot', browserFreeMinutes: null, desktopFreeMinutes: null };
function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', role: 'user' }; next(); },
        extractToken: (req) => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return m ? m[1] : null; },
    };
}
async function serve(opts, cfg = {}) {
    const { app } = createApp({ config: { ...config, ...cfg }, sso: fakeSso(), ...opts });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}
const OWN = 'dev_01JOWN00000000000000000000';
const HOSTED = 'dev_01JHOST0000000000000000000';
const UP = 'dev_01JUP000000000000000000000';
const OLD = 'dev_01JOLD000000000000000000000';
const COMMUNITY = 'dev_01JCOMM0000000000000000000';
const placed = (machine, trust) => ({ machine, desk: 'desk-1', trust, offer_id: null, region: null, reasons: [] });
const session = (id, state, placement) => ({ id, kind: 'browser', state, placement, usage: { desk_seconds: 120 }, created_at: '2026-12-23T08:00:00.000Z' });
// The person's own machines: all Bot's /machines answers them.
const mine = [
    { id: OWN, name: 'Studio PC', online: false, roles: ['desks.host'] },
    { id: UP, name: 'Laptop', online: true, roles: ['desks.host'] },
    { id: OLD, name: 'Old box', online: false, roles: ['desks.host'] },
];
// Bot's public /nodes: an official machine by its id, a community one never named.
const nodes = [
    { id: HOSTED, name: 'ov-node-01', official: true, online: false },
    { id: 'community-1', name: 'Community machine', official: false, online: false },
];
// A stand-in that answers as Bot does: /machines/:id only for the person's own machine, 404 for any other.
const notYours = () => Object.assign(new Error('no such machine of yours'), { status: 404, code: 'bot.device_not_found' });
const bot = (extra = {}) => ({
    list: async () => ({ machines: mine }),
    get: async (_t, id) => { const m = mine.find((x) => x.id === id); if (!m) throw notYours(); return { machine: m }; },
    nodes: async () => ({ nodes }),
    ...extra,
});
const page = { get: async () => ({ machine: null }), control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}) };
const get = (base, path) => fetch(`${base}${path}`, { headers: { cookie: 'ov_token=person-a' } });

test('only a firm offline from the registry, on an open computer, says so; what it costs follows Run\'s trust and whether charging is on', () => {
    const own = hostOffline(session('ses_1', 'running', placed(OWN, 'user-owned')), mine[0], { charging: true });
    assert.equal(own.cost, 'free'); assert.doesNotMatch(own.note, /minutes/, 'your own machine: no word of money');
    assert.match(own.note, /^Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.$/);
    assert.match(hostOffline(session('ses_2', 'starting', placed(HOSTED, 'first-party')), nodes[0], { charging: true }).note, /Its minutes still count until it ends\./);
    // Charging off: OpenVibe's machines are free today (the pricing page), so the note says nothing about minutes counting.
    for (const trust of ['first-party', 'community', undefined]) {
        const today = hostOffline(session('ses_2', 'running', placed(HOSTED, trust)), nodes[0], { charging: false });
        assert.equal(today.cost, 'free-today', String(trust)); assert.doesNotMatch(today.note, /minutes|count/, String(trust));
        assert.equal(hostOffline(session('ses_2', 'running', placed(HOSTED, trust)), nodes[0]).cost, 'free-today', 'charging is off unless said');
    }
    // A session from before Run reported trust: its minutes may count, never "free".
    assert.equal(hostOffline(session('ses_3', 'running', placed(OLD, undefined)), mine[2], { charging: true }).cost, 'unknown');
    assert.equal(hostOffline(session('ses_3', 'running', placed(OLD, 'something-new')), mine[2], { charging: true }).cost, 'unknown');
    for (const [why, s, m] of [
        ['online', session('a', 'running', placed(UP, 'user-owned')), mine[1]],
        ['ended', session('b', 'ended', placed(OWN, 'user-owned')), mine[0]],
        ['placing', session('c', 'placing', null), mine[0]],
        ['online unknown', session('d', 'running', placed(OWN, 'user-owned')), { id: OWN }],
        ['online not a boolean', session('e', 'running', placed(OWN, 'user-owned')), { id: OWN, online: 'false' }],
        ['another machine', session('f', 'running', placed(OWN, 'user-owned')), nodes[0]],
        ['no lookup', session('g', 'running', placed(OWN, 'user-owned')), null],
    ]) assert.equal(hostOffline(s, m, { charging: true }), null, why);
    assert.equal(machineOf(session('h', 'running', placed(OWN, 'user-owned')), null), null, 'a failed list is not a machine');
    assert.equal(machineOf(session('h', 'running', placed('dev_01JGONE00000000000000000000', 'user-owned')), mine), null, 'a machine not in the list is not offline');
    assert.equal(nodeOf(session('i', 'running', placed(HOSTED, 'first-party')), nodes), nodes[0]);
    assert.equal(nodeOf(session('i', 'running', placed('community-1', 'community')), nodes), null, 'a community machine is never matched');
    assert.equal(nodeOf(session('i', 'running', placed(HOSTED, 'first-party')), null), null, 'a failed /nodes is not a machine');
});

test('the home list: the note under each computer whose machine is offline, yours or OpenVibe\'s; none when the registry fails', async (t) => {
    const sessions = [
        session('ses_own', 'running', placed(OWN, 'user-owned')),
        session('ses_hosted', 'running', placed(HOSTED, 'first-party')),
        session('ses_comm', 'running', placed(COMMUNITY, 'community')),
        session('ses_up', 'running', placed(UP, 'user-owned')),
        { ...session('ses_done', 'ended', placed(OWN, 'user-owned')), ended_at: '2026-12-23T08:30:00.000Z' },
    ];
    const run = { list: async () => ({ sessions }) };
    const rowsOf = (html) => { const rows = html.split('<li>').filter((x) => x.includes('/computers/ses_') || x.includes('Browser computer')); return (id) => rows.find((x) => x.includes(`…${id.slice(-4).toUpperCase()}`)); };
    const s = await serve({ run, machines: bot() }, { charging: true }); t.after(s.close);
    const html = await (await get(s.base, '/')).text();
    const row = rowsOf(html);
    assert.match(row('ses_own'), /<form method="post" action="\/computers\/ses_own\/stop">.*<p class="host-off" data-cost="free">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p><\/li>/);
    assert.match(row('ses_hosted'), /<p class="host-off" data-cost="counts">[^<]*Its minutes still count until it ends\./, 'OpenVibe\'s machine, from Bot\'s public /nodes');
    assert.doesNotMatch(row('ses_comm'), /host-off/, 'a community machine is not named in /nodes: not known');
    assert.doesNotMatch(row('ses_up'), /host-off/, 'online machine: nothing');
    assert.doesNotMatch(row('ses_done'), /host-off/, 'ended: nothing');
    assert.equal((html.match(/class="host-off"/g) || []).length, 2);

    // Charging off (the default): OpenVibe's machines are free today, so no word that its minutes count.
    const off = await serve({ run, machines: bot() }); t.after(off.close);
    const today = rowsOf(await (await get(off.base, '/')).text());
    assert.match(today('ses_hosted'), /<p class="host-off" data-cost="free-today">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p>/);

    // The note adds no call of its own: the home page reads /nodes once for the start form (plan 49), and the note matches
    // OpenVibe's machine in that same answer.
    let asked = 0;
    const once = await serve({ run, machines: bot({ nodes: async () => { asked++; return { nodes }; } }) }, { charging: true }); t.after(once.close);
    assert.match(rowsOf(await (await get(once.base, '/')).text())('ses_hosted'), /data-cost="counts"/);
    assert.equal(asked, 1, 'one /nodes read for the start form and the note together');

    const down = await serve({ run, machines: { list: async () => { throw new Error('registry down'); }, nodes: async () => { throw new Error('registry down'); } } }); t.after(down.close);
    const quiet = await get(down.base, '/');
    assert.equal(quiet.status, 200);
    assert.doesNotMatch(await quiet.text(), /host-off/, 'a failed lookup is not "offline"');
});

test('the computer page asks the registry as the person, yours from /machines/:id and OpenVibe\'s from /nodes, and says so only when it is offline', async (t) => {
    const asked = [];
    let current = session('ses_own', 'running', placed(OWN, 'user-owned'));
    let answer = async (token, id) => { asked.push([token, id]); return bot().get(token, id); };
    const run = { ...page, get: async () => current };
    const s = await serve({ run, machines: bot({ get: (...a) => answer(...a) }) }, { charging: true }); t.after(s.close);

    let html = await (await get(s.base, '/computers/ses_own')).text();
    assert.match(html, /<p class="host-off" data-host-off data-cost="free" role="status">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p><\/section>/);
    assert.deepEqual(asked, [['person-a', OWN]], 'the person\'s token, the placement\'s machine');

    current = session('ses_hosted', 'running', placed(HOSTED, 'first-party'));
    assert.match(await (await get(s.base, '/computers/ses_hosted')).text(), /data-host-off data-cost="counts" role="status">[^<]*Its minutes still count until it ends\./, 'Bot 404s /machines/:id for OpenVibe\'s machine; /nodes answers');
    // Made before Run set trust: not yours (404), so /nodes; its minutes may count.
    current = session('ses_old', 'running', placed(HOSTED, undefined));
    assert.match(await (await get(s.base, '/computers/ses_old')).text(), /data-host-off data-cost="unknown" role="status">[^<]*Its minutes may still count\./);
    current = session('ses_comm', 'running', placed(COMMUNITY, 'community'));
    assert.doesNotMatch(await (await get(s.base, '/computers/ses_comm')).text(), /host-off/);

    current = session('ses_up', 'running', placed(UP, 'user-owned'));
    assert.doesNotMatch(await (await get(s.base, '/computers/ses_up')).text(), /host-off/);

    asked.length = 0;
    current = { ...session('ses_done', 'ended', placed(OWN, 'user-owned')), end: { reason: 'host_lost', detail: null } };
    assert.doesNotMatch(await (await get(s.base, '/computers/ses_done')).text(), /host-off/);
    assert.deepEqual(asked, [], 'an ended computer asks nothing of the registry');

    current = session('ses_own', 'running', placed(OWN, 'user-owned'));
    answer = async () => { throw Object.assign(new Error('registry down'), { status: 502 }); };
    const failed = await get(s.base, '/computers/ses_own');
    assert.equal(failed.status, 200, 'the page stays up');
    assert.doesNotMatch(await failed.text(), /host-off/, 'a failed lookup is not "offline"');

    // Charging off: OpenVibe's machine, no word that its minutes count.
    const free = await serve({ run, machines: bot() }); t.after(free.close);
    current = session('ses_hosted', 'running', placed(HOSTED, 'first-party'));
    const today = await (await get(free.base, '/computers/ses_hosted')).text();
    assert.match(today, /data-host-off data-cost="free-today" role="status">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p>/);
});

// The home page makes no lookup of its own for the note (it reuses the start form's /nodes read, whose wait the client caps
// at 3 s), so only the computer page's lookups are held here.
test('a registry that never answers does not hold the computer page: it renders without the note', { timeout: 5000 }, async (t) => {
    const never = () => new Promise(() => {});
    let current = session('ses_own', 'running', placed(OWN, 'user-owned'));
    const run = { ...page, get: async () => current };
    const s = await serve({ run, machines: { list: async () => ({ machines: mine }), get: never, nodes: never }, noteWaitMs: 25 }, { charging: true }); t.after(s.close);
    const one = await get(s.base, '/computers/ses_own');
    assert.equal(one.status, 200);
    assert.doesNotMatch(await one.text(), /host-off/, 'a late lookup is not "offline"');
    current = session('ses_hosted', 'running', placed(HOSTED, 'first-party'));
    const hosted = await get(s.base, '/computers/ses_hosted');
    assert.equal(hosted.status, 200);
    assert.doesNotMatch(await hosted.text(), /host-off/, 'a late /nodes is not "offline"');
});

// The real registry client (main's nodes(): public, no token, read at most every 30 s): both pages find OpenVibe's
// offline machine through it, and the person's token never goes to the public list.
test('with the real registry client, the note reads OpenVibe\'s machine from the public /nodes, once, without the person\'s token', async (t) => {
    const { createMachinesClient } = require('../server/machines-client');
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
        const path = new URL(url).pathname;
        seen.push([path, (init.headers || {}).authorization]);
        const json = path === '/api/v1/nodes' ? { nodes } : path === '/api/v1/machines' ? { machines: mine } : null;
        return json ? { ok: true, status: 200, json: async () => json } : { ok: false, status: 404, json: async () => ({ code: 'bot.device_not_found' }) };
    };
    const machines = createMachinesClient({ baseUrl: 'https://openvibe.bot', fetchImpl });
    const hosted = session('ses_hosted', 'running', placed(HOSTED, 'first-party'));
    const run = { ...page, list: async () => ({ sessions: [hosted] }), get: async () => hosted };
    const s = await serve({ run, machines }, { charging: true }); t.after(s.close);
    assert.match(await (await get(s.base, '/')).text(), /<p class="host-off" data-cost="counts">/);
    assert.match(await (await get(s.base, '/computers/ses_hosted')).text(), /data-host-off data-cost="counts" role="status">/);
    const reads = seen.filter(([p]) => p === '/api/v1/nodes');
    assert.equal(reads.length, 1, 'one read in 30 s serves both pages');
    assert.equal(reads[0][1], undefined, 'no person token on the public list');
});

test('the live page hides the note once Run says the computer ended (a late answer never leaves it saying "not seen stop")', async () => {
    const vm = require('node:vm');
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'computer-screen.js'), 'utf8');
    // Any element the script touches: attributes, listeners and children answer, and nothing is drawn.
    const el = (attrs = {}) => new Proxy({ hidden: false, textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {} }, dataset: {} }, {
        get: (o, k) => (k in o ? o[k] : k === 'getAttribute' ? (n) => attrs[n] ?? null : k === 'querySelector' ? () => el() : k === 'querySelectorAll' ? () => [] : () => {}),
        set: (o, k, v) => { o[k] = v; return true; },
    });
    const hostOff = el();
    const root = el({ 'data-id': 'ses_own', 'data-state': 'starting' });
    const document = { hidden: false, querySelector: (q) => (q === '[data-live]' ? root : q === '[data-host-off]' ? hostOff : el()), addEventListener() {} };
    let answers = 0;
    const fetch = async (url) => { if (String(url) === '/api/v1/computers/ses_own') answers++; return { ok: true, json: async () => (String(url) === '/api/v1/computers/ses_own' ? { state: 'ended', end_reason: 'host_lost' } : { actions: [] }) }; };
    vm.runInNewContext(src, { document, fetch, window: { addEventListener() {}, setTimeout: () => 0, clearTimeout() {} }, setInterval: () => 0, setTimeout: () => 0, clearTimeout() {}, Date, Math, JSON, String, Number, encodeURIComponent, AbortSignal, Error, console });
    for (let i = 0; i < 20 && !hostOff.hidden; i++) await new Promise((r) => setImmediate(r));
    assert.equal(answers, 1, 'the script asked Run once at load');
    assert.equal(hostOff.hidden, true);
});
