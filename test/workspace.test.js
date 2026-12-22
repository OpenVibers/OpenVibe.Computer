'use strict';
// One task, every try (plan 283): a computer an Actor task asked for shows every try at that task, from the person's own
// sessions, oldest first, and the API answers the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { attemptsOf, LIST_QUERY } = require('../server/workspace');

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
function fakeRun({ nextCursor = null } = {}) {
    const calls = [];
    return {
        calls,
        get: async (token, id) => { calls.push(['get', token, id]); const s = SESSIONS.find((x) => x.id === id); if (!s) throw Object.assign(new Error('Not found'), { status: 404, code: 'run.session.not_found' }); return s; },
        list: async (token, query) => { calls.push(['list', token, query]); return { sessions: SESSIONS, next_cursor: nextCursor }; },
        control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    };
}
async function serve(run) {
    const { app } = createApp({ config, sso, run, machines: { list: async () => ({ machines: [] }) }, prices: { hourNano: async () => null } });
    const server = http.createServer(app); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('attemptsOf keeps one task across its tries, oldest first, and nothing else', () => {
    assert.equal(attemptsOf({ id: ses(2), task_id: null }, { sessions: SESSIONS, next_cursor: null }), null, 'no task: no tries');
    assert.equal(attemptsOf({ id: ses(2), task_id: 'tsk_bad' }, { sessions: SESSIONS, next_cursor: null }), null, 'a malformed task id is no task');
    const got = attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: null });
    assert.deepEqual(got, { task_id: TASK, complete: true, attempts: [
        { n: 1, id: ses(1), state: 'ended', end_reason: 'host_lost', current: false },
        { n: 2, id: ses(3), state: 'ended', end_reason: 'idle', current: true },
        { n: 3, id: ses(5), state: 'running', end_reason: null, current: false },
    ] });
    assert.equal(attemptsOf(SESSIONS[2], { sessions: SESSIONS, next_cursor: 'more' }).complete, false, 'more pages: older tries may be missing');
    const alone = attemptsOf(SESSIONS[2], null);
    assert.equal(alone.complete, false); assert.deepEqual(alone.attempts.map((a) => a.id), [ses(3)], 'no list: this try alone, never a count');
});

test('a computer a task asked for shows every try at that task, with the person\'s own token', async (t) => {
    const run = fakeRun(); const s = await serve(run); t.after(s.close);
    const html = await (await fetch(`${s.base}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.deepEqual(run.calls.find((c) => c[0] === 'list'), ['list', 'person-a', LIST_QUERY]);
    assert.match(html, new RegExp(`<section class="timeline task-tries" data-task="${TASK}">`));
    assert.match(html, /<h2>Try 2 of 3<\/h2>/);
    assert.match(html, new RegExp(`<a href="/computers/${ses(1)}">Try 1</a><span class="status is-ended">ended</span><span class="muted">its machine went away</span>`));
    assert.match(html, /<strong>Try 2 · this one<\/strong>/);
    assert.match(html, new RegExp(`<a href="/computers/${ses(5)}">Try 3</a><span class="status is-running">running</span>`));
    assert.match(html, new RegExp(`<a class="button-secondary" href="https://openvibe.actor/tasks/${TASK}">Open the task</a>`));
    assert.doesNotMatch(html, new RegExp(ses(4)), 'another task\'s computer is not a try');
    assert.doesNotMatch(html, new RegExp(ses(2)), 'a computer no task asked for is not a try');
    assert.doesNotMatch(html, /older tries may be missing/);
});

test('when Run has more pages the page says older tries may be missing and counts nothing', async (t) => {
    const s = await serve(fakeRun({ nextCursor: 'next' })); t.after(s.close);
    const html = await (await fetch(`${s.base}/computers/${ses(3)}`, { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(html, /<h2>Tries at this task<\/h2>/);
    assert.doesNotMatch(html, /Try 2 of/);
    assert.match(html, /Only your newest 100 computers were searched, so older tries may be missing\./);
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
    const none = await (await fetch(`${s.base}/api/v1/computers/${ses(2)}/attempts`, { headers: { authorization: 'Bearer token-a' } })).json();
    assert.deepEqual(none, { task_id: null, complete: true, attempts: [] });
    const missing = await fetch(`${s.base}/api/v1/computers/${ses(9)}/attempts`, { headers: { authorization: 'Bearer token-a' } });
    assert.equal(missing.status, 404); assert.equal((await missing.json()).code, 'run.session.not_found');
    assert.ok(require('../public/openapi.json').paths['/computers/{id}/attempts'].get, 'the API document lists it');
});
