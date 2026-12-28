'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { NAV } = require('../server/layout');
const { createRunClient } = require('../server/run-client');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
        extractToken: (req) => { const auth = req.headers.authorization || ''; if (auth.startsWith('Bearer ')) return auth.slice(7); const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return m && m[1] || null; },
    };
}
async function serve(opts) {
    const { app } = createApp({ config, sso: fakeSso(), ...opts });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('home renders signed out and signed in; sign-in and computer controls are visible', async (t) => {
    const calls = [];
    const run = { list: async (token) => { calls.push(['list', token]); return { sessions: [{ id: 'ses_a', kind: 'browser', state: 'running', created_at: '2026-12-17T09:05:00.000Z', usage: { desk_seconds: 12 } }, { id: 'ses_b', kind: 'browser', state: 'ended', created_at: '2026-12-17T09:06:00.000Z', ended_at: '2026-12-17T09:07:00.000Z', usage: { desk_seconds: 60 } }] }; }, get: async (token, id) => { calls.push(['get', token, id]); return { id, kind: 'browser', state: 'running', usage: { desk_seconds: 12 } }; }, control: async () => ({ lease: { holder: { kind: 'person', subject: 'usr_a' }, seq: 1 } }), timeline: async () => ({ actions: [] }), snapshot: async () => ({ available: false, message: 'Snapshots are not available on this machine.' }), stop: async () => ({}), take: async () => ({}) };
    // A registry stand-in, not the real one: the start form reads the public node list from it (plan 49).
    const s = await serve({ run, machines: { list: async () => { throw new Error('away'); } } }); t.after(s.close);
    const guest = await fetch(s.base); assert.equal(guest.status, 200); assert.match(await guest.text(), /Sign in with OpenVibe/);
    const home = await fetch(s.base, { headers: { cookie: 'ov_token=person-a' } }); const html = await home.text();
    assert.match(html, /<script type="application\/ld\+json">[^<]*"@type":"WebSite"/, 'the home carries the site entity for search engines');
    assert.match(html, /"name":"OpenVibe\.Computer"/);
    assert.match(html, /Your computers/); assert.match(html, /Browser/); assert.match(html, /Free on your own Link machines, with no time limit\. On OpenVibe(&#39;|')s machines: free today; priced by the hour once paying opens with OpenVibe credits\./, 'no price known yet, charging off: free today, no number made up'); assert.match(html, /<b>OpenVibe(&#39;|')s machines<\/b><small>free today<\/small>/, 'the start form says free today with no rate known'); assert.doesNotMatch(html, /machines: priced by the hour|<small>priced by the hour<\/small>/); assert.match(html, /Coming as Run adds them/); assert.doesNotMatch(html, /hero-art|account-line/);
    // UI note #2501: identical ended sessions need their start/end time, and the raw ses_ id stays off the list.
    assert.match(html, /started 2026-12-17 09:06 UTC/);
    assert.match(html, /ended 2026-12-17 09:07 UTC/);
    assert.match(html, /…ES_B/);
    assert.doesNotMatch(html, />ses_b</);
    const detail = await fetch(`${s.base}/computers/ses_a`, { headers: { cookie: 'ov_token=person-a' } }); const page = await detail.text();
    assert.match(page, /person · usr_a/); assert.match(page, /Snapshots are not available on this machine/);
    assert.match(page, /Take over/); assert.equal(calls[0][1], 'person-a'); assert.deepEqual(calls[1], ['get', 'person-a', 'ses_a']);
    // UI note #653 (12-13): the live screen and its controls, never "Live streaming is not available yet".
    assert.doesNotMatch(page, /Live streaming is not available yet/);
    assert.match(page, /<div class="live" data-live data-id="ses_a" data-state="running">/);
    assert.match(page, /data-live-open>.*placeholder="Go to an address"/);
    assert.match(page, /data-live-type>.*placeholder="Type into the page"/);
    assert.match(page, /data-key="Return">Enter</);
    assert.match(page, /<script src="\/js\/computer-screen\.js\?v=[0-9a-f]{12}" defer><\/script>/, 'the screen script by its content hash');
    assert.equal((await fetch(`${s.base}${page.match(/\/js\/computer-screen\.js\?v=[0-9a-f]{12}/)[0]}`)).status, 200);
    for (const path of ['/templates', '/pricing', '/docs', '/updates']) { const r = await fetch(`${s.base}${path}`); assert.equal(r.status, 200, `${path} renders signed out`); }
    for (const path of ['/templates', '/pricing', '/docs', '/updates']) { const r = await fetch(`${s.base}${path}`, { headers: { cookie: 'ov_token=person-a' } }); assert.equal(r.status, 200, `${path} renders signed in`); }
    assert.equal((await fetch(`${s.base}/openapi.json`)).status, 200); assert.equal((await fetch(`${s.base}/.well-known/agent.json`)).status, 200);
    const llms = await fetch(`${s.base}/llms.txt`); assert.equal(llms.status, 200);
    assert.match(await llms.text(), /\(\/llms-full\.txt\)/, 'llms.txt names the full text');
    const full = await fetch(`${s.base}/llms-full.txt`); assert.equal(full.status, 200);
    assert.match(full.headers.get('content-type'), /^text\/plain/);
    const fullText = await full.text();
    assert.ok(fullText.startsWith('# OpenVibe.Computer\n'), 'llms-full.txt opens with the site heading');
    assert.ok(fullText.length > 500, `llms-full.txt carries the pages (${fullText.length} characters)`);
    for (const path of ['/templates', '/pricing', '/docs', '/updates']) assert.ok(fullText.includes(`URL: https://openvibe.computer${path}`), `llms-full.txt lists ${path}`);
    { const r = await fetch(`${s.base}/release.json`); assert.equal(r.status, 200, 'the navbar release watch polls /release.json'); assert.equal((await r.json()).service, 'computer'); }
});

test('the security policy lets an avatar from openvibe.media show in img-src', async (t) => {
    const s = await serve({ run: {} }); t.after(s.close);
    const csp = (await fetch(s.base)).headers.get('content-security-policy') || '';
    assert.match(csp, /img-src[^;]*https:\/\/openvibe\.media(?:[ ;]|$)/, csp);
});

test('facade forwards only the presented person token to Run', async (t) => {
    const received = [];
    const run = { list: async (token) => { received.push(token); return { sessions: [] }; }, create: async (token, body) => { received.push(token); return { id: 'ses_new', ...body }; } };
    const s = await serve({ run }); t.after(s.close);
    assert.equal((await fetch(`${s.base}/api/v1/computers`)).status, 401);
    const list = await fetch(`${s.base}/api/v1/computers`, { headers: { authorization: 'Bearer user-token-A' } }); assert.equal(list.status, 200);
    const create = await fetch(`${s.base}/api/v1/computers`, { method: 'POST', headers: { authorization: 'Bearer user-token-B', 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'browser' }) }); assert.equal(create.status, 201);
    assert.deepEqual(received, ['user-token-A', 'user-token-B']);
});

test('Templates keeps the choice through sign-in and requires placement before Run starts', async (t) => {
    const calls = [];
    const run = { list: async () => ({ sessions: [] }), create: async (token, body) => { calls.push([token, body]); return { id: 'ses_started' }; } };
    const machines = { list: async () => ({ machines: [{ id: 'dev_1', name: 'Dell', roles: ['desks.host'], online: true }] }) };
    const s = await serve({ run, machines, prices: { hourNano: async () => 100000000 } }); t.after(s.close);
    const headers = { cookie: 'ov_token=person-a' };
    const get = async (path, h) => (await fetch(s.base + path, { headers: h })).text();
    const start = (body, h = headers) => fetch(s.base + '/start', { method: 'POST', redirect: 'manual', headers: h, body: new URLSearchParams(body) });

    const guest = await get('/templates');
    assert.doesNotMatch(guest, /action="\/start"/);
    const login = guest.match(/href="([^"]+)">Choose Throwaway/)[1];
    const url = new URL(login, s.base);
    assert.equal(url.pathname, '/auth/login');
    const review = url.searchParams.get('next');
    assert.equal(review, '/?template=throwaway#start');
    assert.equal((await start({ template: 'throwaway' }, {})).headers.get('location'), login);
    const signed = await get('/templates', headers);
    assert.ok(signed.includes('href="' + review + '"'));
    assert.doesNotMatch(signed, /action="\/start"|template=kept-browser/);
    assert.match(signed, /Hosted rate on OpenVibe(?:&#39;|')s machines: free today; 10¢ an hour, charged by the minute once paying opens/);
    assert.match(signed, /Runs on OpenVibe workers or your Link machines/);
    assert.match(signed, /Profile: not kept/);
    assert.match(signed, /Profile: discarded/);
    assert.match(signed, /Not available yet\..*href="\/pricing">Eligibility and Pricing/);
    assert.doesNotMatch(signed, /Not available for this account on this machine/);

    const picker = await get(review, headers);
    assert.match(picker, /name="template" value="throwaway" checked/);
    assert.match(picker, /name="where" value="dev_1"/);
    assert.match(picker, /name="where" value="openvibe" required/);
    assert.doesNotMatch(picker, /name="where" [^>]*checked/);
    const missing = await start({ template: 'throwaway' });
    assert.equal(missing.status, 303);
    assert.equal(missing.headers.get('location'), review);
    assert.equal((await start({ template: 'kept-browser', where: 'openvibe' })).status, 303);
    assert.equal(calls.length, 0);

    const started = await start({ template: 'throwaway', where: 'dev_1' });
    assert.equal(started.headers.get('location'), '/computers/ses_started');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'person-a');
    assert.equal(calls[0][1].template, 'throwaway');
    assert.equal(calls[0][1].machine, 'dev_1');
});

test('starting from the home page is a signed-in POST to Run', async (t) => {
    const calls = []; const run = { create: async (token, body) => { calls.push([token, body]); return { id: 'ses_started' }; } };
    const s = await serve({ run, machines: { list: async () => ({ machines: [] }) } }); t.after(s.close);
    const guest = await fetch(`${s.base}/start`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'kind=browser', redirect: 'manual' });
    assert.equal(guest.status, 303); assert.match(guest.headers.get('location'), /auth\/login/); assert.equal(calls.length, 0);
    const signed = await fetch(`${s.base}/start`, { method: 'POST', headers: { cookie: 'ov_token=person-a', 'content-type': 'application/x-www-form-urlencoded' }, body: 'kind=browser&where=openvibe', redirect: 'manual' });
    assert.equal(signed.status, 303); assert.equal(signed.headers.get('location'), '/computers/ses_started');
    assert.equal(calls[0][0], 'person-a'); assert.equal(calls[0][1].kind, 'browser'); assert.equal(calls[0][1].template, 'browser'); assert.match(calls[0][1].idempotency_key, /^computer:/);
    await fetch(`${s.base}/start`, { method: 'POST', headers: { cookie: 'ov_token=person-a', 'content-type': 'application/x-www-form-urlencoded' }, body: 'kind=browser&template=throwaway&where=openvibe', redirect: 'manual' });
    assert.equal(calls[1][1].template, 'throwaway');
});

test('screen, act, stop and take-back map to Run', async (t) => {
    const calls = []; const run = { command: async (token, id, body) => { calls.push([token, id, body]); return { result: { outcome: 'ack' } }; }, stop: async (token, id) => { calls.push([token, id, 'stop']); return { state: 'ended' }; }, take: async (token, id) => { calls.push([token, id, 'take']); return { lease: { seq: 2 } }; } };
    const s = await serve({ run }); t.after(s.close); const headers = { authorization: 'Bearer user-token-A', 'content-type': 'application/json' };
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_a/screenshot`, { method: 'POST', headers, body: '{}' })).status, 200);
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_a/act`, { method: 'POST', headers, body: JSON.stringify({ kind: 'browser', value: { action: 'read' } }) })).status, 200);
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_a/stop`, { method: 'POST', headers, body: '{}' })).status, 200);
    const handoff = await fetch(`${s.base}/api/v1/computers/ses_a/handoff`, { method: 'POST', headers, body: '{}' }); assert.equal(handoff.status, 200);
    assert.equal(calls[0][2].kind, 'screen'); assert.equal(calls[1][2].kind, 'browser'); assert.deepEqual(calls[2], ['user-token-A', 'ses_a', 'stop']); assert.deepEqual(calls[3], ['user-token-A', 'ses_a', 'take']);
});

test('the live still passes a picture through the person\'s token, never kept; anything else is refused', async (t) => {
    const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const asked = []; let answer = { type: 'image/png', bytes: PNG };
    const run = { still: async (token, id) => { asked.push([token, id]); if (answer instanceof Error) throw answer; return answer; } };
    const s = await serve({ run }); t.after(s.close);
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_a/still`)).status, 401, 'signed out: no picture');
    const r = await fetch(`${s.base}/api/v1/computers/ses_a/still`, { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(r.headers.get('cache-control'), 'private, no-store'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG); assert.deepEqual(asked[0], ['person-a', 'ses_a']);
    answer = { type: 'text/html', bytes: Buffer.from('<script>') };
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_a/still`, { headers: { cookie: 'ov_token=person-a' } })).status, 502, 'not a picture: refused');
    answer = Object.assign(new Error('no such session'), { status: 404, code: 'run.session.not_found' });
    assert.equal((await fetch(`${s.base}/api/v1/computers/ses_b/still`, { headers: { cookie: 'ov_token=person-a' } })).status, 404, 'Run\'s answer passes on');
    const seen = []; const client = createRunClient({ baseUrl: 'https://run.example', fetchImpl: async (url, o) => { seen.push([url, o.headers.authorization]); return { ok: true, headers: new Map([['content-type', 'image/jpeg; q=1']]), arrayBuffer: async () => new Uint8Array([1, 2]).buffer }; } });
    const shot = await client.still('tok', 'ses_c');
    assert.deepEqual(seen, [['https://run.example/api/v1/sessions/ses_c/still', 'Bearer tok']]); assert.equal(shot.type, 'image/jpeg'); assert.equal(shot.bytes.length, 2);
});

test('the still says which picture it is and whether it is blank (plan item 170), only as Run said it', async (t) => {
    let headers = {};
    const client = createRunClient({ baseUrl: 'https://run.example', fetchImpl: async () => new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png', ...headers } }) });
    const frame = async (h) => { headers = h; return (await client.still('tok', 'ses_f')).frame; };
    assert.deepEqual(await frame({ 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'true' }), { seq: 1, blank: true }, 'a white first picture');
    assert.deepEqual(await frame({ 'x-ov-frame-seq': '2', 'x-ov-frame-blank': 'false' }), { seq: 2, blank: false }, 'real content');
    assert.deepEqual(await frame({ 'x-ov-frame-seq': '3' }), { seq: 3 }, 'a desk that cannot tell blank');
    assert.deepEqual(await frame({ 'x-ov-frame-seq': '4', 'x-ov-frame-blank': 'yes' }), { seq: 4 }, 'a malformed blank is dropped');
    for (const bad of ['', '-1', '1.5', 'x', '1e3', '99999999999999999']) assert.equal(await frame({ 'x-ov-frame-seq': bad, 'x-ov-frame-blank': 'true' }), null, `seq ${JSON.stringify(bad)}: no frame`);
    assert.equal(await frame({}), null, 'Run before item 170, or the curtain: no frame');
    let shot = { type: 'image/png', bytes: Buffer.from([1]), frame: { seq: 7, blank: true } };
    const s = await serve({ run: { still: async () => shot } }); t.after(s.close);
    const read = async () => { const r = await fetch(`${s.base}/api/v1/computers/ses_f/still`, { headers: { cookie: 'ov_token=person-a' } }); assert.equal(r.status, 200); return [r.headers.get('x-ov-frame-seq'), r.headers.get('x-ov-frame-blank')]; };
    assert.deepEqual(await read(), ['7', 'true'], 'the route passes both on');
    shot = { ...shot, frame: { seq: 0, blank: false } }; assert.deepEqual(await read(), ['0', 'false']);
    shot = { ...shot, frame: { seq: 8 } }; assert.deepEqual(await read(), ['8', null], 'no blank: none passed');
    shot = { ...shot, frame: null }; assert.deepEqual(await read(), [null, null], 'no frame: no headers');
    const csp = (await fetch(s.base)).headers.get('content-security-policy') || '';
    assert.match(csp, /img-src[^;]* blob:(?:[ ;]|$)/, 'the screen draws the fetched picture from a blob: address');
});

test('an ended computer says so, with no controls', async (t) => {
    const run = { get: async (_t, id) => ({ id, kind: 'browser', state: 'ended', usage: {} }), control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}) };
    const s = await serve({ run }); t.after(s.close);
    const page = await (await fetch(`${s.base}/computers/ses_e`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(page, /This computer has stopped/); assert.doesNotMatch(page, /data-live-open|computer-screen\.js/);
    // UI note #675 (12-13): a computer Run is still placing says so, not "Starting the desk".
    run.get = async (_t, id) => ({ id, kind: 'browser', state: 'placing', usage: {} });
    const placing = await (await fetch(`${s.base}/computers/ses_p`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(placing, /data-state="placing"/); assert.match(placing, /Finding a machine with room…/);
});

test('Run client sends the original bearer token on each upstream request', async () => {
    const seen = []; const client = createRunClient({ baseUrl: 'https://run.example', fetchImpl: async (url, options) => { seen.push([url, options.headers.authorization, options.method]); return { ok: true, json: async () => ({ sessions: [] }) }; } });
    await client.list('one-token'); await client.get('another-token', 'ses_abc'); await client.create('third-token', { kind: 'browser', template: 'throwaway' });
    assert.deepEqual(seen, [['https://run.example/api/v1/sessions', 'Bearer one-token', 'GET'], ['https://run.example/api/v1/sessions/ses_abc', 'Bearer another-token', 'GET'], ['https://run.example/api/v1/sessions?template=throwaway', 'Bearer third-token', 'POST']]);
});


test('every page sends Computer\'s own page list, and every row is a route', async (t) => {
    const s = await serve({ run: { list: async () => ({ sessions: [] }) } }); t.after(s.close);
    assert.equal(NAV[0].label, 'Computer', 'the home row carries the site\'s name, never "Home"');
    const own = NAV.map(({ label, href }) => ({ label, href }));
    for (const path of NAV.map((x) => x.href)) {
        const r = await fetch(`${s.base}${path}`);
        assert.equal(r.status, 200, `${path} is a route of this server`);
        const html = await r.text();
        const init = /OpenVibeNavbar\.init\((\{[\s\S]*?\})\);/.exec(html);
        assert.ok(init, `${path} starts the shared navbar`);
        const nav = JSON.parse(init[1]);
        assert.deepEqual(nav.links.map(({ label, href }) => ({ label, href })), own, `${path} sends the same list as the home`);
    }
});

test('the price before Start comes from Billing, and you pick where it runs (12-08 walk)', async (t) => {
    const { createPrices, hourWords } = require('../server/prices');
    assert.equal(hourWords(100000000), '10¢'); assert.equal(hourWords(120000000), '12¢'); assert.equal(hourWords(1500000000), '$1.50');
    let asked = 0;
    const prices = createPrices({ billingUrl: 'https://billing.test', fetchImpl: async (url) => { asked++; assert.equal(url, 'https://billing.test/api/v1/prices');
        return { ok: true, json: async () => ({ current: [{ item: 'ai.gpu', kind: 'margin_percent', value: '5' }, { item: 'computer.hour', kind: 'unit_price_nano', unit: 'hour', value: '100000000' }] }) }; } });
    assert.equal(await prices.hourNano(), 100000000); await prices.hourNano(); assert.equal(asked, 1, 'read once in five minutes');
    const down = createPrices({ billingUrl: 'https://billing.test', fetchImpl: async () => { throw new Error('down'); } });
    assert.equal(await down.hourNano(), null, 'Billing away: no price made up');

    const started = [];
    const run = { list: async () => ({ sessions: [] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
    const machines = { list: async () => ({ machines: [
        { id: 'dev_1', name: 'Studio PC', online: true, roles: ['desks.host'] },
        { id: 'dev_2', name: 'Laptop', online: false, roles: ['desks.host'] },
        { id: 'dev_3', name: 'Printer box', online: true, roles: ['relay'] },
    ] }) };
    const s = await serve({ run, machines, prices }); t.after(s.close);
    const html = await (await fetch(s.base, { headers: { cookie: 'ov_token=person-a' } })).text();
    // UI note #175 (12-08): today's charge first, then the rate to come, beside Start and in the picker.
    assert.match(html, /On OpenVibe(&#39;|')s machines: free today; 10¢ an hour, charged by the minute once paying opens with OpenVibe credits\./, 'free today, the rate after');
    // Rows you tap, not a native select (UI note #474, 12-11): the place, then its price on its own line.
    assert.match(html, /<input class="pick-in" type="radio" name="where" value="openvibe" required><span class="pick-body"><b>OpenVibe(&#39;|')s machines<\/b><small>free today, 10¢ an hour later<\/small>/);
    assert.match(html, /name="where" value="dev_1"><span class="pick-body"><b>Studio PC<\/b><small>free<\/small>/, 'your desk host, free');
    // UI note #655 (12-13): /?where=<machine> arrives with that machine chosen, only when it can take the computer.
    const chosen = await (await fetch(`${s.base}/?where=dev_1`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(chosen, /name="where" value="dev_1" checked>/, 'your online desk host, chosen');
    assert.doesNotMatch(chosen, /name="where" value="openvibe" checked>/);
    const offline = await (await fetch(`${s.base}/?where=dev_2`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.doesNotMatch(offline, /name="where" [^>]*checked/, 'offline: no fallback to hosted placement');
    assert.doesNotMatch(offline, /value="dev_2" checked/);
    const notHost = await (await fetch(`${s.base}/?where=dev_3`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.doesNotMatch(notHost, /name="where" [^>]*checked/, 'not a desk host: no fallback to hosted placement');
    assert.match(html, /<label class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="dev_2" disabled><span class="pick-body"><b>Laptop<\/b><small>free · offline<\/small>/, 'offline: listed, not pickable');
    // UI note #654 (12-13): a machine that hosts no desks is listed, not pickable, with why and how.
    assert.match(html, /<label class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="dev_3" disabled><span class="pick-body"><b>Printer box<\/b><small>does not run computers yet<\/small>/, 'not a desk host: listed with why');
    assert.match(html, /runs computers once its Link is installed as a desk host \(Linux\)\. <a href="https:\/\/github\.com\/OpenVibers\/OpenVibe\.Link\/blob\/main\/docs\/computer\.md#desk-hosts---desk-host-link-v0200">How to set it up<\/a>/);
    assert.doesNotMatch(html, /<select/, 'no native select on the start card');
    const pricing = await (await fetch(`${s.base}/pricing`)).text();
    assert.match(pricing, /10¢ an hour, charged by the minute/); assert.match(pricing, /href="https:\/\/billing\.openvibe\.network\/prices"/); // the readable price list (Billing #412)
    // UI note #759 (12-13): the card says what the intro says while paying has not opened, never a bare price.
    assert.match(pricing,  /<b class="sc-tier-name">OpenVibe(&#39;|')s machines<\/b><p class="sc-price">Free today; 10¢ an hour, charged by the minute once paying opens\.<\/p>/, 'the card: free today, the rate after');

    const start = (form) => fetch(`${s.base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'ov_token=person-a' }, body: new URLSearchParams(form) });
    assert.equal((await start({ kind: 'browser', template: 'browser', where: 'dev_1' })).status, 303);
    assert.equal(started[0].machine, 'dev_1', 'your machine goes to Run');
    assert.equal((await start({ kind: 'browser', template: 'browser', where: 'openvibe' })).status, 303);
    assert.equal(started[1].machine, undefined, "OpenVibe's machines: Run picks the exact host");
    assert.deepEqual(started[1].requirements, { kind: 'run.browser', mobility: 'session', latency_class: 'interactive', objective: 'balanced', trust: ['first-party'] }, 'the explicit hosted choice cannot fall back to a community host');
    assert.equal(started[0].requirements, undefined, 'choosing your own Link keeps forwarding exactly that machine');
    const { template: _queryTemplate, ...hostedBody } = started[1];
    assert.equal(require('openvibe-contracts').validate('run.session-create-request@1', hostedBody).valid, true, 'the narrowed placement is accepted by the pinned Run request contract');
    assert.equal((await start({ kind: 'browser', template: 'browser', where: 'dev_2' })).status, 409, 'offline: refused, nothing started');
    assert.equal((await start({ kind: 'browser', template: 'browser', where: 'dev_9' })).status, 409, 'not yours: refused');
    assert.equal(started.length, 2);
});

