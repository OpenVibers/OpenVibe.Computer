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
<label for="template-browser">Start from template</label><select id="template-browser" name="template"><option value="browser">Browser</option><option value="throwaway">Throwaway</option><option value="kept-browser" disabled>Kept browser · not available on this machine</option></select>
<label for="where-browser">Where it runs</label><select id="where-browser" name="where"><option value="openvibe">OpenVibe's machines · 10¢ an hour</option><option value="dev_1">The studio workstation upstairs · free</option></select>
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
                fields: [...document.querySelectorAll('.kind-card select, .kind-card button')].map((e) => { const r = e.getBoundingClientRect(); return [e.name || e.tagName, r.left, r.right]; }) };
        })()`);
        assert.ok(m.doc <= 320, `no sideways scroll at 320 px (page ${m.doc} px)`);
        for (const [name, left, right] of m.fields) assert.ok(left >= m.card[0] - 1 && right <= m.card[1] + 1, `${name} sits inside its card (${Math.round(left)}-${Math.round(right)} in ${Math.round(m.card[0])}-${Math.round(m.card[1])})`);
        console.log('start-card-chrome: at 320 px every field sits inside the start card and the page does not scroll sideways');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
