'use strict';
/**
 * The price of a computer's hour, from OpenVibe.Billing's public price list (GET /api/v1/prices, item computer.hour,
 * nano-USD per hour; 10¢ since the owner's decision of 2026-12-07). Billing keeps the price book and its locks, so the
 * price shown before Start is the one in the book, not a number in this service's environment.
 *
 *   createPrices({ billingUrl, fetchImpl, ttlMs }) → { hourNano() → Promise<number|null> }
 *
 * Read at most every ttlMs (5 minutes); a failed read keeps the last good value; null until one is known.
 */
function createPrices({ billingUrl, fetchImpl = globalThis.fetch, ttlMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
    let value = null;
    let at = -Infinity;
    let inflight = null;
    async function read() {
        try {
            const res = await fetchImpl(`${billingUrl}/api/v1/prices`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
            if (!res.ok) return;
            const data = await res.json();
            const row = (data.current || []).find((p) => p && p.item === 'computer.hour' && p.kind === 'unit_price_nano');
            const n = row ? Number(row.value) : NaN;
            if (Number.isSafeInteger(n) && n >= 0) value = n;
        } catch { /* keep the last good value */ } finally { at = now(); }
    }
    return {
        async hourNano() {
            if (now() - at >= ttlMs) {
                inflight = inflight || read().finally(() => { inflight = null; });
                await inflight;
            }
            return value;
        },
    };
}

/** "10¢" or "$1.20": an hour's price for people. */
function hourWords(nano) {
    if (nano == null) return null;
    const cents = nano / 1e7;
    return cents < 100 ? `${Number(cents.toFixed(2))}¢` : `$${(cents / 100).toFixed(2)}`;
}

module.exports = { createPrices, hourWords };