test('two machines with the same name are never picked by guess; one is renamed first (plan 282)', async (t) => {
    const started = [];
    const run = { list: async () => ({ sessions: [{ id: 'ses_1', kind: 'browser', state: 'running', placement: { machine: 'dev_a1b2' } }] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
    const machines = { list: async () => ({ machines: [
        { id: 'dev_a1b2', name: 'Laptop', online: true, roles: ['desks.host'] },
        { id: 'dev_c3d4', name: ' laptop ', online: true, roles: ['desks.host'] },
        { id: 'dev_e5f6', name: 'Studio PC', online: true, roles: ['desks.host'] },
    ] }) };
    const s = await serve({ run, machines }); t.after(s.close);
    const home = (q = '') => fetch(`${s.base}/${q}`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
    const html = await home();
    for (const id of ['dev_a1b2', 'dev_c3d4']) assert.match(html, new RegExp(`<label class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="${id}" disabled><span class="pick-body"><b>[^<]*</b><small>same name as another machine</small>`), `${id}: listed, not pickable`);
    assert.match(html, /name="where" value="dev_e5f6"><span class="pick-body"><b>Studio PC<\/b><small>free<\/small>/, 'a machine with its own name is still pickable');
    assert.match(html, /Two of your machines have the same name[^<]*<a href="https:\/\/openvibe\.link">Rename in OpenVibe\.Link<\/a>/, 'says why, and where to fix it');
    assert.match(html, /on Laptop …A1B2/, 'your computers: the machine is told apart by its id\'s end');
    assert.doesNotMatch(await home('?where=dev_a1b2'), /name="where" [^>]*checked/, '?where= never preselects a machine whose name is shared');

    const start = (where) => fetch(`${s.base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'ov_token=person-a' }, body: new URLSearchParams({ kind: 'browser', template: 'browser', where }) });
    const refused = await start('dev_c3d4');
    assert.equal(refused.status, 409, 'a shared name: refused');
    assert.match(await refused.text(), /Two machines have this name/);
    assert.equal(started.length, 0, 'nothing started on a guess');
    assert.equal((await start('dev_e5f6')).status, 303);
    assert.equal(started[0].machine, 'dev_e5f6');
});

test('canonical-name-equivalence: two of your machines whose names are the same in Unicode are never picked, and are told apart (plan 282)', async (t) => {
    const started = [];
    const composed = 'Caf\u00e9 desk';     // "é" as one code point
    const decomposed = 'Cafe\u0301 desk';  // "e" and a combining acute: the same name on screen
    assert.notEqual(composed, decomposed);
    const run = { list: async () => ({ sessions: [
        { id: 'ses_1', kind: 'browser', state: 'running', placement: { machine: 'dev_a1b2' } },
        { id: 'ses_2', kind: 'browser', state: 'running', placement: { machine: 'dev_c3d4' } },
    ] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
    const machines = { list: async () => ({ machines: [
        { id: 'dev_a1b2', name: composed, online: true, roles: ['desks.host'] },
        { id: 'dev_c3d4', name: decomposed, online: true, roles: ['desks.host'] },
    ] }) };
    const s = await serve({ run, machines }); t.after(s.close);
    const home = (q = '') => fetch(`${s.base}/${q}`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
    const html = await home();
    const labels = [];
    for (const id of ['dev_a1b2', 'dev_c3d4']) {
        const m = html.match(new RegExp(`<label class="pick-row is-off"><input class="pick-in" type="radio" name="where" value="${id}" disabled><span class="pick-body"><b>([^<]*)</b><small>same name as another machine</small>`));
        assert.ok(m, `${id}: listed, not pickable`);
        labels.push(m[1]);
    }
    assert.notEqual(labels[0].normalize('NFC'), labels[1].normalize('NFC'), 'the two rows read differently');
    assert.match(html, /Two of your machines have the same name/);
    const on = [...html.matchAll(/on ([^·<]+?) · /g)].map((x) => x[1].normalize('NFC'));
    assert.ok(on.includes('Caf\u00e9 desk …A1B2') && on.includes('Caf\u00e9 desk …C3D4'), `your computers: told apart (${on.join(' | ')})`);
    for (const id of ['dev_a1b2', 'dev_c3d4']) assert.doesNotMatch(await home(`?where=${id}`), /name="where" [^>]*checked/, `?where=${id} never preselects`);

    const start = (where) => fetch(`${s.base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'ov_token=person-a' }, body: new URLSearchParams({ kind: 'browser', template: 'browser', where }) });
    for (const id of ['dev_a1b2', 'dev_c3d4']) {
        const refused = await start(id);
        assert.equal(refused.status, 409, `${id}: refused`);
        assert.match(await refused.text(), /Two machines have this name/);
    }
    assert.equal(started.length, 0, 'nothing started on a guess');
});

test('invisible marks never make two names look different, and a name of only invisible marks is no name (plan 282)', async (t) => {
    // The registry keeps a name as given once trimmed (Bot's PATCH /machines/:id), so "\u200B" is a name it accepts.
    const hostsWith = (names) => names.map((name, i) => ({ id: `dev_${i}x${i}${i}`, name, online: true, roles: ['desks.host'] }));
    const rowRe = (id) => new RegExp(`<label class="pick-row( is-off)?"><input class="pick-in" type="radio" name="where" value="${id}"[^>]*><span class="pick-body"><b>([^<]*)</b><small>([^<]*)</small>`);
    const startOn = (s, where) => fetch(`${s.base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'ov_token=person-a' }, body: new URLSearchParams({ kind: 'browser', template: 'browser', where }) });
    // The combining grapheme joiner, a variation selector, the Hangul filler and a control character draw nothing.
    for (const mark of ['\u034F', '\uFE0F', '\u3164', '\u0007']) {
        const started = [];
        const run = { list: async () => ({ sessions: [] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
        const mine = hostsWith(['Laptop', `Laptop${mark}`]);
        const s = await serve({ run, machines: { list: async () => ({ machines: mine }) } });
        try {
            const html = await fetch(`${s.base}/`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
            for (const x of mine) assert.equal(html.match(rowRe(x.id))?.[3], 'same name as another machine', `U+${mark.codePointAt(0).toString(16)}: ${x.id} is not pickable`);
            for (const x of mine) assert.equal((await startOn(s, x.id)).status, 409, `U+${mark.codePointAt(0).toString(16)}: /start refuses ${x.id}`);
            assert.equal(started.length, 0);
        } finally { await s.close(); }
    }
    // Two machines named only with a zero-width space read as two blank rows: each is shown, and started, by its id.
    const started = [];
    const run = { list: async () => ({ sessions: [{ id: 'ses_1', kind: 'browser', state: 'running', placement: { machine: 'dev_0x00' } }] }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
    const blank = hostsWith(['\u200B', '\u200B']);
    const s = await serve({ run, machines: { list: async () => ({ machines: blank }) } }); t.after(s.close);
    const html = await fetch(`${s.base}/`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
    for (const x of blank) {
        const row = html.match(rowRe(x.id));
        assert.ok(row && !row[1], `${x.id} is pickable`);
        assert.equal(row[2], x.id, `${x.id}: the row names its id, not a blank`);
    }
    assert.doesNotMatch(html, /<strong>\u200B<\/strong>/, 'your machines: no blank name');
    assert.match(html, /on Link machine …0X00/, 'your computers: told by its id');
    assert.equal((await startOn(s, 'dev_1x11')).status, 303);
    assert.equal(started[0].machine, 'dev_1x11');
});

test('a blank that takes room is a space, bidi controls never turn a name into another, and ids that end alike still tell two machines apart (plan 282)', async (t) => {
    const H = (id, name) => ({ id, name, online: true, roles: ['desks.host'] });
    const rowRe = (id) => new RegExp(`<label class="pick-row( is-off)?"><input class="pick-in" type="radio" name="where" value="${id}"[^>]*><span class="pick-body"><b>([^<]*)</b><small>([^<]*)</small>`);
    const look = async (mine, sessions = []) => {
        const started = [];
        const run = { list: async () => ({ sessions }), create: async (_tok, body) => { started.push(body); return { id: 'ses_new' }; } };
        const s = await serve({ run, machines: { list: async () => ({ machines: mine }) } });
        try {
            const html = await fetch(`${s.base}/`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
            const starts = [];
            for (const x of mine) starts.push((await fetch(`${s.base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'ov_token=person-a' }, body: new URLSearchParams({ kind: 'browser', template: 'browser', where: x.id }) })).status);
            return { html, starts, started };
        } finally { await s.close(); }
    };
    // The braille blank draws an empty cell: "Laptop\u2800" reads "Laptop", and "Lap\u2800top" reads "Lap top".
    for (const [a, b] of [['Laptop', 'Laptop\u2800'], ['Lap top', 'Lap\u2800top'], ['Lap top', 'Lap\uFFA0top']]) {
        const mine = [H('dev_01AAAA', a), H('dev_01BBBB', b)];
        const { html, starts, started } = await look(mine);
        for (const x of mine) assert.equal(html.match(rowRe(x.id))?.[3], 'same name as another machine', `${JSON.stringify(b)}: ${x.id} is not pickable`);
        assert.deepEqual(starts, [409, 409], `${JSON.stringify(b)}: /start refuses both`);
        assert.equal(started.length, 0);
    }
    const blanks = await look([H('dev_01AAAA', '\u2800'), H('dev_01BBBB', '\u2800\u2800')]);
    assert.equal(blanks.html.match(rowRe('dev_01AAAA'))?.[2], 'dev_01AAAA', 'a name of only blanks is no name: the row names the id');
    // A right-to-left override shows "\u202Ecba" as "abc": the row shows the name without it, so it reads "cba".
    const bidi = await look([H('dev_01AAAA', 'abc'), H('dev_01BBBB', '\u202Ecba'), H('dev_01CCCC', 'x\u2066y\u2069z')], [{ id: 'ses_1', kind: 'browser', state: 'running', placement: { machine: 'dev_01BBBB' } }]);
    assert.equal(bidi.html.match(rowRe('dev_01BBBB'))?.[2], 'cba', 'the row draws the letters in the order they are compared');
    assert.equal(bidi.html.match(rowRe('dev_01CCCC'))?.[2], 'xyz');
    assert.doesNotMatch(bidi.html, /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/, 'no bidi control reaches the page from a machine name');
    assert.match(bidi.html, /on cba · /, 'your computers: the same reading');
    // Two machines called Laptop whose ids end in the same four characters: each label still differs.
    const ends = await look([H('dev_01HXAAAB12', 'Laptop'), H('dev_01HXBBAB12', 'Laptop'), H('dev_01HXCCCD34', 'Laptop')], [
        { id: 'ses_1', kind: 'browser', state: 'running', placement: { machine: 'dev_01HXAAAB12' } },
        { id: 'ses_2', kind: 'browser', state: 'running', placement: { machine: 'dev_01HXBBAB12' } },
    ]);
    const shown = ['dev_01HXAAAB12', 'dev_01HXBBAB12', 'dev_01HXCCCD34'].map((id) => ends.html.match(rowRe(id))?.[2]);
    assert.deepEqual(shown, ['Laptop …AAB12', 'Laptop …BAB12', 'Laptop …CD34'], 'the id\'s end grows only as far as it must');
    assert.match(ends.html, /on Laptop …AAB12 · /);
    assert.match(ends.html, /on Laptop …BAB12 · /);
});

