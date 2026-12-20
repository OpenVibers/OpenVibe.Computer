'use strict';
// M6-1: every public page serves its own complete description (≤160, identical
// across HTML/OG/X and the JSON-LD where present), the home summary is the one
// shared text also served by llms.txt, and a long title drops the brand suffix
// instead of clipping. Claims stay launched-only: browser sessions and Link
// desk hosts are live; desktop/GPU/always-on are not described as available.
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { page } = require('../server/layout');

const HOME_DESC = 'A browser computer for you, your AI, or both: start a session on OpenVibe machines or your own Link machine; Run keeps budgets and placement.';
const PAGE_DESCS = {
    '/templates': 'Computer templates: pick a browser template, review your machines and pricing, then start your computer.',
    '/pricing': "Computer pricing: your Link machines host desks free, with no time limit; OpenVibe's machines are priced per hour from the public price list.",
    '/docs': 'Computer API docs: start, stop and hand off computer sessions with your OpenVibe token; Run owns budgets, placement and session state.',
    '/updates': 'What shipped on OpenVibe.Computer: browser sessions first; desktop, GPU and always-on sessions follow as placement arrives in Run.',
};
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

const config = { port: 0, host: '127.0.0.1', baseUrl: 'http://computer.test', networkUrl: 'https://openvibe.network', runUrl: 'https://openvibe.run', browserFreeMinutes: null, desktopFreeMinutes: null, pricePerMinute: null };
function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (_req, _res, next) => next(),
        extractToken: () => null,
    };
}

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
};

(async () => {
    await check('a long title drops the brand suffix instead of clipping', () => {
        const html = page({ title: 'a'.repeat(50), body: '<p>x</p>', config, path: '/' });
        assert.strictEqual(titleOf(html), 'a'.repeat(50));
    });

    const run = { list: async () => ({ sessions: [] }), get: async () => ({}), stop: async () => ({}), take: async () => ({}) };
    const { app } = createApp({ config, sso: fakeSso(), run });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
        await check('the served home carries the shared searched summary everywhere', async () => {
            const home = await get(server, '/');
            assert.strictEqual(home.status, 200, 'home answers');
            assert.strictEqual(titleOf(home.body), 'A computer for you, your AI, or both · OpenVibe.Computer');
            assert.strictEqual(metaOf(home.body, 'description'), HOME_DESC);
            assert.strictEqual(metaOf(home.body, 'og:description'), HOME_DESC);
            assert.strictEqual(metaOf(home.body, 'twitter:description'), HOME_DESC);
            assert.ok(HOME_DESC.length <= 160, `home description too long (${HOME_DESC.length})`);
            assert.ok(home.body.includes(HOME_DESC), 'JSON-LD carries the shared summary');
        });

        for (const [path, desc] of Object.entries(PAGE_DESCS)) {
            await check(`${path} serves its own complete description`, async () => {
                const r = await get(server, path);
                assert.strictEqual(r.status, 200, `${path} answers`);
                assert.strictEqual(metaOf(r.body, 'description'), desc);
                assert.strictEqual(metaOf(r.body, 'og:description'), desc);
                assert.strictEqual(metaOf(r.body, 'twitter:description'), desc);
                assert.ok(desc.length <= 160, `${path} description too long (${desc.length})`);
            });
        }

        await check('served llms.txt summary is the shared home summary', async () => {
            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes(HOME_DESC), 'llms.txt summary is the shared summary');
        });
    } finally {
        server.close();
    }

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
