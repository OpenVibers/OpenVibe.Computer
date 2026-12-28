'use strict';
// 12-28, a visitor's agent through /api/v1: a refused command answered 200, its reason did not name the allowed values,
// the docs said only "value: object", and a 403 after a minute without a command said nothing about what to do.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const contracts = require('openvibe-contracts');
const { createApp } = require('../server/app');
const { RunError } = require('../server/run-client');
const commands = require('../server/commands');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run' };
const sso = { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: (req) => (req.headers.authorization || '').slice(7) || null };
async function serve(run) {
    const { app } = createApp({ config, sso, run, machines: { list: async () => ({ machines: [] }) }, prices: { get: async () => null } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (path, body) => { const r = await fetch(`${base}/api/v1/computers/ses_a/${path}`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, type: r.headers.get('content-type'), retryAfter: r.headers.get('retry-after'), body: await r.json() }; };
    const text = async (path) => (await fetch(`${base}${path}`)).text();
    return { post, text, close: () => new Promise((r) => server.close(r)) };
}
const OPEN = { kind: 'browser', value: { action: 'open', url: 'https://example.org/' } };

test('a result other than ack answers 4xx or 5xx as problem+json with the same fields, on act and screenshot', async (t) => {
    let out; const sent = [];
    const s = await serve({ command: async (_tok, _id, cmd) => { sent.push(cmd); return out; } }); t.after(s.close);
    const base = { session_id: 'ses_a', id: 'c-1', state: 'running' };
    const cases = [
        [{ result: 'ack', delivery: 'delivered', data: { url: 'https://example.org/' } }, 200],
        [{ result: 'refused', code: 'bot.invalid_input', reason: 'invalid browser: bad value', delivery: 'not_delivered' }, 422],
        [{ result: 'refused', code: 'bot.cooldown', reason: 'too fast', delivery: 'delivered' }, 409],
        [{ result: 'refused', code: 'bot.device_offline', reason: 'the machine is offline', delivery: 'not_delivered' }, 503],
        [{ result: 'nack', reason: 'navigation failed', delivery: 'delivered' }, 502],
        [{ result: 'expired', delivery: 'uncertain' }, 504],
        [{ result: 'refused', code: 'run.session.host_lost', reason: 'the session\'s machine went away', state: 'ended', delivery: 'not_delivered' }, 409],
    ];
    for (const [answer, status] of cases) {
        out = { ...base, ...answer };
        const r = await s.post('act', OPEN);
        assert.equal(r.status, status, `${answer.result} ${answer.code || ''}`);
        if (status === 200) { assert.equal(r.body.result, 'ack'); assert.match(r.type, /^application\/json/); continue; }
        assert.match(r.type, /^application\/problem\+json/);
        assert.equal(r.body.status, status); assert.equal(r.body.result, answer.result); assert.equal(r.body.delivery, answer.delivery);
        assert.equal(r.body.session_id, 'ses_a'); assert.ok(r.body.code); assert.ok(r.body.title); assert.ok(r.body.detail);
        if (answer.reason) { assert.equal(r.body.reason, answer.reason); assert.equal(r.body.detail, answer.reason); }
        assert.equal(r.retryAfter, status === 503 ? '5' : null, 'Retry-After only when it never reached a running computer');
    }
    out = { ...base, result: 'nack', reason: 'no display', delivery: 'delivered' };
    const shot = await s.post('screenshot', {});
    assert.equal(shot.status, 502); assert.equal(shot.body.detail, 'no display'); assert.equal(sent.at(-1).kind, 'screen');
});

test('an invalid command is refused before Run, and the reason names the allowed values', async (t) => {
    const sent = [];
    const s = await serve({ command: async (_tok, _id, cmd) => { sent.push(cmd); return { result: 'ack' }; } }); t.after(s.close);
    const navigate = await s.post('act', { kind: 'browser', value: { action: 'navigate', url: 'https://example.org/' } });
    assert.equal(navigate.status, 422); assert.match(navigate.type, /^application\/problem\+json/);
    const actions = contracts.schema('bot.command@1').allOf.find((a) => a.if.properties.kind.const === 'browser').then.properties.value.properties.action.enum;
    assert.equal(navigate.body.detail, `action must be one of ${actions.join(', ')}`);
    assert.match(navigate.body.detail, /^action must be one of open, click, fill, press, /);
    assert.equal(navigate.body.code, 'computer.command.invalid'); assert.equal(navigate.body.result, 'refused'); assert.equal(navigate.body.delivery, 'not_delivered');
    assert.match((await s.post('act', { kind: 'browser', value: { action: 'press', key: 'Return' } })).body.detail, /^key must be one of Enter, Tab, /);
    assert.equal((await s.post('act', { kind: 'browser', value: { action: 'open' } })).body.detail, 'browser open needs url');
    assert.equal((await s.post('act', { kind: 'mouse', value: {} })).body.detail, 'kind must be one of screen, input, browser');
    assert.match((await s.post('act', { kind: 'browser', value: { ...OPEN.value, desk: 'main' } })).body.detail, /leave out desk/);
    assert.equal(sent.length, 0, 'nothing invalid reaches Run');
    assert.equal((await s.post('act', OPEN)).status, 200); assert.equal(sent.length, 1);
});

test('a 403 because the controls lapsed or moved says what to do', async (t) => {
    let lease;
    const s = await serve({
        command: async () => { throw new RunError(403, { code: 'run.session.control_held', detail: 'only the current control holder may send commands' }); },
        control: async () => ({ lease }),
    }); t.after(s.close);
    lease = { holder: { kind: 'nobody', subject: null }, expires_ms: null, seq: 2 };
    const lapsed = await s.post('screenshot', {});
    assert.equal(lapsed.status, 403); assert.equal(lapsed.body.code, 'run.session.control_held');
    assert.equal(lapsed.body.detail, 'Your hold on the controls ran out: it lasts one minute after your last command. Take them back with POST /api/v1/computers/ses_a/handoff, then send the command again.');
    lease = { holder: { kind: 'ai', subject: 'svc:actor' }, expires_ms: Date.now() + 30000, seq: 3 };
    assert.match((await s.post('act', OPEN)).body.detail, /^An agent holds the controls now\. Take them back with POST \/api\/v1\/computers\/ses_a\/handoff/);
});

test('openapi.json, /docs, llms.txt and llms-full.txt list every kind and action with a working example', async (t) => {
    const s = await serve({}); t.after(s.close);
    const [docs, llms, full] = await Promise.all([s.text('/docs'), s.text('/llms.txt'), s.text('/llms-full.txt')]);
    const api = JSON.parse(await s.text('/openapi.json'));
    const examples = api.paths['/computers/{id}/act'].post.requestBody.content['application/json'].examples;
    for (const kind of commands.KINDS) {
        for (const action of commands.actionsOf(kind)) {
            const e = commands.EXAMPLES.find((x) => x.kind === kind && (x.value.action || null) === action);
            assert.ok(e, `an example of ${kind} ${action || ''}`);
            assert.equal(contracts.validate('run.session-control-request@1', { kind, value: e.value }).valid, true, `${kind} ${action} is a command Run takes`);
            assert.equal(commands.invalidReason(kind, e.value), null);
            const json = JSON.stringify({ kind, value: e.value });
            for (const [name, body] of [['llms.txt', llms], ['llms-full.txt', full]]) assert.ok(body.includes(json), `${name} shows ${kind} ${action}`);
            assert.ok(docs.includes(json.replace(/"/g, '&quot;')) || docs.includes(json), `/docs shows ${kind} ${action}`);
            assert.ok(Object.values(examples).some((x) => JSON.stringify(x.value) === json), `openapi.json shows ${kind} ${action}`);
        }
    }
    const browserValue = api.components.schemas.Act.oneOf.find((o) => o.properties.kind.const === 'browser').properties.value;
    assert.ok(browserValue.properties.action.enum.includes('open'), 'Act lists the actions, not just "value: object"');
    assert.ok(!browserValue.properties.desk, 'desk is never the caller\'s');
    for (const path of ['/act', '/screenshot']) for (const status of ['403', '409', '422', '502', '503', '504']) assert.ok(api.paths[`/computers/{id}${path}`].post.responses[status], `${path} ${status}`);
    assert.match(api.paths['/computers/{id}'].get.description, /browser can need a few seconds more/, 'state running is explained');
    for (const body of [docs, llms, full]) {
        assert.match(body, /POST \$API\/computers -H/); assert.match(body, /\$API\/computers\/\$ID\/stop/);
        for (const a of ['open', 'read', 'click', 'fill', 'press', 'screenshot']) assert.match(body, new RegExp(`computers/\\$ID/act .*action(&quot;|")?:(&quot;|")${a}`), `the walk-through does ${a}`);
        assert.match(body, /Run cannot tell before the browser answers/);
    }
});
