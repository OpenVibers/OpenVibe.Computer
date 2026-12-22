'use strict';
/**
 * One task, every attempt (plan 283: keep workspace identity across views and worker attempts). A task of OpenVibe.Actor
 * is the lasting thing; each Run session it asked for is one attempt at it, and a page is only a view of one attempt.
 * Run already stamps each session with its task_id (run.session@1); Computer stores nothing, so it finds the other
 * attempts in the person's own session list (their token, so only their own sessions), newest first.
 *
 *   attemptsOf(session, list) → null when the session belongs to no task, else
 *     { task_id, complete, attempts: [{ n, id, state, end_reason, current }] }   oldest first, n from 1
 *   complete is false when Run's list has more pages: older attempts may be missing, so nobody may count from 1.
 */
const TASK_ID = /^tsk_[0-9A-HJKMNP-TV-Z]{26}$/;
// How each end reason (run.session@1 end.reason) reads to a person.
const END_WORDS = { ended: 'stopped', ttl: 'ran out of time', idle: 'stopped after no use', host_lost: 'its machine went away', unplaceable: 'no machine had room', failed: 'did not start' };
// The most Run gives in one page: the newest 100 of the person's computers are searched.
const LIST_QUERY = '?state=all&limit=100';

function attemptsOf(session, list) {
    const task = session && TASK_ID.test(String(session.task_id || '')) ? session.task_id : null;
    if (!task) return null;
    const found = new Map();
    for (const s of [session, ...((list && Array.isArray(list.sessions)) ? list.sessions : [])]) {
        if (s && s.task_id === task && typeof s.id === 'string' && !found.has(s.id)) found.set(s.id, s);
    }
    // Run's ids are ULIDs (ses_<ULID>): their order is the order they were made in.
    const attempts = [...found.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((s, i) => ({
        n: i + 1, id: s.id, state: String(s.state || ''),
        end_reason: s.state === 'ended' && s.end && END_WORDS[s.end.reason] ? s.end.reason : null,
        current: s.id === session.id,
    }));
    return { task_id: task, complete: !!list && Array.isArray(list.sessions) && !list.next_cursor, attempts };
}

module.exports = { attemptsOf, END_WORDS, LIST_QUERY, TASK_ID };
