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
    '/pricing': "Computer pricing: your Link machines host desks free, with no time limit; OpenVibe's machines: free today; priced by the hour once paying opens.",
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
    const { app } = createApp({ config, sso: fakeSso(), run, prices: { hourNano: async () => null } });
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

        await check('JSON-LD keeps one stable WebSite description; each WebPage carries its own by canonical URL', async () => {
            const parseLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
            for (const path of ['/', '/pricing', '/templates']) {
                const r = await get(server, path);
                const blocks = parseLd(r.body);
                const site = blocks.find((b) => b['@type'] === 'WebSite');
                const pageNode = blocks.find((b) => b['@type'] === 'WebPage');
                assert.ok(site && pageNode, `${path}: WebSite and WebPage nodes present`);
                assert.strictEqual(site['@id'], 'http://computer.test#site', `${path}: WebSite id`);
                assert.strictEqual(site.description, HOME_DESC, `${path}: WebSite description is the stable site summary`);
                assert.strictEqual(pageNode['@id'], `http://computer.test${path}#page`, `${path}: WebPage id`);
                assert.strictEqual(pageNode.url, `http://computer.test${path.startsWith('/') && path.length > 1 ? path : '/'}`, `${path}: WebPage url is the canonical`);
                assert.strictEqual(pageNode.description, metaOf(r.body, 'description'), `${path}: WebPage description matches the meta description`);
                assert.strictEqual(pageNode.isPartOf['@id'], site['@id'], `${path}: WebPage is part of the WebSite`);
            }
        });

        // Charging off says "free today" whether or not the later rate is known (review of 61bfcc0d: with no rate the
        // search, social and JSON-LD text said the machines were priced by the hour). Each case is checked in the HTML
        // body, its Markdown twin, the meta/OG/X descriptions, the JSON-LD WebPage and llms-full.txt.
        const lead = "Computer pricing: your Link machines host desks free, with no time limit; OpenVibe's machines: ";
        const cases = [
            { label: 'charging off, rate unknown', charging: false, hour: null, desc: `${lead}free today; priced by the hour once paying opens.`, line: "On OpenVibe's machines: free today; priced by the hour once paying opens with OpenVibe credits.", card: 'Free today; priced by the hour once paying opens.' },
            { label: 'charging off, rate zero', charging: false, hour: 0, desc: `${lead}free today.`, line: "On OpenVibe's machines: free today.", card: 'Free today.' },
            { label: 'charging off, rate positive', charging: false, hour: 100000000, desc: `${lead}free today; 10¢ an hour, charged by the minute once paying opens.`, line: "On OpenVibe's machines: free today; 10¢ an hour, charged by the minute once paying opens with OpenVibe credits.", card: 'Free today; 10¢ an hour, charged by the minute once paying opens.' },
            { label: 'charging off, long rate', charging: false, hour: 123450000000, desc: `${lead}free today, $123.45 an hour once paying opens.`, line: "On OpenVibe's machines: free today; $123.45 an hour, charged by the minute once paying opens with OpenVibe credits.", card: 'Free today; $123.45 an hour, charged by the minute once paying opens.' },
            { label: 'charging on, rate unknown', charging: true, hour: null, desc: `${lead}priced by the hour (the price shows here before you start).`, line: "On OpenVibe's machines: priced by the hour (the price shows here before you start).", card: 'Priced by the hour (the price shows here before you start).' },
            { label: 'charging on, rate zero', charging: true, hour: 0, desc: `${lead}free.`, line: "On OpenVibe's machines: free.", card: 'Free.' },
            { label: 'charging on, rate positive', charging: true, hour: 100000000, desc: `${lead}10¢ an hour, charged by the minute.`, line: "On OpenVibe's machines: 10¢ an hour, charged by the minute.", card: '10¢ an hour, charged by the minute.' },
        ];
        const parseLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
        for (const c of cases) {
            await check(`pricing says today's charge in HTML, Markdown and metadata (${c.label})`, async () => {
                const app2 = createApp({ config: { ...config, charging: c.charging }, sso: fakeSso(), run, prices: { hourNano: async () => c.hour } }).app;
                const srv2 = http.createServer(app2);
                await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
                try {
                    const { body } = await get(srv2, '/pricing');
                    const md = (await get(srv2, '/pricing.md')).body;
                    const llms = (await get(srv2, '/llms-full.txt')).body;
                    const html = decode(body);
                    const pageNode = parseLd(body).find((b) => b['@type'] === 'WebPage');
                    const meta = { description: metaOf(body, 'description'), og: metaOf(body, 'og:description'), x: metaOf(body, 'twitter:description'), jsonLd: pageNode && pageNode.description };
                    for (const [where, text] of Object.entries(meta)) assert.strictEqual(text, c.desc, `${where}: ${text}`);
                    assert.ok(c.desc.length <= 160, `description too long (${c.desc.length})`);
                    assert.ok(html.includes(`<p>Free on your own Link machines, with no time limit. ${c.line}</p>`), `HTML intro: ${c.line}`);
                    assert.ok(html.includes(`<b class="sc-tier-name">OpenVibe's machines</b><p class="sc-price">${c.card}</p>`), `HTML card: ${c.card}`);
                    assert.ok(md.includes(c.line), `Markdown intro: ${c.line}`);
                    assert.ok(md.includes(`**OpenVibe's machines**\n\n${c.card}`), `Markdown card: ${c.card}`);
                    for (const [where, text] of [['description', c.desc], ['HTML', html], ['Markdown', md]]) {
                        if (c.charging) assert.ok(!/free today/i.test(text), `${where} must not say free today while charging is on`);
                        else {
                            assert.ok(/free today/i.test(text), `${where} must say free today while charging is off`);
                            assert.ok(!/machines: priced by the hour|<p>Priced by the hour|\n\nPriced by the hour/.test(text), `${where} must not present the hour's price as today's`);
                        }
                    }
                    if (c.hour === 0) assert.ok(!/0¢/.test(html + md + c.desc), 'a zero rate reads as free, not "0¢ an hour"');
                    assert.strictEqual(/is free today; once paying opens it is priced by the hour/.test(llms), !c.charging, 'llms-full.txt Pricing follows the charging switch');
                    assert.strictEqual(/a computer is priced by the hour from/.test(llms), c.charging, 'llms-full.txt Pricing says priced by the hour only while charging is on');
                } finally { srv2.close(); }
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
