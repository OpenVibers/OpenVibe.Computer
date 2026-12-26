'use strict';
// What a desktop costs, on its computer page (plan 281): Run keeps the hold and the charge with the session
// (run.session@1 1.1.0 `billing`, OpenVibe.Contracts #591; filled by OpenVibe.Run #516). The page says "Held up to …"
// while it runs and "Charged … for N min" once Billing settles it. A session without billing (from before, or never
// billed) says nothing; anything the page cannot read says the charge is not known, never "Nothing charged".
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
    extractToken: () => 'person-a',
};
const placement = { machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X', trust: 'first-party' };
const desktop = (state, billing, seconds = 1080) => ({ id: 'ses_d', kind: 'desktop', state, placement, usage: { desk_seconds: seconds }, ...(billing === undefined ? {} : { billing }) });
const money = (state, o = {}) => ({ state, hour_nano_usd: '100000000', hold_nano_usd: '100000000', charged_nano_usd: null, shortfall_nano_usd: null, settled_at: null, ...o });

async function serve(sessions, extra = {}) {
    let current = null;
    const run = {
        list: async () => ({ sessions }),
        get: async () => current,
        control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    };
    const { app } = createApp({ config: { ...config, ...(extra.config || {}) }, sso, run, machines: extra.machines || null });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    return {
        base, close: () => new Promise((r) => server.close(r)),
        page: async (session) => { current = session; const r = await fetch(`${base}/computers/ses_d`); assert.equal(r.status, 200); return r.text(); },
    };
}
const lineOf = (page) => { const m = page.match(/<p class="fine-print" data-live-billing( hidden)?>([^<]*)<\/p>/); assert.ok(m, 'the page has its billing line'); return { hidden: !!m[1], text: m[2] }; };

test('a running desktop says what is held; an ended one what was charged, for how many minutes', async (t) => {
    const s = await serve([]); t.after(s.close);
    const held = await s.page(desktop('running', money('held')));
    assert.deepEqual(lineOf(held), { hidden: false, text: 'Held up to 10¢ (10¢ an hour). You pay only for the minutes it runs.' });
    // The live script reads the same words file, loaded first, by its content hash.
    const scripts = [...held.matchAll(/<script src="(\/js\/[a-z-]+\.js\?v=[0-9a-f]{12})" defer><\/script>/g)].map((m) => m[1]);
    assert.deepEqual(scripts.map((u) => u.split('?')[0]), ['/js/billing-words.js', '/js/computer-screen.js']);
    assert.equal((await fetch(`${s.base}${scripts[0]}`)).status, 200);
    assert.deepEqual(lineOf(await s.page(desktop('placing', money('quoted'), 0))), { hidden: false, text: 'Asking OpenVibe.Billing to hold up to 10¢ (10¢ an hour).' });
    assert.equal(lineOf(await s.page(desktop('ended', money('held')))).text, 'Held up to 10¢. The charge for the minutes it ran is being worked out.', 'ended, not settled yet: no charge is claimed');
    const settled = money('settled', { charged_nano_usd: '30000000', shortfall_nano_usd: '0', settled_at: '2026-10-28T10:18:05Z' });
    assert.equal(lineOf(await s.page(desktop('ended', settled))).text, 'Charged 3¢ for 18 min.');
    assert.equal(lineOf(await s.page(desktop('ended', { ...settled, charged_nano_usd: '100000000', shortfall_nano_usd: '25000000' }, 4500))).text, 'Charged 10¢ for 75 min. 2.5¢ more is owed.');
    assert.equal(lineOf(await s.page(desktop('ended', { ...settled, charged_nano_usd: '1666667' }, 60))).text, 'Charged about 0.17¢ for 1 min.', 'an amount with more digits is never shown as exact');
    assert.equal(lineOf(await s.page(desktop('ended', { ...settled, hour_nano_usd: '1200000000', hold_nano_usd: '1200000000', charged_nano_usd: '1200000000' }, 3600))).text, 'Charged $1.20 for 60 min.');
    assert.equal(lineOf(await s.page(desktop('ended', { ...settled, charged_nano_usd: '0' }, 20))).text, 'Nothing charged for 1 min.');
});

test('nothing charged says why; a charge not known is never "nothing"', async (t) => {
    const s = await serve([]); t.after(s.close);
    const final = { charged_nano_usd: '0', settled_at: '2026-10-28T10:18:05Z' };
    assert.equal(lineOf(await s.page(desktop('ended', money('released', final), 0))).text, 'Nothing charged. The hold of 10¢ went back.');
    assert.equal(lineOf(await s.page(desktop('ended', money('refused', final), 0))).text, 'Not started: your balance could not cover up to 10¢. Nothing charged.');
    assert.equal(lineOf(await s.page(desktop('running', money('free', final)))).text, 'Nothing charged: free today.');
    assert.equal(lineOf(await s.page(desktop('ended', money('unresolved', { settled_at: '2026-10-28T10:18:05Z' })))).text, 'The charge is not known yet. OpenVibe is checking it.');
    const unknown = 'The charge for this computer is not known here yet.';
    for (const [why, billing] of [
        ['a settle with no charge', money('settled', { shortfall_nano_usd: '0' })],
        ['money as a number', money('settled', { charged_nano_usd: 30000000, shortfall_nano_usd: '0' })],
        ['a fraction', money('settled', { charged_nano_usd: '3.5', shortfall_nano_usd: '0' })],
        ['a state this page does not know', money('reversed')],
        ['a hold it cannot read', money('held', { hold_nano_usd: '-1' })],
        ['released with a charge', money('released', { charged_nano_usd: '30000000' })],
        ['not an object', 'settled'],
    ]) {
        const page = await s.page(desktop('ended', billing));
        assert.deepEqual(lineOf(page), { hidden: false, text: unknown }, why);
        assert.doesNotMatch(page, /Nothing charged|Charged/, why);
    }
});

test('a session without billing (from before Run kept it, a browser, your own machine) says nothing about money', async (t) => {
    const s = await serve([{ id: 'ses_d', kind: 'desktop', state: 'ended', usage: { desk_seconds: 1080 } }]); t.after(s.close);
    for (const session of [desktop('running', undefined), desktop('ended', null), { id: 'ses_d', kind: 'browser', state: 'running', usage: {} }]) {
        const page = await s.page(session);
        assert.deepEqual(lineOf(page), { hidden: true, text: '' });
        assert.doesNotMatch(page, /Held up to|Charged|Nothing charged|not known/);
    }
    // The computer list counts minutes with the same rule the charge line uses.
    assert.match(await (await fetch(s.base)).text(), /18 min used/);
});

test('the API hands Run\'s billing to the page script unchanged', async (t) => {
    const s = await serve([]); t.after(s.close);
    const billing = money('held');
    await s.page(desktop('running', billing));
    const body = await (await fetch(`${s.base}/api/v1/computers/ses_d`, { headers: { authorization: 'Bearer person-a' } })).json();
    assert.deepEqual(body.billing, billing);
});

// Main's offline note (plan 285, #308) and this charge line sit in the same intro: a held desktop on an OpenVibe machine
// that went offline says both, the hold and that its minutes still count; once it is settled and ended only the charge.
test('a held desktop whose machine is offline shows the hold and the offline note together', async (t) => {
    const nodes = { nodes: [{ id: placement.machine, name: 'ov-node-01', official: true, online: false }] };
    const notYours = () => Object.assign(new Error('no such machine of yours'), { status: 404 });
    const machines = { list: async () => ({ machines: [] }), get: async () => { throw notYours(); }, nodes: async () => nodes };
    const s = await serve([], { machines, config: { charging: true } }); t.after(s.close);
    const page = await s.page(desktop('running', money('held')));
    assert.deepEqual(lineOf(page), { hidden: false, text: 'Held up to 10¢ (10¢ an hour). You pay only for the minutes it runs.' });
    assert.match(page, /data-live-billing>[^<]*<\/p><p class="host-off" data-host-off data-cost="counts" role="status">[^<]*Its minutes still count until it ends\./);
    const ended = await s.page(desktop('ended', money('settled', { charged_nano_usd: '30000000', shortfall_nano_usd: '0', settled_at: '2026-10-28T10:18:05Z' })));
    assert.equal(lineOf(ended).text, 'Charged 3¢ for 18 min.');
    assert.doesNotMatch(ended, /data-host-off/, 'an ended computer has no offline note');
});

// Main's task tries (plan 283, #295) close the same page: a held desktop that an Actor task asked for shows its charge
// line in the intro and every try at the task below, each from its own source.
test('a held desktop of a task shows the hold and the tries at its task together', async (t) => {
    const task = `tsk_01JF${'A'.repeat(22)}`;
    const mine = { ...desktop('running', money('held')), task_id: task, end: null };
    const earlier = { id: 'ses_a', kind: 'desktop', state: 'ended', task_id: task, end: { reason: 'idle', detail: null } };
    const s = await serve([mine, earlier], { config: { actorUrl: 'https://openvibe.actor' } }); t.after(s.close);
    const page = await s.page(mine);
    assert.deepEqual(lineOf(page), { hidden: false, text: 'Held up to 10¢ (10¢ an hour). You pay only for the minutes it runs.' });
    assert.match(page, /data-live-billing>[^<]*<\/p>[\s\S]*<section class="timeline task-tries" data-task="tsk_01JFA{22}"/, 'the tries follow the charge line');
    assert.match(page, /<h2 data-tries-heading>Try 2 of 2<\/h2>/);
    assert.match(page, /<script src="\/js\/billing-words\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(page, /<script src="\/js\/computer-tries\.js\?v=[0-9a-f]{12}" defer><\/script>/);
});
