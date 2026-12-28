'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { createSsoClient } = require('openvibe-sdk/sso');
const { createRunClient } = require('./run-client');
const { createMachinesClient } = require('./machines-client');
const { createApi } = require('./api');
const commands = require('./commands');
const { createPages } = require('./pages');
const layout = require('./layout');
const seo = require('openvibe-shared/seo');
const agent = require('openvibe-shared/agent-layer');
const { descriptor, legacy } = require('./agent-descriptor');
const agentCard = { ...legacy, ...agent.agentManifest(descriptor) };
const configLib = require('./config');

const SITE_NAME = 'OpenVibe.Computer';
const SUMMARY = layout.DESCRIPTION;
// The public pages, for /llms-full.txt: the same pages llms.txt and the sitemap list. Pricing says what the page says:
// free today on OpenVibe's machines while charging is off (M6-1 review), the hourly price once it is on.
const PRICING_TEXT = (charging) => (charging
    ? 'Free with no time limit on your own Link machines. On OpenVibe\'s machines a computer is priced by the hour from OpenVibe\'s public price list (billing.openvibe.network/api/v1/prices), charged by the minute; you pick where it runs before you start.'
    : 'Free with no time limit on your own Link machines. On OpenVibe\'s machines a computer is free today; once paying opens it is priced by the hour from OpenVibe\'s public price list (billing.openvibe.network/api/v1/prices), charged by the minute; you pick where it runs before you start.');
const publicPages = (config) => [
    { title: SITE_NAME, url: '/', text: SUMMARY },
    { title: 'Computer templates', url: '/templates', text: 'Choose the browser profile behavior before Run places the desk: a browser, a throwaway browser, or a kept browser where the machine supports it.' },
    { title: 'Pricing', url: '/pricing', text: PRICING_TEXT(!!(config && config.charging)) },
    { title: 'Computer API docs', url: '/docs', text: 'Computer forwards each signed-in person\'s Network token to Run. GET and POST /api/v1/computers, GET /api/v1/computers/{id}, POST /api/v1/computers/{id}/stop, screenshot, act and handoff. Run owns budgets, placement and session state.' },
    { title: 'Updates', url: '/updates', text: 'The first front door uses Run browser sessions. Desktop, GPU and always-on sessions follow as placement and templates arrive in Run.' },
];

