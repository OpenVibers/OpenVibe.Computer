'use strict';
require('dotenv').config();
const trim = (s) => String(s || '').replace(/\/+$/, '');
const numberOrNull = (v) => v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
function load(env = process.env) {
    const port = Number.parseInt(env.PORT, 10) || 5135;
    const networkUrl = trim(env.OV_NETWORK_URL || 'https://openvibe.network');
    return {
        port, host: env.HOST || '127.0.0.1', baseUrl: trim(env.BASE_URL || `http://localhost:${port}`),
        trustProxy: env.TRUST_PROXY != null ? Number(env.TRUST_PROXY) : 2,
        networkUrl, networkInternalUrl: trim(env.OV_NETWORK_INTERNAL_URL || 'http://127.0.0.1:4000'),
        runUrl: trim(env.OV_RUN_URL || 'https://openvibe.run'),
        // The machine registry (Bot holds it until the move, plan §AD.15): the internal address when both run here.
        machinesUrl: trim(env.OV_MACHINES_URL || env.OV_BOT_INTERNAL_URL || env.OV_BOT_URL || 'https://openvibe.bot'),
        // Where a task's own page is (Actor's /tasks/:id), linked from each computer a task asked for.
        actorUrl: trim(env.OV_ACTOR_URL || 'https://openvibe.actor'),
        clientId: env.OV_OAUTH_CLIENT_ID || 'computer', clientSecret: env.OV_OAUTH_CLIENT_SECRET || '',
        browserFreeMinutes: numberOrNull(env.COMPUTER_BROWSER_FREE_MINUTES),
        desktopFreeMinutes: numberOrNull(env.COMPUTER_DESKTOP_FREE_MINUTES),
        pricePerMinute: numberOrNull(env.COMPUTER_PRICE_PER_MINUTE),
        // The price of an hour comes from OpenVibe.Billing's public price list (computer.hour, 12-08).
        billingUrl: trim(env.OV_BILLING_URL || 'https://billing.openvibe.network'),
        // Run holds and settles the price only once OpenVibe credits are open; until then the page says nothing is charged.
        charging: env.COMPUTER_CHARGING === 'on',
        secureCookies: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
    };
}
module.exports = { load };
