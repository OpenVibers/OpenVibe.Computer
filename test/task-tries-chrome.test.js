'use strict';
// The tries at one task stay current on an open computer page (plan 283, review of #295): the section was drawn once, so
// when this try ended and the task started another, the page still said "Try 2 of 2" and "running" beside a header that
// said "ended". Real Chrome, the real server and scripts, a fake Run that moves on after the page is drawn.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const { createApp } = require('../server/app');

const TASK = `tsk_01JF${'A'.repeat(22)}`;
const ses = (n) => `ses_01JF${String(n).padStart(22, '0')}`;
const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', actorUrl: 'https://openvibe.actor', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
    requireAuth: () => (req, _res, next) => { req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
    extractToken: () => 'person-a',
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const first = { id: ses(1), kind: 'browser', state: 'ended', task_id: TASK, end: { reason: 'host_lost', detail: null } };
// When the page is drawn: this try (2) runs. After: it stopped for no use, and the task started a third.
const before = { id: ses(2), kind: 'browser', state: 'running', task_id: TASK, end: null, usage: { desk_seconds: 5 } };
const after = { ...before, state: 'ended', end_reason: 'idle', end: { reason: 'idle', detail: null } };
const third = { id: ses(3), kind: 'browser', state: 'running', task_id: TASK, end: null };
let moved = false;
let listFails = false;
const run = {
    get: async (_t, id) => (id === ses(2) ? (moved ? after : before) : third),
    list: async () => {
        if (listFails) throw Object.assign(new Error('Run is not answering'), { status: 503 });
        return { sessions: moved ? [third, after, first] : [before, first], next_cursor: null };
    },
    control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }),
    snapshot: async () => ({ message: 'Snapshots are not available on this machine.' }),
    still: async () => ({ type: 'image/png', bytes: PNG }),
};
const rows = `[...document.querySelectorAll('.task-tries ol li')].map((li) => li.textContent)`;

test('the tries at a task follow Run on an open page, and say so when they cannot', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome() }, async () => {
    const { app } = createApp({ config, sso, run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-tries-'));
    const browser = await h.launch({ tmpDir });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844 });
        await p.goto(`http://127.0.0.1:${server.address().port}/computers/${ses(2)}`, { maxMs: 8000 });
        assert.equal(await p.evaluate(`document.querySelector('.task-tries h2').textContent`), 'Try 2 of 2');
        assert.deepEqual(await p.evaluate(rows), ['Try 1endedits machine went away', 'Try 2 · this onerunning']);
        moved = true;
        // The screen script finds this computer ended on its own next check and tells the tries; nothing is reloaded.
        await h.eventually(async () => assert.equal(await p.evaluate(`document.querySelector('.task-tries h2').textContent`), 'Try 2 of 3'), { timeout: 10000, every: 100 });
        assert.equal(await p.evaluate(`document.querySelector('[data-live-state]').textContent`), 'ended', 'the header and the tries agree');
        assert.deepEqual(await p.evaluate(rows), ['Try 1endedits machine went away', 'Try 2 · this oneendedstopped after no use', 'Try 3running']);
        assert.equal(await p.evaluate(`document.querySelector('.task-tries ol li:last-child a').getAttribute('href')`), `/computers/${ses(3)}`);
        assert.equal(await p.evaluate(`document.querySelector('[data-tries-note]').hidden`), true);
        // When the tries cannot be read again, the list stays and says it may be out of date, never that it is current.
        listFails = true;
        await p.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
        await h.eventually(async () => assert.equal(await p.evaluate(`document.querySelector('[data-tries-note]').hidden`), false), { timeout: 6000, every: 100 });
        assert.equal(await p.evaluate(`document.querySelector('[data-tries-note]').textContent`), 'The tries could not be refreshed just now, so this list may be out of date.');
        assert.equal(await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, '390: no sideways scroll');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// A page for this try (2, running) on the real server and scripts in real Chrome, with Run's list as the test gives it.
async function opened(list, body) {
    const live = { ...run, get: async (_t, id) => (id === ses(2) ? (live.ended ? after : before) : third), list };
    const { app } = createApp({ config, sso, run: live });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-tries-'));
    const browser = await h.launch({ tmpDir });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844 });
        await p.goto(`http://127.0.0.1:${server.address().port}/computers/${ses(2)}`, { maxMs: 8000 });
        await body(p, live);
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}
const mineState = `document.querySelector('.task-tries [data-current] [data-try-state]').textContent`;
const note = `document.querySelector('[data-tries-note]')`;

// Review of #295 (terminal-state authority): an /attempts answer read before this computer ended, still in flight when the
// page learnt it had, brought "running" back beside an "ended" header, and kept it when the next answer failed.
test('an answer read before this try ended cannot bring back running', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome() }, async () => {
    let fails = false, held = null, asked = 0;
    await opened(async function list() {
        asked += 1;
        if (fails) throw Object.assign(new Error('Run is not answering'), { status: 503 });
        const page = { sessions: [before, first], next_cursor: null };
        if (!held) return page;
        const gate = held; held = null;
        return gate.then(() => page);
    }, async (p, live) => {
        assert.equal(await p.evaluate(mineState), 'running');
        // A refresh starts while this try still runs; Run's list holds its answer.
        let release; held = new Promise((r) => { release = r; });
        const before0 = asked;
        await p.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
        await h.eventually(async () => assert.ok(asked > before0, 'the refresh reached Run'), { timeout: 5000, every: 50 });
        // Then it ends, the page is told so (as the screen script tells it), and Run stops answering lists.
        live.ended = true; fails = true;
        await p.evaluate(`document.dispatchEvent(new CustomEvent('ov:computer-state', { detail: { state: 'ended' } }))`);
        assert.equal(await p.evaluate(mineState), 'ended');
        release();
        await h.eventually(async () => assert.equal(await p.evaluate(`${note}.textContent`), 'The tries could not be refreshed just now, so this list may be out of date.'), { timeout: 8000, every: 100 });
        assert.equal(await p.evaluate(mineState), 'ended', 'the answer read before it ended does not bring back running');
    });
});

// Review of #295: when Run's list answered something that is not a list, the page first said so, but the refreshed note
// said the newest 100 computers were searched, though none was.
test('a list Run could not give is never called searched after a refresh', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome() }, async () => {
    await opened(async () => ({}), async (p) => {
        assert.equal(await p.evaluate(`${note}.textContent`), 'Your other computers could not be read just now, so only this try is shown.');
        // Mark the row drawn at load; the refresh replaces it, and then the note is the refreshed one.
        await p.evaluate(`document.querySelector('.task-tries ol li').setAttribute('data-drawn-at-load', '')`);
        await p.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
        await h.eventually(async () => assert.equal(await p.evaluate(`document.querySelectorAll('.task-tries ol li[data-drawn-at-load]').length`), 0, 'the refresh redrew the tries'), { timeout: 6000, every: 100 });
        assert.deepEqual(await p.evaluate(rows), ['This tryrunning'], 'only this try is known');
        assert.equal(await p.evaluate(`${note}.hidden`), false);
        assert.equal(await p.evaluate(`${note}.textContent`), 'Your other computers could not be read just now, so only this try is shown.');
    });
});
