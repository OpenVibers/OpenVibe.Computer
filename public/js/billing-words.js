/*
 * What a computer costs, in words, from Run's session record (plan 281; run.session@1 1.1.0 `billing`): "Held up to 10¢"
 * while a desktop on OpenVibe's machines runs, "Charged 3¢ for 18 min" once Billing settles it. One copy for both the
 * server's page (server/pages.js requires this file) and the live screen script (window.OVBillingWords), so the page
 * and its live updates never say two different things.
 *
 * No billing (absent or null: a browser, your own machine, a session from before Run kept billing) says nothing. A
 * billing block this page cannot read says the charge is not known here; it never reads as "nothing charged".
 * Money is integer nano-USD in strings (1e-9 USD), read with BigInt, never a float.
 */
(function (root) {
    'use strict';
    var NANO_PER_CENT = BigInt(10000000);         // 1e7 nano-USD = 1¢
    var NANO_PER_DOLLAR = BigInt(1000000000);     // 1e9 nano-USD = $1
    var UNKNOWN = 'The charge for this computer is not known here yet.';

    /** A money string as BigInt nano-USD, or null when it is not the contract's integer string. */
    function nano(v) {
        return typeof v === 'string' && /^[0-9]{1,19}$/.test(v) ? BigInt(v) : null;
    }
    /** A whole number of `unit` as "12.34": `unit` is the value of 1, shown with up to two decimals, the rest rounded. */
    function decimal(n, unit, keepZeros) {
        var hundredth = unit / BigInt(100);
        var q = (n + hundredth / BigInt(2)) / hundredth;            // hundredths, rounded half up
        var whole = (q / BigInt(100)).toString();
        var frac = (q % BigInt(100)).toString().padStart(2, '0');
        if (!keepZeros) frac = frac.replace(/0+$/, '');
        return { text: frac ? whole + '.' + frac : whole, exact: q * hundredth === n, hundredths: q };
    }
    /** "3¢", "0.17¢", "$1.20"; "about …" when the amount has more digits than that. null when it cannot be read. */
    function money(v) {
        var n = nano(v);
        if (n === null) return null;
        if (n > BigInt(0) && n < NANO_PER_CENT / BigInt(200)) return 'under 0.01¢';
        var c = decimal(n, NANO_PER_CENT, false);
        if (c.hundredths < BigInt(10000)) return (c.exact ? '' : 'about ') + c.text + '¢';   // under $1, after rounding
        var d = decimal(n, NANO_PER_DOLLAR, true);
        return (d.exact ? '' : 'about ') + '$' + d.text;
    }
    /** Minutes used, as the computer list counts them: at least 1 once any time ran. null without a reading. */
    function minutesUsed(seconds) {
        return typeof seconds === 'number' && isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null;
    }
    /** The line for a session: '' when Run asked nothing of Billing for it. */
    function line(s) {
        if (!s || s.billing === undefined || s.billing === null) return '';
        var b = s.billing;
        if (typeof b !== 'object' || Array.isArray(b)) return UNKNOWN;
        var hold = money(b.hold_nano_usd);
        var hour = money(b.hour_nano_usd);
        var rate = hour ? ' (' + hour + ' an hour)' : '';
        switch (b.state) {
            case 'quoted':
                return hold ? 'Asking OpenVibe.Billing to hold up to ' + hold + rate + '.' : UNKNOWN;
            case 'held':
                if (!hold) return UNKNOWN;
                return s.state === 'ended'
                    ? 'Held up to ' + hold + '. The charge for the minutes it ran is being worked out.'
                    : 'Held up to ' + hold + rate + '. You pay only for the minutes it runs.';
            case 'settled': {
                var charged = nano(b.charged_nano_usd);
                var short = nano(b.shortfall_nano_usd);
                if (charged === null || short === null) return UNKNOWN;
                var mins = minutesUsed(s.usage && s.usage.desk_seconds);
                var text = (charged === BigInt(0) ? 'Nothing charged' : 'Charged ' + money(b.charged_nano_usd)) + (mins ? ' for ' + mins + ' min' : '') + '.';
                return short > BigInt(0) ? text + ' ' + money(b.shortfall_nano_usd) + ' more is owed.' : text;
            }
            case 'released':
                return b.charged_nano_usd === '0' ? 'Nothing charged. The hold' + (hold ? ' of ' + hold : '') + ' went back.' : UNKNOWN;
            case 'refused':
                return b.charged_nano_usd === '0' ? 'Not started: your balance could not cover up to ' + (hold || 'its hold') + '. Nothing charged.' : UNKNOWN;
            case 'free':
                return b.charged_nano_usd === '0' ? 'Nothing charged: free today.' : UNKNOWN;
            case 'unresolved':
                return 'The charge is not known yet. OpenVibe is checking it.';
            default:
                return UNKNOWN;
        }
    }

    var api = { line: line, money: money, minutesUsed: minutesUsed };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.OVBillingWords = api;
}(this));
