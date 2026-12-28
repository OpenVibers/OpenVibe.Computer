'use strict';
// Plan item 170 (12-13 checks): the live screen showed a white box for a desk that had loaded nothing, and drew every
// still again though the desk had not changed. Real Chrome, the real server, run-client and screen script, a fake Run
// that sends X-OV-Frame-Seq and X-OV-Frame-Blank: a blank desk says "Nothing has loaded on the desk yet", a picture
// whose seq is on screen is not drawn again, a still without the headers (an older Run, the curtain) is always drawn,
// and a still that comes after the desk stopped is dropped. At 390 and 1280 px, in a dark and a light theme.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const { createApp } = require('../server/app');
const { createRunClient, RunError } = require('../server/run-client');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://run.test', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
const person = { sub: '7', subject_id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' };
const sso = { router: () => express.Router(), optionalAuth: () => (req, _res, next) => { req.user = person; next(); }, requireAuth: () => (req, _res, next) => { req.user = person; next(); }, extractToken: () => 'person-a' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
// A different picture, two pixels wide, so the screen's naturalWidth says which one is drawn.
const WIDE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=', 'base64');
const BLANK = 'Nothing has loaded on the desk yet.';

// Each page has its own desk: what its still answers, how many stills it was asked, and whether it still runs.
const desks = new Map();
const desk = (id) => { if (!desks.has(id)) desks.set(id, { headers: {}, body: PNG, asked: 0, delay: 0, ended: false }); return desks.get(id); };
const still = createRunClient({ baseUrl: 'https://run.test', fetchImpl: async (url) => {
    const d = desk(decodeURIComponent(url.split('/sessions/')[1].split('/')[0]));
    d.asked += 1;
    const headers = { 'content-type': 'image/png', ...d.headers };
    if (d.delay) await new Promise((r) => setTimeout(r, d.delay));
    return new Response(d.body, { headers });
} }).still;
const run = {
    get: async (_t, id) => ({ id, kind: 'browser', state: desk(id).ended ? 'ended' : 'running', usage: { desk_seconds: 1 } }),
    control: async () => ({ lease: null }), timeline: async () => ({ actions: [] }), snapshot: async () => ({}),
    still,
    command: async (_t, id) => { if (desk(id).ended) throw new RunError(409, { code: 'run.session.not_running', title: 'Not running' }); return { result: 'ack' }; },
};

// Counts each picture swapped onto the screen (a new <img> from a blob: address), from before the page's own script.
const COUNT = `window.__draws = 0; new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeName === 'IMG' && String(n.src).startsWith('blob:')) window.__draws += 1; }))).observe(document, { childList: true, subtree: true });`;
const SCREEN = `(() => {
    const img = document.querySelector('[data-live-img]'), wait = document.querySelector('[data-live-wait]');
    const say = document.querySelector('[data-live-say]'), r = say.getBoundingClientRect();
    const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const a = lum(rgb(getComputedStyle(say).color)), b = lum(rgb(getComputedStyle(document.querySelector('[data-live-frame]')).backgroundColor));
    return { draws: window.__draws, imgHidden: img.hidden, width: img.naturalWidth, waitShown: !wait.hidden && r.width > 0 && r.height > 0,
        say: say.textContent, inside: r.left >= 0 && r.right <= innerWidth, sideways: document.documentElement.scrollWidth > innerWidth,
        contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), bg: getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim() };
})()`;

async function open(browser, base, { id, width, theme }) {
    const p = await h.openPage(browser, await browser.newContext(), { width, height: 844 });
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: COUNT });
    // The person's theme as Shared's theme-loader reads it before the first paint (the ov_theme_id cookie).
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { document.cookie = 'ov_theme_id=${theme}; path=/'; } catch (e) {}` });
    await p.goto(`${base}/computers/${id}`, { maxMs: 8000 });
    const screen = () => p.evaluate(SCREEN);
    const until = (fn, ms = 6000) => h.eventually(async () => { const s = await screen(); assert.ok(fn(s), JSON.stringify(s)); return s; }, { timeout: ms, every: 50 });
    // Wait until the screen has asked Run for n more stills than now (each one a second apart).
    const polls = async (n) => { const from = desk(id).asked; await h.eventually(async () => assert.ok(desk(id).asked >= from + n), { timeout: 1500 * n + 2000 }); await new Promise((r) => setTimeout(r, 150)); };
    return { p, screen, until, polls, label: `${width} ${theme}` };
}

test('the live screen draws only new frames and says when the desk is blank', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome(), timeout: 60000 }, async () => {
    const server = http.createServer(createApp({ config, sso, run }).app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-frames-'));
    const browser = await h.launch({ tmpDir });
    try {
        const looks = [[390, 'vibe'], [390, 'cloud'], [1280, 'vibe'], [1280, 'cloud']].map(([width, theme], i) => ({ id: `ses_f${i}`, width, theme }));
        for (const l of looks) desk(l.id).headers = { 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'true' };
        const bgs = new Set();
        await Promise.all(looks.map(async (l) => {
            const s = await open(browser, base, l);
            const d = desk(l.id);
            // A white first picture: the words show instead, the picture is kept for its size.
            let now = await s.until((x) => x.say === BLANK && x.waitShown && x.imgHidden && x.width === 1);
            assert.equal(now.draws, 1, `${s.label}: one picture drawn`);
            assert.equal(now.inside, true, `${s.label}: the words fit`); assert.equal(now.sideways, false, `${s.label}: no sideways scroll`);
            assert.ok(now.contrast >= 4.5, `${s.label}: the words read at ${now.contrast}:1`);
            bgs.add(`${l.width}:${now.bg}`);
            // The same seq again: not drawn again, and the words stay.
            await s.polls(2);
            now = await s.screen();
            assert.equal(now.draws, 1, `${s.label}: the same picture is not drawn again`); assert.equal(now.say, BLANK);
            // Real content: drawn, and the words go.
            d.headers = { 'x-ov-frame-seq': '2', 'x-ov-frame-blank': 'false' };
            now = await s.until((x) => !x.imgHidden && !x.waitShown);
            assert.equal(now.draws, 2, `${s.label}: a new seq is drawn once`);
            await s.polls(2);
            assert.equal((await s.screen()).draws, 2, `${s.label}: and not again`);
            // A still that says nothing (Run before item 170, the curtain): drawn each time, and seq 2 after it is new.
            d.headers = {};
            await s.until((x) => x.draws >= 4);
            d.headers = { 'x-ov-frame-seq': '2', 'x-ov-frame-blank': 'false' };
            await s.polls(1);
            const drawn = (await s.screen()).draws;
            await s.polls(2);
            assert.equal((await s.screen()).draws, drawn, `${s.label}: seq 2 drawn once after the picture without one, then skipped`);
            assert.equal((await s.screen()).sideways, false);
            await s.p.close();
        }));
        assert.equal(bgs.size, 4, `the dark and the light theme both applied: ${[...bgs]}`);

        // Late: a still that comes after the desk stopped does not cover "This computer has stopped".
        const d = desk('ses_late');
        d.headers = { 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'false' };
        const late = await open(browser, base, { id: 'ses_late', width: 390, theme: 'vibe' });
        await late.until((x) => !x.imgHidden && x.draws === 1);
        d.delay = 2500;
        d.headers = { 'x-ov-frame-seq': '2', 'x-ov-frame-blank': 'false' };
        await late.polls(1);
        d.ended = true;
        await late.p.evaluate(`(() => { const f = document.querySelector('[data-live-open]'); f.elements.url.value = 'example.org'; f.requestSubmit(); })()`);
        await late.until((x) => x.say === 'This computer has stopped.' && x.waitShown && x.imgHidden);
        await new Promise((r) => setTimeout(r, 3000));
        const after = await late.screen();
        assert.equal(after.draws, 1, 'the late picture is not drawn'); assert.equal(after.say, 'This computer has stopped.'); assert.equal(after.imgHidden, true);
    } finally {
        try { await browser.close(); }
        finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(tmpDir, { recursive: true, force: true }); }
    }
});

// A desk's count starts again when its Link restarts, the desk is dropped from the Link's memory (32 desks) or the
// session moves to another machine: the same seq then names a different picture, and must be drawn.
test('a desk whose count started again is drawn, though the seq is the one on screen', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome(), timeout: 60000 }, async () => {
    const server = http.createServer(createApp({ config, sso, run }).app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-frames-'));
    const browser = await h.launch({ tmpDir });
    try {
        // A white first picture, then the Link restarts while the page loads: its first picture is seq 1 again.
        const a = desk('ses_reset_blank');
        a.headers = { 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'true' };
        const blank = await open(browser, base, { id: 'ses_reset_blank', width: 390, theme: 'vibe' });
        await blank.until((x) => x.say === BLANK && x.imgHidden && x.draws === 1);
        a.body = WIDE; a.headers = { 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'false' };
        const loaded = await blank.until((x) => !x.imgHidden && !x.waitShown && x.width === 2);
        assert.equal(loaded.draws, 2, 'the new picture is drawn once');
        await blank.polls(2);
        assert.equal((await blank.screen()).draws, 2, 'and the same seq and picture is still not drawn again');
        // Real content at seq 1, then the session moves and the new desk's seq 1 is another page.
        const b = desk('ses_reset_content');
        b.headers = { 'x-ov-frame-seq': '1', 'x-ov-frame-blank': 'false' };
        const moved = await open(browser, base, { id: 'ses_reset_content', width: 1280, theme: 'cloud' });
        await moved.until((x) => !x.imgHidden && x.width === 1 && x.draws === 1);
        b.body = WIDE;
        const now = await moved.until((x) => !x.imgHidden && x.width === 2);
        assert.equal(now.draws, 2, 'the other page at the same seq is drawn once');
    } finally {
        try { await browser.close(); }
        finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(tmpDir, { recursive: true, force: true }); }
    }
});
