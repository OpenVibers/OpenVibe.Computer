'use strict';
// The session page keeps its header current (12-13, Codex on ov-node-01): the page loaded in the instant before the desk
// started and said "starting", 0 seconds used and "No commands recorded yet" for the whole session, though the desk ran
// and opened the page it was sent to. Real Chrome, the real server and screen script, a fake Run: the state, the
// seconds used and the activity list follow Run's answers without a reload. Skipped without Chrome.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('live-header-chrome: skipped (no Chrome)'); process.exit(0); }
const { createApp } = require('../server/app');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
    requireAuth: () => (req, _res, next) => { req.user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' }; next(); },
    extractToken: () => 'person-a',
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let gets = 0;
let currentControl = { lease: null };
const sent = [];
const run = {
    list: async () => ({ sessions: [] }),
    // The page's own render sees the desk still starting; every later ask sees it running, with time used.
    get: async (_t, id) => (++gets === 1
        ? { id, kind: 'browser', state: 'starting', usage: { desk_seconds: 0 } }
        : { id, kind: 'browser', state: 'running', usage: { desk_seconds: 42 }, placement: { machine: 'dev_node' } }),
    control: async () => currentControl,
    timeline: async () => ({ actions: sent.map((c, i) => ({ kind: c.kind, action: c.value.action, actor: c.actor || { kind: 'person' }, result: 'ack', at: `2026-12-13T10:08:4${i}Z` })) }),
    snapshot: async () => ({ message: 'Snapshots are not available on this machine.' }),
    still: async () => ({ type: 'image/png', bytes: PNG }),
    command: async (_t, _id, c) => { sent.push(c); return { result: 'ack' }; },
};
const until = async (p, expr, ms) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
        last = await p.evaluate(expr);
        if (last) return last;
        await new Promise((r) => setTimeout(r, 100));
    }
    return last;
};

(async () => {
    const { app } = createApp({ config, sso, run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-live-'));
    const browser = await h.launch({ tmpDir });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844 });
        await p.goto(`http://127.0.0.1:${server.address().port}/computers/ses_live`, { maxMs: 8000 });
        assert.ok(await until(p, `document.querySelector('[data-live-state]').textContent === 'running'`, 8000), 'the header says running once Run does');
        assert.equal(await p.evaluate(`document.querySelector('[data-live-used]').textContent`), '42', 'the seconds used follow Run');
        assert.equal(await p.evaluate(`document.querySelector('[data-live-machine]').textContent`), 'dev_node');
        assert.equal(await p.evaluate(`document.querySelector('[data-live-timeline]').hidden`), true, 'no commands yet: the empty words show');
        await p.evaluate(`(() => { const f = document.querySelector('[data-live-open]'); f.elements.url.value = 'example.org'; f.requestSubmit(); })()`);
        assert.ok(await until(p, `(() => { const l = document.querySelector('[data-live-timeline]'); return !l.hidden && l.textContent.includes('open') && l.textContent.includes('person · ack'); })()`, 6000),
            'the command shows in the activity list without a reload');
        assert.equal(await p.evaluate(`document.querySelector('[data-live-timeline-empty]').hidden`), true);
        assert.deepEqual(sent.map((c) => [c.kind, c.value.action, c.value.url]), [['browser', 'open', 'https://example.org']]);
        // No clicks, no state change. Another controller takes the lease and works in the same session.
        currentControl = { lease: { seq: 7, holder: { kind: 'ai', subject: 'svc:actor' }, expires_ms: Date.now() + 60000 } };
        sent.push({ kind: 'browser', value: { action: 'back' }, actor: { kind: 'ai', subject: 'svc:actor' } });
        const hasActor = `(() => {const h=document.querySelector('[data-control-holder]');return h.textContent === 'AI · svc:actor' && /^agent-[0-3]$/.test(h.dataset.tone) && getComputedStyle(h,'::before').display === 'inline-block' && document.querySelector('[data-live-timeline]').textContent.includes('backai · ack')})()`;
        assert.ok(await until(p, hasActor, 10000), '390: unseen agent activity and holder update without a local action');
        assert.equal(await p.evaluate('window.innerWidth'), 390);
        const desktop = await h.openPage(browser, await browser.newContext(), { width: 1280, height: 900 });
        await desktop.goto(`http://127.0.0.1:${server.address().port}/computers/ses_live`, { maxMs: 8000 });
        assert.ok(await desktop.evaluate(hasActor), '1280: first render shows latest controller and activity');
        currentControl = { lease: { seq: 8, holder: { kind: 'nobody', subject: null } } };
        assert.ok(await until(desktop, `document.querySelector('[data-control-holder]').textContent === 'Controls are free'`, 10000), 'handoff clears the previous name without reload');
        assert.equal(await desktop.evaluate('window.innerWidth'), 1280);
        console.log('live-header-chrome: the header, seconds used and activity list follow Run without a reload');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
