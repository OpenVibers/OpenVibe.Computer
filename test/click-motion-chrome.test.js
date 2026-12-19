'use strict';
// The production desk screen does not forward hover traffic. Even a backlog of pointer moves
// must not precede a click at the command API or replace the click's own coordinates.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const h = require('openvibe-shared/browser-harness');
const screen = fs.readFileSync(path.join(__dirname, '../public/js/computer-screen.js'));
const fixture = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>[data-live-img]{display:block;width:200px;height:200px}</style>' +
    '<main data-live data-id="desk" data-state="running"><div data-live-frame><img hidden data-live-img></div>' +
    '<p data-live-wait><span data-live-say></span></p><p data-live-note></p><form data-live-open></form>' +
    '<form data-live-type></form></main><script src="/screen.js"></script>';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAAAAACoWZBhAAAADElEQVR4nGNgoCcAAABuAAFIXXpjAAAAAElFTkSuQmCC','base64');

test('old desk pointer moves cannot queue ahead of a click', { skip: process.env.OV_SKIP_BROWSER === '1' || !h.findChrome() }, async () => {
    const commands = [];
    const server = http.createServer(async (req, res) => {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        const send = (type, data) => { res.writeHead(200, {'content-type':type}); res.end(data); };
        if (pathname === '/') return send('text/html', fixture);
        if (pathname === '/screen.js') return send('text/javascript', screen);
        if (pathname === '/api/v1/computers/desk/still') return send('image/png', png);
        if (pathname === '/api/v1/computers/desk') return send('application/json', '{"state":"running"}');
        if (pathname === '/api/v1/computers/desk/act' && req.method === 'POST') {
            const chunks = []; for await (const chunk of req) chunks.push(chunk);
            commands.push(JSON.parse(Buffer.concat(chunks)));
            return send('application/json', '{"result":"ack"}');
        }
        res.writeHead(404); res.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-motion-'));
    let browser;
    try {
        browser = await h.launch({tmpDir});
        for (const width of [390, 1280]) {
            const p = await h.openPage(browser, await browser.newContext(), {width, height:844});
            await p.goto('http://127.0.0.1:' + server.address().port + '/');
            const until = async expr => {
                for (const end = Date.now() + 6000; Date.now() < end;) {
                    if (await p.evaluate(expr)) return;
                    await new Promise(resolve => setTimeout(resolve, 30));
                }
                assert.fail('Timed out: ' + expr);
            };
            await until("document.querySelector('[data-live-img]').naturalWidth === 10");
            assert.equal(await p.evaluate('window.innerWidth'), width);
            commands.length = 0;
            await p.evaluate(`(() => {
                const i = document.querySelector('[data-live-img]'), r = i.getBoundingClientRect();
                const at = f => ({bubbles:true, clientX:r.left+r.width*f, clientY:r.top+r.height*f});
                for (let n=0;n<160;n++) {
                    i.dispatchEvent(new PointerEvent('pointermove', at(.8)));
                    i.dispatchEvent(new MouseEvent('mousemove', at(.8)));
                }
                i.dispatchEvent(new MouseEvent('click', at(.2)));
            })()`);
            await until("document.querySelector('[data-live-note]').textContent === 'Clicked.'");
            assert.deepEqual(commands, [{kind:'input', value:{action:'click', x:2, y:2, width:10, height:10}}]);
        }
    } finally {
        try { if (browser) await browser.close(); }
        finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(tmpDir, {recursive:true, force:true}); }
    }
});
