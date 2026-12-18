'use strict';
const { hourWords } = require('./prices');
const minutes = (n) => `${Math.floor(n / 60)} ${Math.floor(n / 60) === 1 ? 'hour' : 'hours'}${n % 60 ? ` ${n % 60} minutes` : ''} per month`;
const freeText = (value, proposed) => value == null ? `Not configured · ${proposed}` : `${minutes(value)} included`;
/** An hour on OpenVibe's machines in words: "10¢ an hour", from OpenVibe.Billing's price list (12-08). */
const cloudText = (hourNano) => (hourNano == null ? 'priced by the hour (the price shows here before you start)' : `${hourWords(hourNano)} an hour, charged by the minute`);
/** The same with today's charge first while paying has not opened (12-13, Codex's UI note #759: the Pricing intro said
 *  "free today" while its own card said "10¢ an hour, charged by the minute" with nothing about later). */
const cloudNow = (hourNano, config) => (hourNano != null && !(config && config.charging) ? `free today; ${cloudText(hourNano)} once paying opens` : cloudText(hourNano));
const priceText = (hourNano, config) => { const t = cloudNow(hourNano, config); return t.charAt(0).toUpperCase() + t.slice(1); };
function kinds(config, hourNano = null) {
    const cloud = `OpenVibe's machines: ${cloudNow(hourNano, config)}`;
    return [
        { id: 'browser', name: 'Browser', badge: 'QUICK TASKS', for: 'A private browser for a task, an AI errand, or a shared screen.', runs: 'OpenVibe workers or your Link machines.', price: `Your Link machine: free · ${cloud}`, available: true },
        { id: 'kept-browser', name: 'Kept browser', badge: 'YOUR SITES', for: 'A browser that stays signed in with an encrypted profile.', runs: 'OpenVibe workers or your Link machines.', price: `Your Link machine: free · ${cloud}`, available: false },
        { id: 'desktop', name: 'Desktop', badge: 'FULL APPS', for: 'A full Linux desktop for apps and longer work.', runs: 'OpenVibe workers or Link.', price: `Your Link machine: free · ${cloud}`, available: false },
        { id: 'gpu-desktop', name: 'GPU desktop', badge: 'RENDER & PLAY', for: 'A graphics desktop for Blender, video, local models and games.', runs: 'Home GPU, rented GPU or a Link GPU.', price: 'A rented GPU at what it costs us plus 5 %, or free on your own', available: false },
        { id: 'always-on', name: 'Always-on', badge: 'FOR YOUR AGENT', for: 'A computer that stays ready between agent tasks.', runs: 'OpenVibe workers.', price: cloud, available: false },
        { id: 'your-computer', name: 'Your computer', badge: 'FROM ANYWHERE', for: 'Reach your own computer from anywhere.', runs: 'Link with Desktop capability.', price: 'Free on your own Link machine.', available: false },
        { id: 'throwaway', name: 'Throwaway', badge: 'NOTHING KEPT', for: 'A temporary computer that is wiped when it ends.', runs: 'OpenVibe workers.', price: cloud, available: false },
    ];
}
const templates = [
    { mark: '01', id: 'browser', name: 'Browser', text: 'A new browser desk for this session.', placement: 'OpenVibe workers or your Link machines.', retention: 'Profile: not kept — a fresh profile starts each session and is discarded when it ends.', available: true },
    { mark: '02', id: 'kept-browser', name: 'Kept browser', text: 'Reuse a saved browser profile between sessions.', placement: 'OpenVibe workers or your Link machines.', retention: 'Profile: kept between sessions, encrypted at rest.', eligibility: 'Needs an account or machine that supports saved profiles; check Pricing for included and hosted machines.', available: false },
    { mark: '03', id: 'throwaway', name: 'Throwaway', text: 'A fresh browser desk that ends with this session.', placement: 'OpenVibe workers or your Link machines.', retention: 'Profile: discarded when the session ends; it is not reused.', available: true },
];
/** The whole price in one sentence, before Start (12-08 walk: "per minute at a price shown before…" showed no price). */
function priceLine(config, hourNano = null) {
    const charging = config && config.charging;
    // Today's charge first, then the rate to come (UI note #175, 12-08: "10¢ an hour" read as charged beside "nothing is
    // charged yet").
    if (hourNano != null && !charging) return `Free on your own Link machines, with no time limit. On OpenVibe's machines: free today; ${cloudText(hourNano)} once paying opens with OpenVibe credits.`;
    return `Free on your own Link machines, with no time limit. On OpenVibe's machines: ${cloudText(hourNano)}.`;
}
module.exports = { kinds, templates, freeText, priceText, priceLine, cloudText, cloudNow };
