'use strict';
// A whole desktop's page in real Chrome (owner, 2026-12-28): it offers keys where a browser has its address bar, sends
// them as an input key command, and sends no browser command at all (Run answers those 422 run.session.kind_mismatch).
// 390 px light and 1280 px dark, every control at least 44 px tall, no sideways scroll. The real server and screen
// script, a fake Run that refuses a browser command on a desktop as Run does. Skipped without Chrome.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('whole-desktop-chrome: skipped (no Chrome)'); process.exit(0); }
const { createApp } = require('../server/app');
const { RunError } = require('../server/run-client');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' };
const sso = { router: () => express.Router(), optionalAuth: () => (req, _res, next) => { req.user = user; next(); }, extractToken: () => 'person-a' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAAAAACoWZBhAAAADElEQVR4nGNgoCcAAABuAAFIXXpjAAAAAElFTkSuQmCC', 'base64');
const desktop = (id) => ({ id, kind: 'desktop', state: 'running', placement: { machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X', trust: 'user-owned' }, usage: { desk_seconds: 4 } });
const sent = [];
const run = {
    list: async () => ({ sessions: [] }),
    get: async (_t, id) => desktop(id),
    control: async () => ({ lease: { holder: { kind: 'person', subject: 'usr_a' }, seq: 1 } }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    still: async () => ({ type: 'image/png', bytes: png, frame: null }),
    command: async (_t, id, cmd) => {
        sent.push(cmd);
        if (cmd.kind === 'browser') throw new RunError(422, { code: 'run.session.kind_mismatch', detail: 'a desktop is used with screen and input: its browser is a window on it' });
        return { session_id: id, id: 'c-1', result: 'ack', code: null, reason: null, data: null, state: 'running' };
    },
};
const until = async (p, expr, ms) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) { last = await p.evaluate(expr); if (last) return last; await new Promise((r) => setTimeout(r, 100)); }
    return last;
};
// The live area's controls that are shorter than 44 px, by what they say.
const SHORT = `[...document.querySelectorAll('[data-live] button, [data-live] input, .mode-panel button')].filter((e) => e.getBoundingClientRect().height < 44).map((e) => (e.textContent || e.placeholder || e.getAttribute('aria-label')).trim() + ' ' + Math.round(e.getBoundingClientRect().height))`;

(async () => {
    const { app } = createApp({ config, sso, run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-desktop-'));
    const browser = await h.launch({ tmpDir });
    try {
        for (const [width, height, scheme] of [[390, 844, 'light'], [1280, 900, 'dark']]) {
            const p = await h.openPage(browser, await browser.newContext(), { width, height });
            await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
            await p.goto(`${base}/computers/ses_${width}`, { maxMs: 8000 });
            assert.equal(await p.evaluate(`document.querySelector('h1').textContent`), 'Desktop computer');
            assert.ok(await until(p, `!document.querySelector('[data-live-img]').hidden`, 6000), `${width}: the desktop's picture shows`);
            assert.equal(await p.evaluate(`!!document.querySelector('[data-live-open], [data-back]')`), false, `${width}: no address bar and no browser Back`);
            sent.length = 0;
            await p.evaluate(`(() => { const f = document.querySelector('[data-live-chord]'); f.elements.keys.value = ' ctrl + alt + t '; f.requestSubmit(); })()`);
            assert.ok(await until(p, `document.querySelector('[data-live-note]').textContent === 'Pressed ctrl+alt+t.'`, 5000), `${width}: the keys were pressed`);
            assert.deepEqual(sent, [{ kind: 'input', value: { action: 'key', keys: 'ctrl+alt+t' } }], `${width}: as one input key command`);
            assert.equal(await p.evaluate(`document.querySelector('[data-live-chord]').elements.keys.value`), '', `${width}: the box is empty for the next keys`);
            await p.evaluate(`document.querySelector('[data-key="Return"]').click()`);
            assert.ok(await until(p, `document.querySelector('[data-live-note]').textContent === 'Pressed Enter.'`, 5000), `${width}: Enter works as with a browser`);
            assert.ok(sent.every((c) => c.kind !== 'browser'), `${width}: no browser command was sent`);
            if (width === 390) { const short = await p.evaluate(SHORT); assert.deepEqual(short, [], '390: every control is at least 44 px tall: ' + JSON.stringify(short)); }
            assert.ok(await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `${width} ${scheme}: no sideways scroll`);
        }
        console.log('whole-desktop-chrome: a desktop takes keys in place of an address bar, at 390 and 1280, light and dark');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