test('the picker reads each machine\'s name a few times, not once for every other machine (plan 282)', async (t) => {
    let reads = 0;
    const mine = Array.from({ length: 300 }, (_, i) => {
        const x = { id: `dev_${i}`, online: true, roles: ['desks.host'] };
        Object.defineProperty(x, 'name', { enumerable: true, get: () => { reads += 1; return `Machine ${i}`; } });
        return x;
    });
    const s = await serve({ run: { list: async () => ({ sessions: [] }) }, machines: { list: async () => ({ machines: mine }) } }); t.after(s.close);
    const html = await fetch(`${s.base}/`, { headers: { cookie: 'ov_token=person-a' } }).then((r) => r.text());
    assert.match(html, /name="where" value="dev_299"><span class="pick-body"><b>Machine 299<\/b><small>free<\/small>/);
    assert.ok(reads < mine.length * 20, `names read ${reads} times for ${mine.length} machines`);
});

test('a missing page: a browser gets the not-found card in the Computer page, other clients a JSON 404 (UI note #325)', async (t) => {
    const s = await serve({ run: { list: async () => ({ sessions: [] }) } }); t.after(s.close);
    const page = await fetch(`${s.base}/this-page-does-not-exist`, { headers: { accept: 'text/html,application/xhtml+xml' } });
    assert.equal(page.status, 404);
    assert.match(page.headers.get('content-type') || '', /text\/html/);
    const html = await page.text();
    assert.match(html, /<meta name="viewport"/, 'a phone layout, not 980 px');
    assert.match(html, /id="navbar-mount"/, 'the bar');
    assert.match(html, /Page not found/);
    assert.match(html, /href="\/templates"/, 'a way on');
    assert.match(html, /<meta name="robots" content="noindex, follow"/, 'never indexed');
    const api = await fetch(`${s.base}/this-page-does-not-exist`, { headers: { accept: 'application/json' } });
    assert.equal(api.status, 404);
    assert.deepEqual(await api.json(), { error: 'not_found' });
    const v1 = await fetch(`${s.base}/api/v1/nothing-here`, { headers: { accept: 'text/html' } });
    assert.equal(v1.status, 404);
    assert.match(v1.headers.get('content-type') || '', /json/, 'an API path stays JSON');
});

