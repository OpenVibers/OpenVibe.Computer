'use strict';
// Choose a ready machine (plan 49): the start form's "Where it runs" shows OpenVibe's own machines beside yours, with
// the price and how many are online now (Bot's public /nodes), and machines other people share with why they are not
// offered. When no OpenVibe machine that lends browser desks is online, that choice cannot be picked and Start refuses
// it, so nothing waits on a machine that is not there. No reading claims nothing: the form is as before and Run decides.
//   node --test test/hosted-ready.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { createMachinesClient } = require('../server/machines-client');
const { hostedOf, hostedOpen } = require('../server/hosted-ready');

const official = (online, lends = ['browser desks']) => ({ id: 'dev_O', name: 'ov-node-01', official: true, online, lends });
const community = (online) => ({ id: 'community-1', name: 'Community machine', official: false, online, lends: ['browser desks', 'jobs'] });

test('hostedOf counts only machines that lend browser desks, OpenVibe\'s apart from community ones', () => {
    assert.equal(hostedOf(null), null, 'no reading');
    assert.equal(hostedOf({ error: 'down' }), null, 'not a node list');
    const h = hostedOf({ nodes: [official(true), official(false), official(true, ['jobs']), community(true), community(false), null, { official: true, online: true }] });
    assert.deepEqual(h, { official: { total: 2, online: 1 }, community: { total: 2, online: 1 } });
    assert.equal(hostedOpen(h), true);
    assert.equal(hostedOpen(hostedOf({ nodes: [official(false), community(true)] })), false, 'a community machine online does not open the hosted choice');
    assert.equal(hostedOpen(hostedOf({ nodes: [] })), false, 'no OpenVibe machine at all');
    assert.equal(hostedOpen(null), true, 'no reading: Run decides');
});

test('the client reads the public node list with no token, at most every 30 s, and a failure is no reading', async () => {
    let clock = 0; const seen = []; let fail = false;
    const fetchImpl = async (url, o = {}) => {
        seen.push([String(url), (o.headers || {}).authorization]);
        if (fail) throw new Error('down');
        return { ok: true, status: 200, json: async () => ({ nodes: [official(true)] }) };
    };
    const c = createMachinesClient({ baseUrl: 'https://openvibe.bot/', fetchImpl, now: () => clock });
    assert.deepEqual((await c.nodes()).nodes, [official(true)]);
    clock = 29_000; await c.nodes();
    assert.deepEqual(seen, [['https://openvibe.bot/api/v1/nodes', undefined]], 'once in 30 s, no person token on a public read');
    clock = 31_000; fail = true;
    assert.equal(await c.nodes(), null, 'a failed read is not an old answer');
    assert.equal(seen.length, 2);
});

test('a clock set back does not keep an old node reading past its 30 s', async () => {
    let clock = 10_000_000; let answer = { nodes: [official(false)] }; let reads = 0;
    const fetchImpl = async () => { reads++; return { ok: true, status: 200, json: async () => answer }; };
    const c = createMachinesClient({ baseUrl: 'https://openvibe.bot', fetchImpl, now: () => clock });
    assert.equal(hostedOpen(hostedOf(await c.nodes())), false, 'none online when first read');
    answer = { nodes: [official(true)] };
    clock -= 3_600_000;   // the wall clock steps back an hour
    assert.equal(hostedOpen(hostedOf(await c.nodes())), true, 'read again, not "none online" for the next hour');
    assert.equal(reads, 2);
    await c.nodes();
    assert.equal(reads, 2, 'the new reading is kept for its 30 s');
});

function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
        extractToken: (req) => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return m ? m[1] : null; },
    };
}
const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', machinesUrl: 'https://openvibe.bot', browserFreeMinutes: null, desktopFreeMinutes: null };
async function serve(nodes, t) {
    const started = []; let asked = 0;
    const run = { list: async () => ({ sessions: [] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
    const machines = {
        list: async () => ({ machines: [{ id: 'dev_1', name: 'Studio PC', online: true, roles: ['desks.host'] }] }),
        nodes: async () => { asked++; if (nodes instanceof Error) throw nodes; return nodes; },
    };
    const { app } = createApp({ config, sso: fakeSso(), run, machines, prices: { hourNano: async () => 100000000 } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const cookie = 'ov_token=person-a';
    return {
        started, asked: () => asked,
        home: async (h = { cookie }) => (await fetch(base, { headers: h })).text(),
        start: (where) => fetch(`${base}/start`, { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ kind: 'browser', template: 'browser', where }) }),
    };
}
const ROW = (value) => new RegExp(`<label class="pick-row[^"]*"><input class="pick-in" type="radio" name="where" value="${value}"[^>]*>.*?</label>`);

test('OpenVibe\'s machines online: the choice says how many, with its price, and community machines say why not', async (t) => {
    const s = await serve({ nodes: [official(true), official(true), official(false), community(true), community(false)] }, t);
    const html = await s.home();
    assert.match(html.match(ROW('openvibe'))[0], /<input class="pick-in" type="radio" name="where" value="openvibe" required><span class="pick-body"><b>OpenVibe(&#39;|')s machines<\/b><small>free today, 10¢ an hour later · 2 online now<\/small>/);
    assert.match(html.match(ROW('community'))[0], /class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="community" disabled><span class="pick-body"><b>Community machines<\/b><small>shared by people · 1 online · not offered here<\/small>/);
    assert.match(html.match(ROW('dev_1'))[0], /<small>free<\/small>/, 'your own machine beside them, free');
    assert.equal((await s.start('openvibe')).status, 303);
    assert.deepEqual(s.started[0].requirements.trust, ['first-party'], 'still first-party only');
    assert.equal((await s.start('community')).status, 409, 'a community machine is not offered here');
    assert.equal(s.started.length, 1);
});

test('no OpenVibe machine online: the choice is shown, cannot be picked, and Start refuses it; your machine still starts', async (t) => {
    const s = await serve({ nodes: [official(false), community(true)] }, t);
    const html = await s.home();
    assert.match(html.match(ROW('openvibe'))[0], /class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="openvibe" disabled required><span class="pick-body"><b>OpenVibe(&#39;|')s machines<\/b><small>free today, 10¢ an hour later · none online now<\/small>/);
    const refused = await s.start('openvibe');
    assert.equal(refused.status, 409);
    assert.match(await refused.text(), /No OpenVibe machine is online now<\/h1><p>Nothing was started\./);
    assert.equal(s.started.length, 0, 'nothing sent to Run');
    assert.equal((await s.start('dev_1')).status, 303);
    assert.equal(s.started[0].machine, 'dev_1');
});

test('no reading of the node list: the form claims nothing either way and Run decides, as before', async (t) => {
    const s = await serve(new Error('down'), t);
    const html = await s.home();
    assert.match(html.match(ROW('openvibe'))[0], /value="openvibe" required><span class="pick-body"><b>OpenVibe(&#39;|')s machines<\/b><small>free today, 10¢ an hour later<\/small>/);
    assert.doesNotMatch(html, /value="community"|online now/);
    assert.equal((await s.start('openvibe')).status, 303);
    assert.equal(s.started.length, 1);
    const before = s.asked();
    await s.home({});
    assert.equal(s.asked(), before, 'a guest page does not read the node list');
});
