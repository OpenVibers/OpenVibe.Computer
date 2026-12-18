'use strict';
// A person signed in with a real Network token, through the real openvibe-sdk/sso: the stand-in the other tests use had a `kind` the library never
// sets, and every signed-in person was a guest on openvibe.computer (found 2026-12-07).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createSsoClient } = require('openvibe-sdk/sso');
const { createApp } = require('../server/app');

const ISSUER = 'https://openvibe.network';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
function token(over = {}) {
    const now = Math.floor(Date.now() / 1000);
    const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: ISSUER, aud: ['openvibe.network'], sub: '7', subject_id: 'usr_01M0000000000000000000000A', username: 'ada', display_name: 'Ada', role: 'user', iat: now, exp: now + 600, jti: 'tok_1', ...over })}`;
    return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
}

test('a signed-in person sees their computers and can start one; a guest and an old token cannot', async (t) => {
    const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: ISSUER, runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
    const started = [];
    const run = { list: async () => ({ sessions: [{ id: 'ses_a', kind: 'browser', state: 'running' }, { id: 'ses_01M9QZK7X2', kind: 'browser', state: 'running', placement: { machine: 'node-01' }, usage: { desk_seconds: 720 } }, { id: 'ses_ended', kind: 'browser', state: 'ended', placement: { machine: 'dev_01M78BBJ86ABCD' }, started_at: '2026-12-16T10:00:00Z', ended_at: '2026-12-16T10:30:00Z' }] }), create: async (tok, body) => { started.push([tok, body.template]); return { id: 'ses_new' }; } };
    const sso = createSsoClient({ site: 'computer', baseUrl: config.baseUrl, clientId: 'computer', clientSecret: 'x', networkUrl: ISSUER, publicKey: publicKey.export({ type: 'spki', format: 'pem' }), secureCookies: false });
    const server = http.createServer(createApp({ config, sso, run, machines: { list: async () => ({ machines: [{ id: 'dev_01M78BBJ86ABCD', name: 'Studio PC', online: true, roles: ['desks.host'] }] }) } }).app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`, mine = token();
    const get = (path, tok) => fetch(base + path, { redirect: 'manual', headers: tok ? { cookie: `ov_token=${tok}` } : {} });
    const start = (tok) => fetch(`${base}/start`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(tok ? { cookie: `ov_token=${tok}` } : {}) }, body: 'kind=browser&template=throwaway&where=openvibe' });

    const home = await get('/', mine), html = await home.text();
    assert.match(html, /Your computers/);
    assert.match(html, /ses_a/);
    // A row is told apart by where it runs and its use, never by its raw ses_ id in the text (12-16, UI note #1477).
    const rows = (/<ul class="computer-list">([\s\S]*?)<\/ul>/.exec(html) || [])[1] || '';
    assert.doesNotMatch(rows.replace(/<[^>]+>/g, ' '), /ses_/, 'no raw ids in the rows\' text');
    assert.match(rows, /on node-01 · 12 min used · …K7X2/);
    assert.match(rows, /on Studio PC · started 2026-12-16 10:00 UTC · ended 2026-12-16 10:30 UTC/, 'ended rows show the machine name and start/end time');
    assert.doesNotMatch(rows, /dev_01M78BBJ86/, 'no raw device id in the host line');
    const endedRow = rows.split('<li>').find((x) => x.includes('status is-ended')) || '';
    assert.ok(endedRow && !/href="\/computers\/ses_ended"/.test(endedRow), 'ended rows do not link to an unavailable computer page');
    assert.doesNotMatch(html, /sign-in-callout/);
    assert.match(home.headers.get('cache-control'), /private/, 'a person\'s page is kept nowhere');
    const r = await start(mine);
    assert.deepEqual([r.status, r.headers.get('location'), started], [303, '/computers/ses_new', [[mine, 'throwaway']]]);

    for (const tok of [null, token({ exp: Math.floor(Date.now() / 1000) - 3600 }), `${mine.slice(0, -6)}AAAAAA`]) {
        assert.match(await (await get('/', tok)).text(), /sign-in-callout/);
        assert.match((await start(tok)).headers.get('location'), /^\/auth\/login/);
    }
    assert.equal(started.length, 1);
});