test('only the owner timeline can include the live holder; no roster or pending requests leak', async (t) => {
    const calls = [];
    const run = {
        timeline: async (token, id) => {
            calls.push(['timeline', token, id]);
            if (token !== 'owner') throw Object.assign(new Error('Not found'), { status: 404 });
            return { actions: [], next_cursor: null };
        },
        control: async (token, id) => {
            calls.push(['control', token, id]);
            return { lease: { seq: 4, holder: { kind: 'ai', subject: 'svc:actor' }, watchers: ['never-public'] } };
        },
    };
    const s = await serve({ run }); t.after(s.close);
    const path = s.base + '/api/v1/computers/ses_a/timeline';
    for (const [token, status] of [[null, 401], ['guest', 404]]) {
        const r = await fetch(path + '?control=1', { headers: token ? { authorization: 'Bearer ' + token } : {} });
        assert.equal(r.status, status);
        assert.equal(r.headers.get('cache-control'), 'private, no-store');
    }
    const headers = { authorization: 'Bearer owner' };
    assert.deepEqual(await (await fetch(path, { headers })).json(), { actions: [], next_cursor: null });
    const r = await fetch(path + '?control=1', { headers }); assert.equal(r.status, 200);
    const { controller } = await r.json();
    assert.equal(controller.label, 'AI · svc:actor');
    assert.match(controller.tone, /^agent-[0-3]$/);
    assert.deepEqual(Object.keys(controller).sort(), ['detail', 'expires_ms', 'label', 'tone']);
    assert.deepEqual(calls, [['timeline','guest','ses_a'], ['timeline','owner','ses_a'], ['timeline','owner','ses_a'], ['control','owner','ses_a']]);
});

test('presence never labels an expired, unknown, or missing controller as active or free', () => {
    const { controlDisplay } = require('../server/control-display');
    const actor = { kind: 'ai', subject: 'svc:actor' };
    for (const lease of [null, {}, { holder: { kind: 'unknown' } },
        { holder: actor, expires_ms: Date.now() - 1 }, { holder: actor, expires_ms: 'invalid' }]) {
        assert.equal(controlDisplay(lease), null);
    }
    assert.equal(controlDisplay({ holder: { kind: 'nobody' } }).label, 'Controls are free');
});
