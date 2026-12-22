'use strict';
// Choose a ready machine for each harness (plan 49): under each of your machines, every coding agent is Ready or says
// why not, from the machine's last reading (Bot's `fleet`). Ready only on a fresh check by the machine itself
// (`fleet_checked_at`), never on Bot's receipt time (`fleet_at`); and only where the machine's Link reports a worker
// that runs Codes jobs (`worker.classes` has `code`), never on the saved role alone. Installed is not signed in, a
// missing reading is not "nothing installed", and a full limit window says when it frees.
//   node --test test/harness-ready.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { harnessesOf } = require('../server/harness-ready');

const NOW = Date.parse('2026-12-22T09:00:00Z');
// A current Codes worker: the role saved, its Link reporting a `code` worker, its agents checked two minutes ago.
const worker = (extra) => ({
    id: 'dev_1', name: 'Studio PC', online: true, roles: ['codes.worker'], worker: { classes: ['code'], serve_others: false, egress: null },
    fleet_at: '2026-12-22T08:59:30Z', fleet_checked_at: '2026-12-22T08:58:10Z', ...extra,
});
const signedIn = [{ agent: 'codex', installed: true, signed_in: true }];

test('each agent is Ready only when nothing in a fresh check stands in the way, else the first thing to fix', () => {
    const h = harnessesOf(worker({ fleet: [
        { agent: 'claude-code', installed: true, signed_in: true, windows: [{ name: '5h', used: 40, limit: 100 }] },
        { agent: 'codex', installed: true, signed_in: false },
        { agent: 'opencode', installed: false, signed_in: false },
        { agent: 'command-code', installed: true, signed_in: true, windows: [{ name: 'Week', used: 97, limit: 100, resets_at: '2026-12-24T00:00:00Z' }] },
        { agent: 'minimax-code', installed: true, signed_in: true, windows: [{ name: '5h', used: 100, limit: 100, resets_at: '2026-12-22T08:30:00Z' }] },
        { agent: 'Bad Id<b>', installed: true, signed_in: true },
    ] }), NOW);
    assert.deepEqual(h.check, { state: 'fresh', at: '2026-12-22 08:58 UTC', received: '2026-12-22 08:59 UTC' }, 'when the agents were checked, apart from when Bot received it');
    assert.equal(h.worker, 'current');
    assert.deepEqual(h.agents.map((a) => [a.name, a.state, a.ready, a.reason, a.fix]), [
        ['Claude Code', 'ready', true, 'Signed in, room left', null],
        ['Codex', 'blocked', false, 'Installed, not signed in', 'agent'],
        ['OpenCode', 'blocked', false, 'Not installed', 'agent'],
        ['Command Code', 'blocked', false, 'Week limit reached, frees 2026-12-24 00:00 UTC', null],
        ['MiniMax Code', 'ready', true, 'Signed in, room left', null],
    ], 'installed is not signed in; a window that has freed since the reading is not full; a bad id is dropped');
});

test('a receipt time is not a check time: an undated or stale reading is never Ready', () => {
    // Bot stamps fleet_at when it stores a heartbeat, and the Link resends its cached reading when a probe fails: a
    // just-received report with no check time of its own says nothing about how old its agents' state is.
    const undated = harnessesOf(worker({ fleet_checked_at: undefined, fleet: signedIn }), NOW);
    assert.deepEqual(undated.check, { state: 'unknown', at: '', received: '2026-12-22 08:59 UTC' });
    assert.deepEqual([undated.agents[0].state, undated.agents[0].ready], ['unconfirmed', false], 'a cached, undated sample is not Ready');
    assert.match(undated.agents[0].reason, /when that was checked is not known/);

    const stale = harnessesOf(worker({ fleet_checked_at: '2026-12-22T08:40:00Z', fleet: signedIn }), NOW);
    assert.equal(stale.check.state, 'stale');
    assert.deepEqual([stale.agents[0].state, stale.agents[0].ready], ['unconfirmed', false], 'a check twenty minutes old is not Ready');
    assert.match(stale.agents[0].reason, /that check is stale/);

    const future = harnessesOf(worker({ fleet_checked_at: '2026-12-22T10:00:00Z', fleet: signedIn }), NOW);
    assert.equal(future.check.state, 'unknown', 'a check time an hour ahead of our clock is not trusted');
    assert.equal(future.agents[0].ready, false);

    const blockedAnyway = harnessesOf(worker({ fleet_checked_at: null, fleet: [{ agent: 'codex', installed: true, signed_in: false }] }), NOW);
    assert.equal(blockedAnyway.agents[0].reason, 'Installed, not signed in', 'what the last report says stands in the way still shows');
});

