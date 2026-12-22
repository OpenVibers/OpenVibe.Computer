'use strict';
// Choose a ready machine for each harness (plan 49): under each of your machines, every coding agent is Ready or says
// why not, from the machine's last reading (Bot's `fleet`, `fleet_at`), with the time it was taken. Installed is not
// signed in, a missing reading is not "nothing installed", and a full limit window says when it frees.
//   node --test test/harness-ready.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { harnessesOf } = require('../server/harness-ready');

const NOW = Date.parse('2026-12-22T09:00:00Z');
const worker = (extra) => ({ id: 'dev_1', name: 'Studio PC', online: true, roles: ['codes.worker'], fleet_at: '2026-12-22T08:10:30Z', ...extra });

test('each agent is Ready only when nothing in the reading stands in the way, else the first thing to fix', () => {
    const h = harnessesOf(worker({ fleet: [
        { agent: 'claude-code', installed: true, signed_in: true, windows: [{ name: '5h', used: 40, limit: 100 }] },
        { agent: 'codex', installed: true, signed_in: false },
        { agent: 'opencode', installed: false, signed_in: false },
        { agent: 'command-code', installed: true, signed_in: true, windows: [{ name: 'Week', used: 97, limit: 100, resets_at: '2026-12-24T00:00:00Z' }] },
        { agent: 'minimax-code', installed: true, signed_in: true, windows: [{ name: '5h', used: 100, limit: 100, resets_at: '2026-12-22T08:30:00Z' }] },
        { agent: 'Bad Id<b>', installed: true, signed_in: true },
    ] }), NOW);
    assert.equal(h.at, '2026-12-22 08:10 UTC', 'when the reading was taken');
    assert.deepEqual(h.agents.map((a) => [a.name, a.ready, a.reason, a.fix]), [
        ['Claude Code', true, 'Signed in, room left', null],
        ['Codex', false, 'Installed, not signed in', 'agent'],
        ['OpenCode', false, 'Not installed', 'agent'],
        ['Command Code', false, 'Week limit reached, frees 2026-12-24 00:00 UTC', null],
        ['MiniMax Code', true, 'Signed in, room left', null],
    ], 'installed is not signed in; a window that has freed since the reading is not full; a bad id is dropped');
});

test('the machine itself: no Codes worker role, offline, no reading yet, not a Codes machine', () => {
    const signedIn = [{ agent: 'codex', installed: true, signed_in: true }];
    assert.equal(harnessesOf(worker({ roles: ['desks.host'], fleet: signedIn }), NOW).agents[0].reason, 'This machine does not run Codes jobs');
    assert.equal(harnessesOf(worker({ online: false, fleet: signedIn }), NOW).agents[0].reason, 'Machine offline');
    assert.deepEqual(harnessesOf(worker({ fleet: null, fleet_at: null }), NOW), { at: '', agents: [] }, 'a worker with no reading yet');
    assert.equal(harnessesOf({ id: 'dev_2', online: true, roles: ['desks.host'], fleet: null }, NOW), null, 'nothing to say about a machine with no Codes runner');
});

function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
        extractToken: (req) => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return m ? m[1] : null; },
    };
}
const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', machinesUrl: 'https://openvibe.bot', browserFreeMinutes: null, desktopFreeMinutes: null };
async function home(list) {
    const { app } = createApp({ config, sso: fakeSso(), run: { list: async () => ({ sessions: [] }) }, machines: { list: async () => ({ machines: list }) } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try { return await (await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { cookie: 'ov_token=person-a' } })).text(); } finally { await new Promise((r) => server.close(r)); }
}

test('Your machines: each agent with its badge and reason, when it was checked, and where to fix a sign-in', async () => {
    const html = await home([
        worker({ fleet: [{ agent: 'claude-code', installed: true, signed_in: true }, { agent: 'codex', installed: true, signed_in: false }] }),
        worker({ id: 'dev_3', name: 'Laptop', fleet: null, fleet_at: null }),
        { id: 'dev_4', name: 'Desk box', online: true, roles: ['desks.host'], fleet: null },
    ]);
    assert.match(html, /<li class="harness is-ready"><b>Claude Code<\/b><span class="harness-badge">Ready<\/span><small>Signed in, room left<\/small><\/li>/);
    assert.match(html, /<li class="harness"><b>Codex<\/b><span class="harness-badge">Not ready<\/span><small>Installed, not signed in<\/small><\/li>/);
    assert.match(html, /<small class="harness-at">Checked 2026-12-22 08:10 UTC<\/small><a class="harness-fix" href="https:\/\/openvibe\.codes\/agents">Fix it on OpenVibe\.Codes<\/a>/);
    assert.match(html, /<strong>Laptop<\/strong>.*No reading yet\. Its OpenVibe\.Codes runner reports its agents when it checks in\./s);
    assert.equal((html.match(/class="harnesses"/g) || []).length, 2, 'a machine with no Codes runner and no reading says nothing about agents');
});
