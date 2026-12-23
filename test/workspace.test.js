'use strict';
// One task, every try (plan 283): a computer an Actor task asked for shows every try at that task, from the person's own
// sessions, oldest first, and the API answers the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { attemptsOf, tryLabel, LIST_QUERY } = require('../server/workspace');

const TASK = `tsk_01JF${'A'.repeat(22)}`;
const OTHER = `tsk_01JF${'B'.repeat(22)}`;
const ses = (n) => `ses_01JF${String(n).padStart(22, '0')}`;
const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', actorUrl: 'https://openvibe.actor', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a' }; next(); },
    extractToken: (req) => { const a = req.headers.authorization || ''; if (a.startsWith('Bearer ')) return a.slice(7); const m = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/); return (m && m[1]) || null; },
};
// Newest first, as Run lists them: a third try running, this one (the second), the first lost its machine; plus a
// computer of another task and one nobody's task asked for.
const SESSIONS = [
    { id: ses(5), kind: 'browser', state: 'running', task_id: TASK, end: null },
    { id: ses(4), kind: 'browser', state: 'ended', task_id: OTHER, end: { reason: 'ended', detail: null } },
    { id: ses(3), kind: 'browser', state: 'ended', task_id: TASK, end: { reason: 'idle', detail: null } },
    { id: ses(2), kind: 'browser', state: 'ended', task_id: null, end: { reason: 'ended', detail: null } },
    { id: ses(1), kind: 'browser', state: 'ended', task_id: TASK, end: { reason: 'host_lost', detail: null } },
];
function fakeRun({ nextCursor = null, listFails = false } = {}) {
    const calls = [];
    return {
        calls,
        get: async (token, id) => { calls.push(['get', token, id]); const s = SESSIONS.find((x) => x.id === id); if (!s) throw Object.assign(new Error('Not found'), { status: 404, code: 'run.session.not_found' }); return s; },
        list: async (token, query) => { calls.push(['list', token, query]); if (listFails) throw Object.assign(new Error('Run is not answering'), { status: 503 }); return { sessions: SESSIONS, next_cursor: nextCursor }; },
        control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    };
}
// The One task section alone, so words elsewhere on the page cannot pass or fail its checks.
const tries = (html) => (html.match(/<section class="timeline task-tries"[\s\S]*?<\/section>/) || [''])[0];
async function serve(run) {
    const { app } = createApp({ config, sso, run, machines: { list: async () => ({ machines: [] }) }, prices: { hourNano: async () => null } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('attemptsOf keeps one task across its tries, oldest first, and nothing else', () => {
    assert.equal(attemptsOf({ id: ses(2), task_id: null }, { sessions: SESSIONS, next_cursor: null }), null, 'no task: no tries');
    assert.equal(attemptsOf({ id: ses(2), task_id: 'tsk_bad' }, { sessions: SESSIONS, next_cursor: null }), null, 'a malformed task id is no task');
    const got = attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: null });
    assert.deepEqual(got, { task_id: TASK, complete: true, listed: true, attempts: [
        { n: 1, id: ses(1), state: 'ended', end_reason: 'host_lost', current: false },
        { n: 2, id: ses(3), state: 'ended', end_reason: 'idle', current: true },
        { n: 3, id: ses(5), state: 'running', end_reason: null, current: false },
    ] });
    const partial = attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: 'more' });
    assert.equal(partial.complete, false, 'more pages: older tries may be missing'); assert.equal(partial.listed, true);
    assert.deepEqual(partial.attempts.map((a) => [a.n, a.id]), [[null, ses(1)], [null, ses(3)], [null, ses(5)]], 'more pages: no try is numbered');
    const alone = attemptsOf(SESSIONS[2], null);
    assert.equal(alone.complete, false); assert.equal(alone.listed, false, 'no list: Run\'s list was not read');
    assert.deepEqual(alone.attempts.map((a) => [a.n, a.id]), [[null, ses(3)]], 'no list: this try alone, never a count');
});

test('a try Run has already ended stays ended when the two reads of it disagree (ended is final)', () => {
    // Run's get said running; its list, read a moment later, has the same computer ended: the later, final word wins,
    // whichever read it came in.
    const running = { id: ses(2), kind: 'browser', state: 'running', task_id: TASK, end: null };
    const ended = { ...running, state: 'ended', end: { reason: 'ttl', detail: null } };
    const got = attemptsOf(running, { sessions: [ended], next_cursor: null });
    assert.deepEqual(got.attempts, [{ n: 1, id: ses(2), state: 'ended', end_reason: 'ttl', current: true }]);
    const back = attemptsOf(ended, { sessions: [running], next_cursor: null });
    assert.deepEqual(back.attempts, [{ n: 1, id: ses(2), state: 'ended', end_reason: 'ttl', current: true }], 'a list read before it ended cannot bring it back');
});

