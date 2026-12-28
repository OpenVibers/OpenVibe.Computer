'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { llmsText } = require('../server/llms');
const directory = require(path.join(path.dirname(require.resolve('openvibe-shared/seo')), 'crawl-sites.json'));

test('the public text retains the site map and code block and names every other OpenVibe site', () => {
    const commandDocs = 'Fixture prose.\n\n```txt\nexample text\n```';
    const body = llmsText({ name: 'OpenVibe.Computer', summary: 'Public dummy summary.', commandDocs });
    assert.ok(body.startsWith('# OpenVibe.Computer\n\n> Public dummy summary.'));
    for (const href of ['/templates', '/pricing', '/docs', '/openapi.json', '/.well-known/agent.json', '/llms-full.txt']) {
        assert.ok(body.includes('](' + href + ')'), href);
    }
    assert.ok(body.includes('## Computer commands\n\n' + commandDocs));
    assert.equal(body.split('## The rest of OpenVibe').length - 1, 1);
    const tail = body.split('## The rest of OpenVibe')[1];
    const otherSites = directory.sites.filter((site) => site.id !== 'computer');
    assert.ok(otherSites.length > 1);
    for (const site of otherSites) {
        const name = /^Open/.test(site.name) ? site.name : `OpenVibe.${site.name}`;
        assert.ok(tail.includes(`[${name}](${site.url})`), name);
        const map = new URL('/llms.txt', site.url).href;
        assert.equal(tail.split(map).length - 1, 1, map);
    }
    assert.ok(!tail.includes('https://openvibe.computer/llms.txt'));
    assert.ok(!body.includes('## For AI agents'));
    assert.ok(!body.includes('## What an agent can do here'));
});
