'use strict';
// A whole desktop through openvibe.computer (owner, 2026-12-28): the API starts kind desktop as well as browser, a
// desktop's page offers what a desktop takes (screen and input: no address bar, no browser Back), and the docs say
// both kinds. Against a fake Run as strict as Run's own (server/sessions/service.js, server/api/sessions.js): it checks
// the create body against run.session-create-request@1, refuses a template or origin list on a desktop, refuses a browser
// command on a desktop with 422 run.session.kind_mismatch, and takes approved_hour_nano only from the query.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const contracts = require('openvibe-contracts');
const { createApp } = require('../server/app');
const { createRunClient } = require('../server/run-client');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', role: 'user' }; next(); },
    extractToken: (req) => { const a = req.headers.authorization || ''; if (a.startsWith('Bearer ')) return a.slice(7); const m = (req.headers.cookie || '').match(/ov_token=([^;]+)/); return m ? m[1] : null; },
};
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const sessionId = () => `ses_${Array.from({ length: 26 }, () => CROCKFORD[Math.floor(Math.random() * 32)]).join('')}`;

function fakeRun() {
    const rows = new Map();
    const creates = [];
    const commands = [];
    const app = express();
    app.use(express.json());
    const problem = (res, status, code, detail) => res.status(status).type('application/problem+json').json({ type: 'about:blank', title: detail, status, code, detail });
    app.use((req, res, next) => (/^Bearer \S+$/.test(req.get('authorization') || '') ? next() : problem(res, 401, 'token.required', 'sign in')));
    app.post('/api/v1/sessions', (req, res) => {
        creates.push({ query: { ...req.query }, body: req.body });
        const approved = req.query.approved_hour_nano;
        if (approved !== undefined && typeof approved !== 'string') return problem(res, 422, 'run.session.invalid', 'approved_hour_nano is one whole number of nano-USD an hour');
        const template = req.query.template || 'browser';
        if (!['browser', 'kept-browser', 'throwaway'].includes(template)) return problem(res, 422, 'run.session.template', 'template must be browser, kept-browser or throwaway');
        const { origins, ...body } = req.body || {};
        const v = contracts.validate('run.session-create-request@1', body);
        if (!v.valid) return problem(res, 422, 'run.session.invalid', `invalid session request: ${v.errors[0].message}`);
        const kind = body.kind === 'desktop' ? 'desktop' : 'browser';
        if (kind === 'desktop' && template !== 'browser') return problem(res, 422, 'run.session.template', 'a desktop keeps no browser profile: leave out the template and the Actor');
        if (kind === 'desktop' && origins !== undefined) return problem(res, 422, 'run.session.invalid', 'a desktop cannot hold a browser origin list');
        if (approved !== undefined && (kind !== 'desktop' || !/^(0|[1-9][0-9]{0,17})$/.test(approved))) return problem(res, 422, 'run.session.invalid', 'approved_hour_nano is the most an hour you pay for a desktop, in whole nano-USD');
        const row = { id: sessionId(), kind, state: 'running', template, placement: { machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X', trust: 'user-owned' }, usage: { desk_seconds: 0 } };
        rows.set(row.id, row);
        res.status(201).json(row);
    });
    const mine = (req, res) => rows.get(req.params.id) || (problem(res, 404, 'run.session.not_found', 'no such session of yours'), null);
    app.get('/api/v1/sessions', (_req, res) => res.json({ sessions: [...rows.values()] }));
    app.get('/api/v1/sessions/:id', (req, res) => { const row = mine(req, res); if (row) res.json(row); });
    app.post('/api/v1/sessions/:id/commands', (req, res) => {
        const row = mine(req, res); if (!row) return;
        const cmd = req.body || {};
        commands.push(cmd);
        const v = contracts.validate('run.session-control-request@1', cmd);
        if (!v.valid) return problem(res, 422, 'run.session.invalid', `invalid command: ${v.errors[0].message}`);
        if (cmd.kind === 'browser' && row.kind === 'desktop') return problem(res, 422, 'run.session.kind_mismatch', 'a desktop is used with screen and input: its browser is a window on it');
        res.json({ session_id: row.id, id: cmd.id || 'c-1', result: 'ack', code: null, reason: null, data: null, state: row.state });
    });
    app.get('/api/v1/sessions/:id/control', (req, res) => { const row = mine(req, res); if (row) res.json({ lease: { holder: { kind: 'person', subject: 'usr_a' }, seq: 1 } }); });
    app.get('/api/v1/sessions/:id/timeline', (req, res) => { const row = mine(req, res); if (row) res.json({ actions: [] }); });
    app.get('/api/v1/sessions/:id/snapshot', (req, res) => { const row = mine(req, res); if (row) res.json({ available: false }); });
    return { app, rows, creates, commands };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
async function setup(t) {
    const run = fakeRun();
    const runServer = await listen(run.app); t.after(runServer.close);
    const { app } = createApp({ config, sso, run: createRunClient({ baseUrl: runServer.base }) });
    const site = await listen(app); t.after(site.close);
    const post = async (path, body) => {
        const r = await fetch(`${site.base}/api/v1${path}`, { method: 'POST', headers: { authorization: 'Bearer person-a', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return { status: r.status, type: r.headers.get('content-type') || '', body: await r.json() };
    };
    const page = async (path) => (await fetch(site.base + path, { headers: { cookie: 'ov_token=person-a' } })).text();
    return { run, site, post, page };
}

test('POST /computers starts a desktop or a browser, and never approves a price for the person', async (t) => {
    const { run, post } = await setup(t);
    const desk = await post('/computers', { kind: 'desktop', machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X' });
    assert.equal(desk.status, 201);
    assert.equal(desk.body.kind, 'desktop');
    assert.deepEqual(run.creates[0], { query: {}, body: { kind: 'desktop', machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X' } }, 'Run gets kind desktop, no template and no approval');
    const browser = await post('/computers', {});
    assert.equal(browser.status, 201);
    assert.equal(run.creates[1].body.kind, 'browser', 'browser stays the default');

    const unknown = await post('/computers', { kind: 'gpu-desktop' });
    assert.equal(unknown.status, 422);
    assert.match(unknown.type, /^application\/problem\+json/);
    assert.equal(unknown.body.code, 'computer.kind.unsupported');
    assert.equal(unknown.body.detail, 'kind is browser or desktop');
    assert.equal(run.creates.length, 2, 'an unknown kind never reaches Run');

    // What Run refuses for a desktop comes back as Run says it.
    const kept = await post('/computers', { kind: 'desktop', template: 'throwaway' });
    assert.equal(kept.status, 422);
    assert.equal(kept.body.code, 'run.session.template');
    const origins = await post('/computers', { kind: 'desktop', origins: ['https://example.org'] });
    assert.equal(origins.body.code, 'run.session.invalid');
    assert.equal(origins.body.title, 'a desktop cannot hold a browser origin list', "Run's own sentence");
    // An approval in the body is not Run's approval: Run takes it only from the query, which this API never sends.
    const approved = await post('/computers', { kind: 'desktop', approved_hour_nano: '100000000' });
    assert.equal(approved.status, 422);
    assert.equal(approved.body.code, 'run.session.invalid');
    assert.ok(run.creates.every((c) => !Object.hasOwn(c.query, 'approved_hour_nano')), 'no request to Run carried an approval');
});

test('a desktop takes screen and input; a browser command answers Run\'s 422 run.session.kind_mismatch', async (t) => {
    const { post } = await setup(t);
    const { body: desk } = await post('/computers', { kind: 'desktop' });
    const open = await post(`/computers/${desk.id}/act`, { kind: 'browser', value: { action: 'open', url: 'https://example.org/' } });
    assert.equal(open.status, 422);
    assert.match(open.type, /^application\/problem\+json/);
    assert.equal(open.body.code, 'run.session.kind_mismatch');
    assert.equal((await post(`/computers/${desk.id}/act`, { kind: 'input', value: { action: 'key', keys: 'ctrl+alt+t' } })).status, 200);
    assert.equal((await post(`/computers/${desk.id}/screenshot`, {})).status, 200);
});

test('a desktop\'s page offers keys in place of an address bar and Back; a browser\'s page is as before', async (t) => {
    const { post, page } = await setup(t);
    const { body: desk } = await post('/computers', { kind: 'desktop' });
    const { body: browser } = await post('/computers', { kind: 'browser' });
    const d = await page(`/computers/${desk.id}`);
    assert.match(d, /<h1>Desktop computer<\/h1>/);
    assert.match(d, /<title>Your desktop computer/);
    assert.match(d, /data-live-chord>.*placeholder="Press keys, like ctrl\+alt\+t"/);
    assert.match(d, /placeholder="Type into the desktop"/);
    assert.doesNotMatch(d, /data-live-open|Go to an address|data-back/, 'nothing on a desktop\'s page sends a browser command');
    assert.match(d, /data-key="Return">Enter</);
    assert.match(d, /Take over/);
    const b = await page(`/computers/${browser.id}`);
    assert.match(b, /<h1>Browser computer<\/h1>/);
    assert.match(b, /data-live-open>.*placeholder="Go to an address"/);
    assert.match(b, /data-back/);
    assert.doesNotMatch(b, /data-live-chord/);
    const home = await page('/');
    assert.match(home, /<strong>Desktop computer<\/strong>/);
    assert.match(home, /<strong>Browser computer<\/strong>/);
});

test('llms.txt, the OpenAPI document and the API page show both kinds, one example each', async (t) => {
    const { site } = await setup(t);
    const text = async (p) => (await fetch(site.base + p)).text();
    const api = JSON.parse(await text('/openapi.json'));
    assert.deepEqual(api.components.schemas.ComputerCreate.properties.kind.enum, ['browser', 'desktop']);
    const examples = api.paths['/computers'].post.requestBody.content['application/json'].examples;
    assert.deepEqual(Object.values(examples).map((x) => x.value), [{ kind: 'browser' }, { kind: 'desktop' }]);
    for (const x of Object.values(examples)) assert.equal(contracts.validate('run.session-create-request@1', x.value).valid, true);
    assert.match(api.paths['/computers'].post.description, /run\.session\.kind_mismatch/);
    for (const p of ['/llms.txt', '/llms-full.txt']) {
        const body = await text(p);
        assert.ok(body.includes('{"kind":"browser"}') && body.includes('{"kind":"desktop"}'), `${p} shows both kinds`);
        assert.match(body, /On a desktop: screen and input only\./);
    }
    const docs = await text('/docs');
    assert.match(docs, /<h2 id="start">Start<\/h2>/);
    assert.ok(docs.includes('{&quot;kind&quot;:&quot;desktop&quot;}') || docs.includes('{"kind":"desktop"}'), '/docs shows a desktop');
    assert.match(docs, /On a desktop, screen and input only\./);
});
