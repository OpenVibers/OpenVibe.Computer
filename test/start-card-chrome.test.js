'use strict';
// The start card fits a 320 px phone (Codex's UI note #50, 12-08): the template select and Where it runs grew to their
// longest option, ran past the Quick tasks card and the page scrolled sideways. Real Chrome, the real computer.css and
// the card the server draws: no sideways scroll, every field inside its card. Skipped without Chrome.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('start-card-chrome: skipped (no Chrome)'); process.exit(0); }

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'computer.css'), 'utf8');
// The card as the home page draws it for a signed-in person with two machines (long option words on purpose).
const card = `<article class="kind-card kind-card--ready"><span class="eyebrow">QUICK TASKS</span><h3>Browser</h3><p>A private browser for a task.</p>
<form method="post" action="/start"><input type="hidden" name="kind" value="browser">
<fieldset class="pick pick--chips"><legend>Start from template</legend><label class="pick-row"><input class="pick-in" type="radio" name="template" value="browser" checked><span class="pick-body"><b>Browser</b></span></label><label class="pick-row"><input class="pick-in" type="radio" name="template" value="throwaway"><span class="pick-body"><b>Throwaway</b></span></label><label class="pick-row is-off"><input class="pick-in" type="radio" name="template" value="kept-browser" disabled><span class="pick-body"><b>Kept browser</b><small>not available yet</small></span></label></fieldset>
<fieldset class="pick"><legend>Where it runs</legend><label class="pick-row"><input class="pick-in" type="radio" name="where" value="openvibe" required><span class="pick-body"><b>OpenVibe's machines</b><small>free today, 10¢ an hour later</small></span></label><label class="pick-row"><input class="pick-in" type="radio" name="where" value="dev_1"><span class="pick-body"><b>The studio workstation upstairs</b><small>free</small></span></label></fieldset>
<button class="button-primary" type="submit">Start a browser</button></form></article>`;
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title><link rel="stylesheet" href="/c.css"></head>
<body><main class="computer-page"><section id="start"><div class="kind-grid">${card}</div></section></main></body></html>`;
const server = http.createServer((req, res) => {
    if (req.url === '/c.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(page);
});

(async () => {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-card-'));
    const browser = await h.launch({ tmpDir });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 320, height: 640 });
        await p.goto(`http://127.0.0.1:${server.address().port}/`, { maxMs: 6000 });
        const m = await p.evaluate(`(() => {
            const c = document.querySelector('.kind-card').getBoundingClientRect();
            return { doc: document.documentElement.scrollWidth, card: [c.left, c.right],
                fields: [...document.querySelectorAll('.kind-card .pick-body, .kind-card button')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 40) || e.tagName, r.left, r.right]; }),
                // Every word of every choice shows: nothing cut with an ellipsis (UI note #474, 12-11).
                cut: [...document.querySelectorAll('.kind-card .pick-body b, .kind-card .pick-body small')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
                rows: [...document.querySelectorAll('.kind-card .pick-body')].map((e) => e.getBoundingClientRect().height),
                selects: document.querySelectorAll('.kind-card select').length };
        })()`);
        assert.equal(m.selects, 0, 'no native select');
        assert.deepEqual(m.cut, [], 'every choice shows whole');
        assert.ok(m.rows.every((hgt) => hgt >= 44), `every choice is a 44 px target (${m.rows.map(Math.round)})`);
        assert.equal(await p.evaluate(`document.querySelector('.kind-card form').checkValidity()`), false, 'an unselected machine blocks submission');
        // A tap on a row picks it.
        await p.evaluate(`document.querySelector('input[name=where][value=dev_1]').closest('label').click()`);
        assert.equal(await p.evaluate(`document.querySelector('input[name=where]:checked').value`), 'dev_1', 'a tap on the row picks it');
        assert.equal(await p.evaluate(`document.querySelector('.kind-card form').checkValidity()`), true, 'an explicit host choice permits submission');
        assert.ok(m.doc <= 320, `no sideways scroll at 320 px (page ${m.doc} px)`);
        for (const [name, left, right] of m.fields) assert.ok(left >= m.card[0] - 1 && right <= m.card[1] + 1, `${name} sits inside its card (${Math.round(left)}-${Math.round(right)} in ${Math.round(m.card[0])}-${Math.round(m.card[1])})`);
        console.log('start-card-chrome: at 320 px every field sits inside the start card and the page does not scroll sideways');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
