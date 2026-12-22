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
const rows = `[...document.querySelectorAll('[data-tries-list] li')].map((li) => li.textContent)`;

test('the tries at a task follow Run on an open page, and say so when they cannot', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome() }, async () => {
    const { app } = createApp({ config, sso, run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-tries-'));
    const browser = await h.launch({ tmpDir });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844 });
        await p.goto(`http://127.0.0.1:${server.address().port}/computers/${ses(2)}`, { maxMs: 8000 });
        assert.equal(await p.evaluate(`document.querySelector('[data-tries-heading]').textContent`), 'Try 2 of 2');
        assert.deepEqual(await p.evaluate(rows), ['Try 1endedits machine went away', 'Try 2 · this onerunning']);
        moved = true;
        // The screen script finds this computer ended on its own next check and tells the tries; nothing is reloaded.
        await h.eventually(async () => assert.equal(await p.evaluate(`document.querySelector('[data-tries-heading]').textContent`), 'Try 2 of 3'), { timeout: 10000, every: 100 });
        assert.equal(await p.evaluate(`document.querySelector('[data-live-state]').textContent`), 'ended', 'the header and the tries agree');
        assert.deepEqual(await p.evaluate(rows), ['Try 1endedits machine went away', 'Try 2 · this oneendedstopped after no use', 'Try 3running']);
        assert.equal(await p.evaluate(`document.querySelector('[data-tries-list] li:last-child a').getAttribute('href')`), `/computers/${ses(3)}`);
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