function createApp(opts = {}) {
    const config = opts.config || configLib.load();
    const sso = opts.sso || createSsoClient({ site: 'computer', baseUrl: config.baseUrl, clientId: config.clientId, clientSecret: config.clientSecret, networkUrl: config.networkUrl, networkInternalUrl: config.networkInternalUrl, secureCookies: config.secureCookies });
    const run = opts.run || createRunClient({ baseUrl: config.runUrl, fetchImpl: opts.fetchImpl });
    const machines = opts.machines || createMachinesClient({ baseUrl: config.machinesUrl, fetchImpl: opts.fetchImpl });
    const app = express();
    app.disable('x-powered-by'); app.set('trust proxy', config.trustProxy);
    // GET /metrics (loopback only: Prometheus on the host), the HTTP middleware first, process metrics and release_info.
    const release = require('openvibe-shared/release').createRelease({ service: 'computer', root: path.join(__dirname, '..') });
    const metrics = require('openvibe-shared/metrics').instrument(app, { service: 'computer', release: release.release });
    app.use(helmet({ contentSecurityPolicy: { directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'", 'https://openvibe.network', 'https://static.cloudflareinsights.com'], styleSrc: ["'self'", "'unsafe-inline'", 'https://openvibe.network', 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:', 'blob:', 'https://openvibe.network', 'https://openvibe.media'], connectSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.media', 'https://openvibe.chat', 'https://billing.openvibe.network', 'https://openvibe.events', 'https://cloudflareinsights.com'], frameSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.chat'], frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'self'"], formAction: ["'self'", 'https://openvibe.network'],
    } }, crossOriginEmbedderPolicy: false, referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }));
    // Keep the established discovery fields while sharing the same facts with Markdown and MCP discovery.
    app.get('/.well-known/agent.json', (_req, res) => res.json(agentCard));
    agent.mount(app, { descriptor });
    app.use(express.urlencoded({ extended: false }));
    app.use('/auth', sso.router(express));
    app.use(sso.optionalAuth());
    app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'openvibe-computer', version: require('../package.json').version }));
    // Readiness in openvibe-shared/ready's shape (12-05: Network's status page had no readiness to check, "unknown").
    // A called service counts as reachable when its front page answers below 500 (public vhosts keep /api/health private):
    // its configuration, and (optional) Run and the machines service it calls.
    const reach = async (url) => { if (!url) return require('openvibe-shared/ready').skip('not configured'); const r = await fetch(new URL('/', String(url)).href, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(3000) }); return r.status < 500 || `answered ${r.status}`; };
    const ready = require('openvibe-shared/ready').createReadiness({ service: 'computer', release: release.release, checks: [
        { name: 'config', required: true, check: () => !!config.baseUrl || 'no base URL' },
        { name: 'run', required: false, cacheMs: 30000, check: () => reach(config.runUrl) },
        { name: 'machines', required: false, cacheMs: 30000, check: () => reach(config.machinesUrl) },
    ] });
    app.get('/api/ready', ready.handler);
    app.get('/robots.txt', (_req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(seo.robotsTxt({ sitemaps: ['https://openvibe.computer/sitemap.xml'], disallow: ['/api/'] })));
    app.get('/sitemap.xml', (_req, res) => res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://openvibe.computer/</loc></url><url><loc>https://openvibe.computer/templates</loc></url><url><loc>https://openvibe.computer/pricing</loc></url><url><loc>https://openvibe.computer/docs</loc></url><url><loc>https://openvibe.computer/updates</loc></url></urlset>'));
    { const legal = require('openvibe-shared/legal'); app.get(legal.PATHS, legal.handler({ id: 'computer', service: 'computer', host: 'openvibe.computer', name: 'OpenVibe.Computer', profile: 'hosting' })); }
    app.get('/llms.txt', (_req, res) => res.type('text/plain').send('# OpenVibe.Computer\n\n' + SUMMARY + '\n\n- [Templates](/templates)\n- [Pricing](/pricing)\n- [API docs](/docs)\n- [OpenAPI](/openapi.json)\n- [Agent descriptor](/.well-known/agent.json)\n- [Full text for language models](/llms-full.txt)\n\n## Computer commands\n\n' + commands.docsText() + '\n'));
    // The same public pages with their text, for a model that wants the site in one read (llms-full.txt, llmstxt.org).
    app.get('/llms-full.txt', (_req, res) => res.type('text/plain').send(seo.llmsFull({
        site: SITE_NAME, summary: SUMMARY, base: 'https://openvibe.computer',
        sections: [{ title: 'Pages', pages: publicPages(config) }, { title: 'Computer commands', url: '/docs', body: commands.docsText() }],
    })));
    // The API description with every command (12-28: Act's value was only "object"), filled from the pinned contract.
    const apiDoc = commands.openapi(require('../public/openapi.json'));
    app.get('/openapi.json', (_req, res) => res.json(apiDoc));
    app.use('/api/v1', createApi({ run, sso, machines }));
    // GET /release.json (ADR-016): the navbar's release watch polls it so open tabs learn of a new release (the 11-09
    // browser sweep found it answering 404 here).
    release.mount(app, { registry: metrics.registry });
    app.use('/shared', require('openvibe-shared/serve').handler());
    app.use(express.static(path.join(__dirname, '..', 'public'), { index: false, maxAge: '1h' }));
    const prices = opts.prices || require('./prices').createPrices({ billingUrl: config.billingUrl, fetchImpl: opts.fetchImpl });
    app.use(createPages({ config, run, sso, machines, prices, noteWaitMs: opts.noteWaitMs }));
    // Anything else (12-10, UI note #325: a bare 404 with no bar, no footer and a 980 px layout on a phone): a browser
    // gets the network's not-found card in the Computer page; the API and other clients a JSON 404. Never indexed.
    app.use((req, res) => {
        res.status(404);
        if (!/\btext\/html\b/.test(req.get('accept') || '') || req.path.startsWith('/api/')) return res.json({ error: 'not_found' });
        const body = require('openvibe-shared/kit').gone({
            title: 'Page not found', text: 'There is nothing at this address. It may have moved, or the link has a typo.',
            actions: [{ href: '/', label: 'Computer home' }, { href: '/templates', label: 'Templates' }, { href: '/pricing', label: 'Pricing' }],
        });
        const viewer = req.user ? { ...req.user, kind: 'user' } : { kind: 'anonymous' };
        return layout.send(res, { title: 'Page not found', body, viewer, config, path: req.path, robots: 'noindex, follow' }, 404);
    });
    app.use((err, _req, res, _next) => { if (res.headersSent) return; res.status(err.status || 500).type('text/plain').send('Computer could not complete that request.'); });
    return { app, config, run, sso, metrics };
}
module.exports = { createApp };
