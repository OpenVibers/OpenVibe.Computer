/*
 * The tries at one task on a computer's page (plan 283), kept current. The page draws them once, at load; without this a
 * try that ended, or a new try the task started, still read as it was when the page opened ("Try 2 of 2", "running"
 * beside a header that said "ended"). It asks Computer's /api/v1/computers/{id}/attempts again when this computer's state
 * changes (the screen script says so), when the tab comes back, and every 30 s while it is shown. When that answer
 * cannot be had, the list stays as it was and says it may be out of date. The labels are the server's (tryLabel).
 */
(function () {
    'use strict';
    var box = document.querySelector('[data-task-tries]');
    if (!box) return;
    var api = '/api/v1/computers/' + encodeURIComponent(box.getAttribute('data-id')) + '/attempts';
    var heading = box.querySelector('[data-tries-heading]');
    var list = box.querySelector('[data-tries-list]');
    var note = box.querySelector('[data-tries-note]');
    var partialNote = box.getAttribute('data-partial-note') || '';
    var unlistedNote = box.getAttribute('data-unlisted-note') || '';
    var words = {};
    try { words = JSON.parse(box.getAttribute('data-end-words') || '{}') || {}; } catch (e) { words = {}; }
    var loading = false, again = false;
    // Ended is final in Run: once this computer is known to have ended, an answer read before it ended (one still in
    // flight when it did) cannot bring back "running".
    var mineCell = list.querySelector('[data-current] [data-try-state]');
    var ended = !!mineCell && mineCell.textContent === 'ended';

    function label(a, attempts, complete) {
        if (complete && a.n) return a.current ? 'Try ' + a.n + ' · this one' : 'Try ' + a.n;
        if (a.current) return 'This try';
        var me = -1;
        for (var i = 0; i < attempts.length; i += 1) if (attempts[i].current) me = i;
        return attempts.indexOf(a) < me ? 'An earlier try' : 'A later try';
    }
    function row(a, attempts, complete) {
        var li = document.createElement('li');
        li.setAttribute('data-try', a.id);
        var name;
        if (a.current) { li.setAttribute('data-current', ''); name = document.createElement('strong'); }
        else { name = document.createElement('a'); name.href = '/computers/' + encodeURIComponent(a.id); }
        name.textContent = label(a, attempts, complete);
        var state = document.createElement('span');
        state.className = 'status is-' + String(a.state || '');
        state.setAttribute('data-try-state', '');
        state.textContent = String(a.state || '');
        li.append(name, state);
        if (a.end_reason && words[a.end_reason]) {
            var end = document.createElement('span');
            end.className = 'muted';
            end.setAttribute('data-try-end', '');
            end.textContent = words[a.end_reason];
            li.append(end);
        }
        return li;
    }
    function draw(t) {
        var complete = t.complete === true, me = null;
        var attempts = t.attempts.map(function (a) {
            if (!a.current) return a;
            if (a.state === 'ended') { ended = true; return a; }
            return ended ? Object.assign({}, a, { state: 'ended', end_reason: null }) : a;
        });
        for (var i = 0; i < attempts.length; i += 1) if (attempts[i].current) me = attempts[i];
        heading.textContent = complete && me && me.n ? 'Try ' + me.n + ' of ' + attempts.length : 'Tries at this task';
        list.replaceChildren.apply(list, attempts.map(function (a) { return row(a, attempts, complete); }));
        // Only a list Run gave was searched: one it could not give is said as such, as the page first said it.
        var said = t.listed === false ? unlistedNote : complete ? '' : partialNote;
        note.hidden = !said;
        note.textContent = said;
    }
    function stale() {
        note.hidden = false;
        note.textContent = 'The tries could not be refreshed just now, so this list may be out of date.';
    }
    // This computer's own row follows the header at once; the rest follows the next answer.
    function mine(state) {
        var cell = list.querySelector('[data-current] [data-try-state]');
        if (!cell || !state || (ended && state !== 'ended')) return;
        if (state === 'ended') ended = true;
        cell.textContent = state;
        cell.className = 'status is-' + state;
        var end = list.querySelector('[data-current] [data-try-end]');
        if (end && state !== 'ended') end.remove();
    }
    function refresh() {
        if (document.hidden) return;
        if (loading) { again = true; return; }
        loading = true;
        fetch(api, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } })
            .then(function (r) { if (!r.ok) throw Error('Tries unavailable'); return r.json(); })
            .then(function (t) {
                var ok = t && t.task_id === box.getAttribute('data-task') && Array.isArray(t.attempts)
                    && t.attempts.some(function (a) { return a && a.current; });
                if (!ok) throw Error('Tries unavailable');
                draw(t);
            })
            .catch(stale)
            .finally(function () {
                loading = false;
                if (again) { again = false; refresh(); }
            });
    }

    document.addEventListener('ov:computer-state', function (e) { mine(e.detail && e.detail.state); refresh(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
    setInterval(refresh, 30000);
}());
