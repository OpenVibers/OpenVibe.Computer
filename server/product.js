'use strict';
const { hourWords } = require('./prices');
const minutes = (n) => `${Math.floor(n / 60)} ${Math.floor(n / 60) === 1 ? 'hour' : 'hours'}${n % 60 ? ` ${n % 60} minutes` : ''} per month`;
const freeText = (value, proposed) => value == null ? `Not configured · ${proposed}` : `${minutes(value)} included`;
/** An hour on OpenVibe's machines in words: "10¢ an hour", from OpenVibe.Billing's price list (12-08). */
const cloudText = (hourNano) => (hourNano == null ? 'priced by the hour (the price shows here before you start)' : hourNano === 0 ? 'free' : `${hourWords(hourNano)} an hour, charged by the minute`);
/** The rate once paying opens, while it has not: no rate known yet says "priced by the hour", never a made-up number. */
const laterText = (hourNano) => (hourNano == null ? 'priced by the hour' : hourNano === 0 ? '' : cloudText(hourNano));
/** The same with today's charge first while paying has not opened (12-13, Codex's UI note #759: the Pricing intro said
 *  "free today" while its own card said "10¢ an hour, charged by the minute" with nothing about later). Charging off is
 *  "free today" whether or not the later rate is known (M6-1 review: with no rate the search, social and JSON-LD text
 *  said the machines were priced by the hour while nothing was charged). */
const cloudNow = (hourNano, config) => {
    if (config && config.charging) return cloudText(hourNano);
    const later = laterText(hourNano);
    return later ? `free today; ${later} once paying opens` : 'free today';
};
/** A short form for search and social snippets (≤160 with any rate): today's charge, then the hour's price. */
const cloudShort = (hourNano, config) => {
    if (config && config.charging) return hourNano == null ? 'priced by the hour, shown before you start' : hourNano === 0 ? 'free' : `${hourWords(hourNano)} an hour, by the minute`;
    return hourNano == null ? 'free today, priced by the hour once paying opens' : hourNano === 0 ? 'free today' : `free today, ${hourWords(hourNano)} an hour once paying opens`;
};
/** The Pricing page's search/social/JSON-LD description: the body's own words when they fit 160, else the short form. */
function pricingDescription(hourNano, config) {
    const lead = "Computer pricing: your Link machines host desks free, with no time limit; OpenVibe's machines: ";
    const full = `${lead}${cloudNow(hourNano, config)}.`;
    return full.length <= 160 ? full : `${lead}${cloudShort(hourNano, config)}.`;
}
/** The one-line choice on the start form ("Where it runs"). */
const pickText = (hourNano, config) => ((config && config.charging)
    ? (hourNano == null ? 'priced by the hour' : hourNano === 0 ? 'free' : `${hourWords(hourNano)} an hour`)
    : (hourNano == null || hourNano === 0 ? 'free today' : `free today, ${hourWords(hourNano)} an hour later`));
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
    if (!charging) { const later = laterText(hourNano); return `Free on your own Link machines, with no time limit. On OpenVibe's machines: free today${later ? `; ${later} once paying opens with OpenVibe credits` : ''}.`; }
    return `Free on your own Link machines, with no time limit. On OpenVibe's machines: ${cloudText(hourNano)}.`;
}
module.exports = { kinds, templates, freeText, priceText, priceLine, cloudText, cloudNow, cloudShort, pickText, pricingDescription };
