'use strict';
// The billing line follows Run while the page is open (plan 281): a desktop loaded while it was held says "Held up
// to 10¢"; once it ends and Billing settles it, the same page says "Charged 3¢ for 18 min" without a reload. A slow
// answer Run gave from before the end, arriving after the newer one, never turns it back into "Held" (or the stopped
// computer back into a starting one). Real Chrome, the real server and scripts, a fake Run; 390 and 1280 px, light and
// dark, no sideways scroll. Skipped without Chrome.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('session-billing-chrome: skipped (no Chrome)'); process.exit(0); }
const { createApp } = require('../server/app');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const user = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' };
const sso = { router: () => express.Router(), optionalAuth: () => (req, _res, next) => { req.user = user; next(); }, extractToken: () => 'person-a' };
const placement = { machine: 'dev_01J8Z4M2Q0R7T9YV3K6N8P1W2X', trust: 'first-party' };
const held = { state: 'held', hour_nano_usd: '100000000', hold_nano_usd: '100000000', charged_nano_usd: null, shortfall_nano_usd: null, settled_at: null };
const starting = (id) => ({ id, kind: 'desktop', state: 'starting', placement, usage: { desk_seconds: 0 }, billing: held });
const settled = (id) => ({ id, kind: 'desktop', state: 'ended', placement, usage: { desk_seconds: 1080 }, end: { reason: 'ended' },
    billing: { ...held, state: 'settled', charged_nano_usd: '30000000', shortfall_nano_usd: '0', settled_at: '2026-12-24T10:18:05Z' } });

// Per page: ask 1 renders the page; ask 2 (the script's first check) is slow and answers from before the end; ask 3
// (4 s later) answers at once with the settled charge; ask 2's old answer is let go only after ask 3's has arrived.
const asks = new Map();
let lateSent = 0;
const run = {
    list: async () => ({ sessions: [] }),
    get: async (_t, id) => {
        const a = asks.get(id) || { n: 0, newerSent: null };
        asks.set(id, a);
        a.n += 1;
        if (a.n === 1) return starting(id);
        if (a.n === 2) {
            await new Promise((r) => { a.newerSent = r; });
            await new Promise((r) => setTimeout(r, 300));
            lateSent += 1;
            return starting(id);
        }
        if (a.n === 3 && a.newerSent) setTimeout(a.newerSent, 50);
        return settled(id);
    },
    control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    still: async () => { throw Object.assign(new Error('no still'), { status: 404 }); },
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
const LINE = `document.querySelector('[data-live-billing]')`;
// The line's ink against what is painted behind it (the theme's own tokens, through the shared frame).
const CONTRAST = `(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3]));
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const e = ${LINE}; let bg = rgba(getComputedStyle(document.documentElement).backgroundColor);
  const chain = []; for (let n = e; n && n !== document.documentElement; n = n.parentElement) chain.unshift(n);
  for (const n of chain) bg = over(rgba(getComputedStyle(n).backgroundColor), bg);
  const fg = over(rgba(getComputedStyle(e).color), bg); const x = lum(fg), y = lum(bg);
  return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100;
})()`;

(async () => {
    const { app } = createApp({ config, sso, run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-billing-'));
    const browser = await h.launch({ tmpDir });
    let sent = 0;
    try {
        for (const [width, height, scheme] of [[390, 844, 'light'], [1280, 900, 'dark']]) {
            const id = `ses_${width}`;
            const p = await h.openPage(browser, await browser.newContext(), { width, height });
            await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
            await p.goto(`${base}/computers/${id}`, { maxMs: 8000 });
            assert.equal(await p.evaluate(`${LINE}.textContent`), 'Held up to 10¢ (10¢ an hour). You pay only for the minutes it runs.', `${width}: the hold shows while it starts`);
            assert.ok(await until(p, `${LINE}.textContent === 'Charged 3¢ for 18 min.' && !${LINE}.hidden`, 9000), `${width}: the charge shows once Billing settles it, without a reload`);
            for (const end = Date.now() + 3000; lateSent < sent + 1 && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
            assert.equal(lateSent, sent + 1, `${width}: the slow, older answer was sent`);
            sent = lateSent;
            await new Promise((r) => setTimeout(r, 600));
            assert.equal(await p.evaluate(`${LINE}.textContent`), 'Charged 3¢ for 18 min.', `${width}: an older answer arriving late never turns the charge back into a hold`);
            assert.equal(await p.evaluate(`document.querySelector('[data-live-state]').textContent`), 'ended', `${width}: nor the stopped computer back into a starting one`);
            assert.ok(await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `${width}: no sideways scroll`);
            const ratio = await p.evaluate(CONTRAST);
            assert.ok(ratio >= 4.5, `${width} ${scheme}: the line reads at ${ratio}:1 on the theme's background`);
        }
        console.log('session-billing-chrome: the hold, then the charge, follow Run without a reload; a late older answer never undoes it');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