test('tryLabel numbers a try only when every try is known, and otherwise places it from this one', () => {
    const all = attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: null });
    assert.deepEqual(all.attempts.map((a) => tryLabel(a, all.attempts, all.complete)), ['Try 1', 'Try 2 · this one', 'Try 3']);
    const partial = attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: 'more' });
    assert.deepEqual(partial.attempts.map((a) => tryLabel(a, partial.attempts, partial.complete)), ['An earlier try', 'This try', 'A later try']);
    const alone = attemptsOf(SESSIONS[2], null);
    assert.deepEqual(alone.attempts.map((a) => tryLabel(a, alone.attempts, alone.complete)), ['This try']);
});

test('a computer a task asked for shows every try at that task, with the person\'s own token', async (t) => {
    const run = fakeRun(); const s = await serve(run); t.after(s.close);
    const html = await (await fetch(`${s.base}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.deepEqual(run.calls.find((c) => c[0] === 'list'), ['list', 'person-a', LIST_QUERY]);
    assert.match(html, new RegExp(`<section class="timeline task-tries" data-task="${TASK}" data-task-tries data-id="${ses(3)}"`));
    assert.match(html, /<h2 data-tries-heading>Try 2 of 3<\/h2>/);
    assert.match(html, new RegExp(`<a href="/computers/${ses(1)}">Try 1</a><span class="status is-ended" data-try-state>ended</span><span class="muted" data-try-end>its machine went away</span>`));
    assert.match(html, /<strong>Try 2 · this one<\/strong>/);
    assert.match(html, new RegExp(`<a href="/computers/${ses(5)}">Try 3</a><span class="status is-running" data-try-state>running</span>`));
    assert.match(html, /<script src="\/js\/computer-tries\.js\?v=[0-9a-f]{12}" defer><\/script>/, 'the script that keeps the tries current, by its content hash');
    assert.equal((await fetch(`${s.base}${html.match(/\/js\/computer-tries\.js\?v=[0-9a-f]{12}/)[0]}`)).status, 200);
    assert.match(html, new RegExp(`<a class="button-secondary" href="https://openvibe.actor/tasks/${TASK}">Open the task</a>`));
    assert.doesNotMatch(html, new RegExp(ses(4)), 'another task\'s computer is not a try');
    assert.doesNotMatch(html, new RegExp(ses(2)), 'a computer no task asked for is not a try');
    assert.match(html, /<p class="fine-print" data-tries-note aria-live="polite" hidden><\/p>/, 'every try is known: no note');
});

test('when Run has more pages the page says older tries may be missing and counts nothing', async (t) => {
    const s = await serve(fakeRun({ nextCursor: 'next' })); t.after(s.close);
    const html = await (await fetch(`${s.base}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(html, /<h2 data-tries-heading>Tries at this task<\/h2>/);
    assert.doesNotMatch(html, /Try 2 of/);
    assert.doesNotMatch(tries(html), />Try \d/, 'no try is numbered: the first one shown may not be the first one made');
    assert.match(html, new RegExp(`<a href="/computers/${ses(1)}">An earlier try</a>`));
    assert.match(html, /<strong>This try<\/strong>/);
    assert.match(html, new RegExp(`<a href="/computers/${ses(5)}">A later try</a>`));
    assert.match(html, /<p class="fine-print" data-tries-note aria-live="polite">Only your newest 100 computers were searched, so older tries may be missing\.<\/p>/);
});

test('when Run\'s list cannot be read the page shows this try alone, unnumbered, and says the list was not read', async (t) => {
    const s = await serve(fakeRun({ listFails: true })); t.after(s.close);
    const res = await fetch(`${s.base}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(res.status, 200, 'the page still renders');
    const html = await res.text();
    assert.match(html, /<h2 data-tries-heading>Tries at this task<\/h2>/);
    assert.match(html, /<strong>This try<\/strong>/);
    assert.doesNotMatch(tries(html), /Try \d|this one/, 'no number for a try whose place is unknown');
    assert.match(html, /<p class="fine-print" data-tries-note aria-live="polite">Your other computers could not be read just now, so only this try is shown\.<\/p>/,
        'nothing was searched, so the note does not say the newest 100 were');
});

test('a computer no task asked for shows no tries and asks Run for no list', async (t) => {
    const run = fakeRun(); const s = await serve(run); t.after(s.close);
    const html = await (await fetch(`${s.base}/computers/${ses(2)}`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(html, /Browser computer/);
    assert.doesNotMatch(html, /task-tries|ONE TASK/);
    assert.equal(run.calls.filter((c) => c[0] === 'list').length, 0);
});

test('GET /api/v1/computers/{id}/attempts answers the tries as the caller, and never without a token', async (t) => {
    const run = fakeRun(); const s = await serve(run); t.after(s.close);
    const anon = await fetch(`${s.base}/api/v1/computers/${ses(3)}/attempts`);
    assert.equal(anon.status, 401); assert.equal(run.calls.length, 0, 'nothing reaches Run without a token');
    const res = await fetch(`${s.base}/api/v1/computers/${ses(3)}/attempts`, { headers: { authorization: 'Bearer token-a' } });
    assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const body = await res.json();
    assert.equal(body.task_id, TASK); assert.equal(body.complete, true);
    assert.deepEqual(body.attempts.map((a) => [a.n, a.id, a.current]), [[1, ses(1), false], [2, ses(3), true], [3, ses(5), false]]);
    assert.ok(run.calls.every((c) => c[1] === 'token-a'), 'only the caller\'s own token goes to Run');
    assert.equal(body.listed, true);
    const none = await (await fetch(`${s.base}/api/v1/computers/${ses(2)}/attempts`, { headers: { authorization: 'Bearer token-a' } })).json();
    assert.deepEqual(none, { task_id: null, complete: true, listed: true, attempts: [] });
    const missing = await fetch(`${s.base}/api/v1/computers/${ses(9)}/attempts`, { headers: { authorization: 'Bearer token-a' } });
    assert.equal(missing.status, 404); assert.equal((await missing.json()).code, 'run.session.not_found');
    assert.ok(require('../public/openapi.json').paths['/computers/{id}/attempts'].get, 'the API document lists it');
});

test('GET /attempts numbers no try when Run has more pages', async (t) => {
    const s = await serve(fakeRun({ nextCursor: 'next' })); t.after(s.close);
    const body = await (await fetch(`${s.base}/api/v1/computers/${ses(3)}/attempts`, { headers: { authorization: 'Bearer token-a' } })).json();
    assert.equal(body.complete, false);
    assert.deepEqual(body.attempts.map((a) => [a.n, a.id, a.current]), [[null, ses(1), false], [null, ses(3), true], [null, ses(5), false]]);
});

test('a Run list that does not answer cannot hold the computer page: it renders with this try alone, and the read is dropped', async (t) => {
    // A real Run client against a stand-in Run that answers this computer at once and never answers its list.
    let listClosed; const dropped = new Promise((r) => { listClosed = r; });
    const upstream = http.createServer((req, res) => {
        if (req.url.startsWith('/api/v1/sessions?')) { req.on('close', listClosed); return; }
        res.setHeader('content-type', 'application/json');
        if (req.url === `/api/v1/sessions/${ses(3)}`) return res.end(JSON.stringify(SESSIONS[2]));
        if (req.url.endsWith('/control')) return res.end('{"lease":null}');
        if (req.url.endsWith('/timeline')) return res.end('{"actions":[]}');
        return res.end('{}');
    });
    await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
    t.after(() => { upstream.closeAllConnections(); return new Promise((r) => upstream.close(r)); });
    const { app } = createApp({ config: { ...config, runUrl: `http://127.0.0.1:${upstream.address().port}`, triesListWaitMs: 50 }, sso, machines: { list: async () => ({ machines: [] }) }, prices: { hourNano: async () => null } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' }, signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200, 'the page renders without the list');
    const html = await res.text();
    assert.match(html, /Stop computer/);
    assert.match(tries(html), /<strong>This try<\/strong>/);
    assert.match(html, /<p class="fine-print" data-tries-note aria-live="polite">Your other computers could not be read just now, so only this try is shown\.<\/p>/);
    await dropped; // the held list request is closed by Computer, not left open
});

test('GET /attempts answers 502 when Run\'s answer is not this computer, never "no task"', async (t) => {
    for (const answer of [{}, { ...SESSIONS[3] }]) {
        const run = { ...fakeRun(), get: async () => answer };
        const s = await serve(run);
        const res = await fetch(`${s.base}/api/v1/computers/${ses(3)}/attempts`, { headers: { authorization: 'Bearer token-a' } });
        await s.close();
        assert.equal(res.status, 502, JSON.stringify(answer));
        assert.equal((await res.json()).code, 'computer.run_bad_answer');
    }
});
