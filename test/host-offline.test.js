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
const { hostOffline, machineOf } = require('../server/host-offline');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', machinesUrl: 'https://openvibe.bot', browserFreeMinutes: null, desktopFreeMinutes: null };
function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', role: 'user' }; next(); },
        extractToken: (req) => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return m ? m[1] : null; },
    };
}
async function serve(opts) {
    const { app } = createApp({ config, sso: fakeSso(), ...opts });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}
const OWN = 'dev_01JOWN00000000000000000000';
const HOSTED = 'dev_01JHOST0000000000000000000';
const UP = 'dev_01JUP000000000000000000000';
const OLD = 'dev_01JOLD000000000000000000000';
const placed = (machine, trust) => ({ machine, desk: 'desk-1', trust, offer_id: null, region: null, reasons: [] });
const session = (id, state, placement) => ({ id, kind: 'browser', state, placement, usage: { desk_seconds: 120 }, created_at: '2026-12-23T08:00:00.000Z' });
const mine = [
    { id: OWN, name: 'Studio PC', online: false, roles: ['desks.host'] },
    { id: HOSTED, name: 'ov-node-01', online: false, roles: ['desks.host'] },
    { id: UP, name: 'Laptop', online: true, roles: ['desks.host'] },
    { id: OLD, name: 'Old box', online: false, roles: ['desks.host'] },
];
const page = { get: async () => ({ machine: null }), control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}) };
const get = (base, path) => fetch(`${base}${path}`, { headers: { cookie: 'ov_token=person-a' } });

test('only a firm offline from the registry, on an open computer, says so; what it costs follows Run\'s trust', () => {
    const own = hostOffline(session('ses_1', 'running', placed(OWN, 'user-owned')), mine[0]);
    assert.equal(own.cost, 'free'); assert.doesNotMatch(own.note, /minutes/, 'your own machine: no word of money');
    assert.match(own.note, /^Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.$/);
    assert.match(hostOffline(session('ses_2', 'starting', placed(HOSTED, 'first-party')), mine[1]).note, /Its minutes still count until it ends\./);
    // A session from before Run reported trust: its minutes may count, never "free".
    assert.equal(hostOffline(session('ses_3', 'running', placed(OLD, undefined)), mine[3]).cost, 'unknown');
    assert.equal(hostOffline(session('ses_3', 'running', placed(OLD, 'something-new')), mine[3]).cost, 'unknown');
    for (const [why, s, m] of [
        ['online', session('a', 'running', placed(UP, 'user-owned')), mine[2]],
        ['ended', session('b', 'ended', placed(OWN, 'user-owned')), mine[0]],
        ['placing', session('c', 'placing', null), mine[0]],
        ['online unknown', session('d', 'running', placed(OWN, 'user-owned')), { id: OWN }],
        ['online not a boolean', session('e', 'running', placed(OWN, 'user-owned')), { id: OWN, online: 'false' }],
        ['another machine', session('f', 'running', placed(OWN, 'user-owned')), mine[1]],
        ['no lookup', session('g', 'running', placed(OWN, 'user-owned')), null],
    ]) assert.equal(hostOffline(s, m), null, why);
    assert.equal(machineOf(session('h', 'running', placed(OWN, 'user-owned')), null), null, 'a failed list is not a machine');
    assert.equal(machineOf(session('h', 'running', placed('dev_01JGONE00000000000000000000', 'user-owned')), mine), null, 'a machine not in the list is not offline');
});

test('the home list: the note under each computer whose machine is offline, none when the registry fails', async (t) => {
    const sessions = [
        session('ses_own', 'running', placed(OWN, 'user-owned')),
        session('ses_hosted', 'running', placed(HOSTED, 'first-party')),
        session('ses_up', 'running', placed(UP, 'user-owned')),
        { ...session('ses_done', 'ended', placed(OWN, 'user-owned')), ended_at: '2026-12-23T08:30:00.000Z' },
    ];
    const run = { list: async () => ({ sessions }) };
    const s = await serve({ run, machines: { list: async () => ({ machines: mine }) } }); t.after(s.close);
    const html = await (await get(s.base, '/')).text();
    const rows = html.split('<li>').filter((x) => x.includes('/computers/ses_') || x.includes('Browser computer'));
    const row = (id) => rows.find((x) => x.includes(`…${id.slice(-4).toUpperCase()}`));
    assert.match(row('ses_own'), /<form method="post" action="\/computers\/ses_own\/stop">.*<p class="host-off" data-cost="free">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p><\/li>/);
    assert.match(row('ses_hosted'), /<p class="host-off" data-cost="counts">[^<]*Its minutes still count until it ends\./);
    assert.doesNotMatch(row('ses_up'), /host-off/, 'online machine: nothing');
    assert.doesNotMatch(row('ses_done'), /host-off/, 'ended: nothing');
    assert.equal((html.match(/class="host-off"/g) || []).length, 2);

    const down = await serve({ run, machines: { list: async () => { throw new Error('registry down'); } } }); t.after(down.close);
    const quiet = await get(down.base, '/');
    assert.equal(quiet.status, 200);
    assert.doesNotMatch(await quiet.text(), /host-off/, 'a failed lookup is not "offline"');
});

test('the computer page asks the registry for its own machine as the person, and says so only when it is offline', async (t) => {
    const asked = [];
    let current = session('ses_own', 'running', placed(OWN, 'user-owned'));
    let answer = async (token, id) => { asked.push([token, id]); return { machine: mine.find((m) => m.id === id) }; };
    const run = { ...page, get: async () => current };
    const s = await serve({ run, machines: { list: async () => ({ machines: mine }), get: (...a) => answer(...a) } }); t.after(s.close);

    let html = await (await get(s.base, '/computers/ses_own')).text();
    assert.match(html, /<p class="host-off" data-host-off data-cost="free" role="status">Its machine is offline, so Run has not seen this computer stop\. Stop it to end it now\.<\/p><\/section>/);
    assert.deepEqual(asked, [['person-a', OWN]], 'the person\'s token, the placement\'s machine');

    current = session('ses_hosted', 'running', placed(HOSTED, 'first-party'));
    assert.match(await (await get(s.base, '/computers/ses_hosted')).text(), /data-host-off data-cost="counts" role="status">[^<]*Its minutes still count until it ends\./);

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