test('a saved role is not a worker: current and legacy Codes workers are eligible, a missing one is not', () => {
    const legacy = harnessesOf(worker({ roles: [], fleet: signedIn }), NOW);
    assert.equal(legacy.worker, 'legacy', 'a code worker set up on the machine without the role');
    assert.equal(legacy.agents[0].ready, true, 'Bot sends Codes jobs by the reported class, so a legacy worker can take one');

    const roleOnly = harnessesOf(worker({ worker: null, fleet: signedIn }), NOW);
    assert.equal(roleOnly.worker, 'missing');
    assert.deepEqual([roleOnly.agents[0].ready, roleOnly.agents[0].reason, roleOnly.agents[0].fix],
        [false, 'Codes worker role is on, but the machine reports no Codes job runner', 'worker'], 'the role was saved, the Link runs no Codes worker');
    assert.equal(harnessesOf(worker({ worker: { classes: ['browser'] }, fleet: signedIn }), NOW).agents[0].ready, false, 'a worker without the code class does not run Codes jobs');
    assert.equal(harnessesOf(worker({ worker: undefined, fleet: signedIn }), NOW).agents[0].ready, false, 'an answer that says nothing about a worker is not one');

    assert.equal(harnessesOf(worker({ roles: ['desks.host'], worker: null, fleet: signedIn }), NOW).agents[0].reason, 'This machine does not run Codes jobs');
    assert.equal(harnessesOf(worker({ online: false, fleet: signedIn }), NOW).agents[0].reason, 'Machine offline');
    assert.deepEqual(harnessesOf(worker({ roles: [], fleet: null, fleet_at: null, fleet_checked_at: null }), NOW),
        { check: { state: 'unknown', at: '', received: '' }, worker: 'legacy', agents: [] }, 'a legacy worker with no reading yet still shows');
    assert.equal(harnessesOf({ id: 'dev_2', online: true, roles: ['desks.host'], worker: null, fleet: null }, NOW), null, 'nothing to say about a machine with no Codes runner');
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
const block = (html, name) => { const at = html.indexOf(`<strong>${name}</strong>`); assert.ok(at >= 0, name); return html.slice(at, html.indexOf('</div>', at)); };

test('Your machines: each agent with its badge and reason, when it was checked, and where to fix a sign-in', async () => {
    const fresh = new Date(Date.now() - 60_000).toISOString();
    const html = await home([
        worker({ fleet_checked_at: fresh, fleet_at: fresh, fleet: [{ agent: 'claude-code', installed: true, signed_in: true }, { agent: 'codex', installed: true, signed_in: false }] }),
        worker({ id: 'dev_3', name: 'Laptop', fleet: null, fleet_at: null, fleet_checked_at: null }),
        { id: 'dev_4', name: 'Desk box', online: true, roles: ['desks.host'], worker: null, fleet: null },
    ]);
    const studio = block(html, 'Studio PC');
    assert.match(studio, /<small class="harness-worker" data-worker="current">Codes job runner reported by its Link\.<\/small>/);
    assert.match(studio, /<li class="harness is-ready"><b>Claude Code<\/b><span class="harness-badge">Ready<\/span><small>Signed in, room left<\/small><\/li>/);
    assert.match(studio, /<li class="harness is-blocked"><b>Codex<\/b><span class="harness-badge">Not ready<\/span><small>Installed, not signed in<\/small><\/li>/);
    assert.match(studio, /<small class="harness-at" data-check="fresh">Checked \d{4}-\d\d-\d\d \d\d:\d\d UTC<\/small><a class="harness-fix" href="https:\/\/openvibe\.codes\/agents">Fix it on OpenVibe\.Codes<\/a>/);
    assert.match(block(html, 'Laptop'), /No reading yet\. Its OpenVibe\.Codes runner reports its agents when it checks in\./);
    assert.equal((html.match(/class="harnesses"/g) || []).length, 2, 'a machine with no Codes runner and no reading says nothing about agents');
});

test('Your machines: a report with no check time, and a role with no worker, never show Ready', async () => {
    const html = await home([
        worker({ name: 'Undated', fleet_at: new Date().toISOString(), fleet_checked_at: undefined, fleet: signedIn }),
        worker({ id: 'dev_5', name: 'Role only', worker: null, fleet_checked_at: new Date().toISOString(), fleet: signedIn }),
        worker({ id: 'dev_6', name: 'Legacy', roles: [], fleet_checked_at: new Date().toISOString(), fleet: signedIn }),
    ]);
    const undated = block(html, 'Undated');
    assert.match(undated, /<li class="harness is-unconfirmed"><b>Codex<\/b><span class="harness-badge">Not confirmed<\/span>/);
    assert.match(undated, /<small class="harness-at" data-check="unknown">Last report received [^<]+ UTC; when its agents were checked is not known, so no agent shows Ready<\/small>/);
    assert.doesNotMatch(undated, />Ready</);
    const roleOnly = block(html, 'Role only');
    assert.match(roleOnly, /data-worker="missing">Codes worker role is on, but its Link reports no Codes job runner\./);
    assert.doesNotMatch(roleOnly, />Ready</);
    const legacy = block(html, 'Legacy');
    assert.match(legacy, /data-worker="legacy">Codes job runner reported by its Link, set up on the machine without the Codes worker role\./);
    assert.match(legacy, /<span class="harness-badge">Ready<\/span>/);
});
