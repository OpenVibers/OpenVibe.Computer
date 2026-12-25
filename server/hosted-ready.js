'use strict';
/**
 * Whether OpenVibe's own machines, and the machines other people share, can take a browser computer now (plan 49:
 * choose a ready machine; only ready, allowed places can be picked).
 *
 * The reading is Bot's public GET /nodes: every machine that serves other people, `official` where the owner rank marked
 * it OpenVibe's (12-13), with what it lends and whether its Link is online. Run places a first-party browser session only
 * on such an official machine that lends browser desks (Run sessions/service.js, through Bot's /desk-hosts), so:
 *   none of them online  → nothing first-party can take it now: the choice is shown, not pickable, and Start refuses it
 *   some online          → "N online now"; online is not room, so Run still decides and may wait for a free desk
 *   no reading           → null: nothing is claimed either way, and Run decides as before
 * A community machine is counted to be shown, never offered: this form's hosted choice is first-party only.
 *
 *   hostedOf(answer) → null | { official: { total, online }, community: { total, online } }
 */
const BROWSER = 'browser desks';

function hostedOf(answer) {
    if (!answer || typeof answer !== 'object' || !Array.isArray(answer.nodes)) return null;
    const out = { official: { total: 0, online: 0 }, community: { total: 0, online: 0 } };
    for (const n of answer.nodes.slice(0, 1000)) {
        if (!n || typeof n !== 'object' || !Array.isArray(n.lends) || !n.lends.includes(BROWSER)) continue;
        const side = n.official === true ? out.official : out.community;
        side.total += 1;
        if (n.online === true) side.online += 1;
    }
    return out;
}

/** False only when the reading says no official machine can take a browser computer now. */
const hostedOpen = (hosted) => !hosted || hosted.official.online > 0;

module.exports = { hostedOf, hostedOpen };
