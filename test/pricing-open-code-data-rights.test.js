'use strict';
// Plan 336: the public price page shows the shared section with this repository's actual
// declared licence, actual guide and central data link. Everything uses synthetic local prices.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const express = require('express');
const { createApp } = require('../server/app');
const h = require('openvibe-shared/browser-harness');

const ROOT = path.join(__dirname, '..');
const SOURCE = 'https://github.com/OpenVibers/OpenVibe.Computer';
const RIGHTS = 'https://openvibe.network/my#accounts';
const LICENSE = require('../package.json').license;
const config = { port: 0, host: '127.0.0.1', baseUrl: 'https://computer.test', networkUrl: 'https://network.test', runUrl: 'http://127.0.0.1:1', charging: false };
const sso = {
    router: () => express.Router(),
    optionalAuth: () => (req, _res, next) => { if (req.headers.cookie === 'synthetic=yes') req.user = { sub: 'fixture', username: 'fixture', role: 'user' }; next(); },
    extractToken: () => null,
};
const noCalls = new Proxy({}, { get: () => () => { throw new Error('pricing must not call machine or session operations'); } });
async function serve(charging = false, rate = 100000000) {
    const { app } = createApp({ config: { ...config, charging }, sso, run: noCalls, machines: noCalls, prices: { hourNano: async () => rate } });
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
const get = (base, route, cookie) => new Promise((resolve, reject) => {
    http.get(base + route, { headers: cookie ? { cookie: 'synthetic=yes' } : {}, agent: false }, res => { let html = ''; res.setEncoding('utf8'); res.on('data', d => html += d); res.on('end', () => resolve({ html, status: res.statusCode, cache: res.headers['cache-control'] })); }).on('error', reject);
});
const text = s => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function section(html) {
    const start = html.indexOf('class="sc-own"');
    assert.ok(start >= 0, 'pricing includes the genuine Shared ownership section');
    const end = html.indexOf('</section>', start);
    return html.slice(start, end);
}
test('pricing explains Computer self-hosting, checked licence and data rights without changing price or auth', async () => {
    assert.equal(LICENSE, 'AGPL-3.0-only');
    assert.match(fs.readFileSync(path.join(ROOT,'CITATION.cff'),'utf8'), /^license: AGPL-3\.0-only$/m);
    assert.match(fs.readFileSync(path.join(ROOT,'README.md'),'utf8'), /^## Run locally$/m);
    const server = await serve();
    try {
        for (const cookie of [false, true]) {
            const { html, status, cache } = await get(server.base,'/pricing',cookie);
            assert.equal(status,200);
            assert.match(cache, cookie ? /private, no-store/ : /public, max-age=60/);
            const own = section(html), words = text(own);
            assert.match(html, /\/shared\/showcase\.css\?v=[a-z0-9]+/);
            assert.equal((own.match(/class="sc-own-i"/g)||[]).length,3);
            assert.match(words,/Run it yourself.*AGPL-3\.0-only licence/);
            assert.match(words,/What a plan pays for.*computer time on OpenVibe's machines.*Run and Network/);
            assert.match(words,/Your data.*Download a copy of your data, or delete your account/);
            for(const href of [SOURCE,SOURCE+'/blob/main/CITATION.cff#L11',SOURCE+'#run-locally',RIGHTS]) assert.ok(own.includes('href="'+href+'"'),href);
            assert.doesNotMatch(own,/blob\/main\/LICENSE/,'no link to a missing repository file');
            assert.match(text(html),/Free today; 10¢ an hour, charged by the minute once paying opens\./);
            assert.match(text(html),/The price when you joined is the most you will pay; a lower price reaches everyone\./);
            assert.ok(html.includes('href="https://billing.openvibe.network/prices"'),'existing public list');
        }
        const twins = await get(server.base,'/pricing.md');
        assert.equal(twins.status,200);
        assert.ok(twins.html.includes('10¢ an hour, charged by the minute once paying opens.'));
        const other = await get(server.base,'/templates');
        assert.ok(!other.html.includes('class="sc-own"')&&!other.html.includes('/shared/showcase.css?v='),'only pricing gets new section and stylesheet');
    } finally { await server.close(); }
    const charged = await serve(true);
    try { const {html}=await get(charged.base,'/pricing'); assert.match(text(html),/10¢ an hour, charged by the minute\./);assert.doesNotMatch(text(html),/free today/i);section(html); }
    finally { await charged.close(); }
});

test('pricing ownership section fits 390 and 1280 px in both themes, with four reachable links', async (t) => {
    if (process.env.OV_SKIP_BROWSER==='1'||!h.findChrome()) return t.skip('actual Chrome unavailable');
    const server = await serve(), browser = await h.launch({tmpDir:fs.mkdtempSync(path.join(os.tmpdir(),'computer-pricing-own-'))});
    try {
        for(const width of [390,1280]) for(const theme of ['light','dark']) {
            const p=await h.openPage(browser,await browser.newContext(),{width,height:900,block:['https://*']});
            await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
            await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('ov_theme',JSON.stringify({id:'${theme==='light'?'paper':'vibe'}',mode:'${theme}'}))}catch{}`});
            await p.goto(server.base+'/pricing',{maxMs:8000});
            await h.eventually(async()=>assert.equal(await p.evaluate("document.querySelectorAll('.sc-own-i').length"),3),{timeout:5000,every:50});
            const got=await p.evaluate(`(()=>{const own=document.querySelector('.sc-own'),a=[...own.querySelectorAll('a')],r=[...own.querySelectorAll('.sc-own-i')].map(x=>x.getBoundingClientRect());
                return {mode:document.documentElement.dataset.themeMode,links:a.map(x=>[x.textContent,x.getBoundingClientRect().width,x.getBoundingClientRect().height]),tops:new Set(r.map(x=>Math.round(x.top))).size,scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,
                card:getComputedStyle(own.querySelector('.sc-own-i')).backgroundColor,token:getComputedStyle(document.documentElement).getPropertyValue('--bg-secondary').trim(),p:getComputedStyle(own.querySelector('.sc-own-i p')).color,
                bounds:r.map(x=>[x.left,x.right])};})()`);
            assert.equal(got.mode,theme,JSON.stringify(got));
            assert.equal(got.scroll,got.client,'no document sideways scroll');
            assert.equal(got.tops,width===390?3:1);
            assert.ok(got.bounds.every(([l,r])=>l>=-1&&r<=got.client+1));
            assert.equal(got.links.length,4);
            assert.ok(got.links.every(([,w,h])=>w>=44&&h>=44),JSON.stringify(got.links));
            assert.ok(got.token&&got.card&&got.p,'actual themed colors');
            // Keyboard order and a physical touch/mouse hit; do not navigate to the external links.
            await p.evaluate("document.querySelector('.sc-own a').focus();document.querySelector('.sc-own').addEventListener('click',e=>{const a=e.target.closest('a');if(a){e.preventDefault();window.__picked=a.href}})");
            for(const name of ['Source code','Licence','How to host it','Download or delete']) {
                assert.equal(await p.evaluate('document.activeElement.textContent'),name);
                if(name!=='Download or delete') for(const type of ['keyDown','keyUp']) await p.send('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
            }
            const at=await p.evaluate(`(()=>{const a=document.querySelector('.sc-own a');a.scrollIntoView({block:'center'});const r=a.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:a.contains(document.elementFromPoint(x,y))}})()`);
            assert.ok(at.hit,'link physically reachable');
            const {x,y}=at;
            if(width===390){await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
            else for(const type of ['mousePressed','mouseReleased']) await p.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
            await h.eventually(async()=>assert.equal(await p.evaluate('window.__picked'),SOURCE),{timeout:3000,every:50});
            console.log(`pricing ownership: ${width} ${theme}, ${got.tops} rows, four 44px links, 0 overflow, keyboard and ${width===390?'touch':'mouse'}; card ${got.card}`);
            await p.close();
        }
    } finally { await browser.close(); await server.close(); }
});
