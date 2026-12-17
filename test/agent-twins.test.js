'use strict';
// What a crawler or an agent reads here: every page in the sitemap has a Markdown version, robots.txt welcomes AI by name and keeps sign-in out,
// and agent.json is still this site's own.
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');

(async () => {
    const made = await createApp();
    const server = (made.app || made).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const get = async (path, headers = {}) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers, redirect: 'manual' }); return { status: r.status, type: r.headers.get('content-type') || '', text: await r.text() }; };
    try {
        const pages = [...(await get('/sitemap.xml')).text.matchAll(/<loc>https:\/\/openvibe\.computer([^<]*)<\/loc>/g)].map((m) => m[1] || '/');
        assert.ok(pages.length >= 4, pages.join(' '));
        for (const page of pages) {
            assert.match((await get(page, { accept: 'text/html' })).type, /^text\/html/, page);
            const twin = await get(page === '/' ? '/index.md' : `${page}.md`);
            assert.equal(twin.status, 200, page); assert.match(twin.type, /^text\/markdown/, page); assert.ok(twin.text.length > 200, page);
        }
        assert.equal((await get('/no-such-page.md')).status, 404);
        const robots = (await get('/robots.txt')).text;
        for (const line of ['User-agent: GPTBot', 'Disallow: /auth/', 'Disallow: /api/', 'Sitemap: https://openvibe.computer/sitemap.xml']) assert.ok(robots.includes(line), line);
        assert.ok(!/^Disallow: \/$/m.test(robots));
        const discovery = await get('/.well-known/agent.json');
        assert.equal(discovery.status, 200);
        assert.match(discovery.type, /^application\/json/);
        const manifest = JSON.parse(discovery.text);
        const legacy = require('../public/.well-known/agent.json');
        for (const [key, value] of Object.entries(legacy)) assert.deepEqual(manifest[key], value, key);
        assert.equal(manifest.id, 'computer');
        assert.equal(manifest.home, legacy.url);
        assert.equal(manifest.purpose, legacy.description);
        assert.equal(manifest.docs, legacy.documentation);
        assert.deepEqual(manifest.policy.auth, ['bearer']);
        assert.ok(!('mcp' in manifest));
        const docs = await get(new URL(manifest.docs).pathname);
        assert.equal(docs.status, 200);
        assert.match(docs.type, /^text\/html/);
        const spec = await get(new URL(manifest.openapi).pathname);
        assert.equal(spec.status, 200);
        assert.ok(JSON.parse(spec.text).paths['/computers'].get);
        assert.equal((await get(new URL(manifest.api).pathname)).status, 401, 'advertised API remains protected');
        console.log(`agent twins: ${pages.length} pages, each with its Markdown version`);
    } finally { server.close(); }
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
