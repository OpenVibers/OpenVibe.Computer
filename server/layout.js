'use strict';
const shell = require('openvibe-shared/shell');
const serve = require('openvibe-shared/serve');
const seo = require('openvibe-shared/seo');
const { esc } = require('./html');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// The page's own stylesheet by its content hash: Cloudflare keeps /css/computer.css for an hour, so a fix (#104's
// contrast) reached people only after the old copy expired. A new file is a new URL.
const CSS_REV = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'computer.css'))).digest('hex').slice(0, 12);
const CSS_URL = `/css/computer.css?v=${CSS_REV}`;
const NAV = [
    { label: 'Computer', href: '/' }, { label: 'Templates', href: '/templates' }, { label: 'Pricing', href: '/pricing' },
    { label: 'Docs', href: '/docs' }, { label: 'Updates', href: '/updates' },
];
// The one home summary: the layout default, the JSON-LD and the llms.txt
// summary all serve this text; public pages pass their own description.
const DESCRIPTION = 'A browser computer for you, your AI, or both: start a session on OpenVibe machines or your own Link machine; Run keeps budgets and placement.';

function page({ title, body, viewer, config, path = '/', robots = 'index, follow', description = DESCRIPTION }) {
    const nav = { service: 'computer', apiBase: config.networkUrl, links: NAV.map((x) => ({ ...x, active: path === x.href })), history: { type: 'page', title }, silentLogin: `${config.baseUrl}/auth/login?silent=1&next={url}`, sessionUrl: '/auth/me', loginUrl: '/auth/login?next={path}', logoutUrl: '/auth/logout?next={path}' };
    const footer = { service: 'computer', variant: 'full', brandName: 'OpenVibe.Computer' };
    // Suffix-fit: the brand joins the title only when the whole fits 60.
    const fullTitle = `${title} · OpenVibe.Computer`;
    return shell.page({ name: 'OpenVibe.Computer', lang: 'en', title: fullTitle.length <= 60 ? fullTitle : String(title), titleSuffix: '', siteName: 'OpenVibe.Computer', description, canonical: `${config.baseUrl}${path}`, robots, jsonLd: [seo.jsonLd.website({ name: 'OpenVibe.Computer', url: config.baseUrl, description: DESCRIPTION }), seo.jsonLd.webPage({ name: String(title), url: `${config.baseUrl}${path}`, description, siteUrl: config.baseUrl })], home: '/', navLinks: NAV, navbar: nav, footer,
        head: `<link rel="stylesheet" href="${serve.url('kit.css')}">${path === '/pricing' ? `<link rel="stylesheet" href="${serve.url('showcase.css')}">` : ''}<link rel="stylesheet" href="${CSS_URL}"><meta name="referrer" content="strict-origin-when-cross-origin">`,
        body: `<div id="navbar-mount"></div><main id="main" class="computer-page">${body}</main>` });
}
function send(res, opts, status = 200) { res.set('Cache-Control', opts.viewer?.kind === 'user' ? 'private, no-store' : 'public, max-age=60'); res.set('Vary', 'Cookie'); res.status(status).type('html').send(page(opts)); }
module.exports = { page, send, NAV, CSS_URL, DESCRIPTION };
