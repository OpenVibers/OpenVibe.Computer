/*
 * A computer's live screen (UI note #653, 12-13): the session page showed "Live streaming is not available yet" and no
 * control, though Run has a live still (GET /api/v1/sessions/{id}/still, at most once a second) and commands. This
 * draws the newest picture each second while the tab is visible, and sends what you do on it through Computer's own
 * /api/v1/computers/{id}/act: a tap clicks there, the wheel or the arrows scroll, the bars open an address or type,
 * and the keys press Enter, Tab, Esc or go Back.
 */
(function () {
    'use strict';
    var root = document.querySelector('[data-live]');
    if (!root) return;
    var api = '/api/v1/computers/' + encodeURIComponent(root.getAttribute('data-id'));
    var frame = root.querySelector('[data-live-frame]');
    var img = root.querySelector('[data-live-img]');
    var wait = root.querySelector('[data-live-wait]');
    var say = root.querySelector('[data-live-say]');
    var note = root.querySelector('[data-live-note]');
    var state = root.getAttribute('data-state');
    var loading = false, fails = 0, lastScroll = 0, placingSince = state === 'placing' ? Date.now() : 0;
    // The page's header, seconds used and activity list (12-13: drawn once at load, they said "starting", 0 seconds and
    // no commands for a whole session that ran and opened a page): kept current from the same answers.
    var stateWord = document.querySelector('[data-live-state]');
    var usedWord = document.querySelector('[data-live-used]');
    var machineWord = document.querySelector('[data-live-machine]');
    var timelineList = document.querySelector('[data-live-timeline]');
    var timelineEmpty = document.querySelector('[data-live-timeline-empty]');
    // Plan 285: "its machine is offline, Run has not seen it stop" is drawn at load; once Run says ended it is not true.
    var hostOff = document.querySelector('[data-host-off]');
    var lastCheck = 0;
    // What it costs (plan 281): "Held up to …" while it runs, "Charged … for N min" once Billing settles it.
    var billingLine = document.querySelector('[data-live-billing]');
    var billingWords = window.OVBillingWords;
    // Each ask of Run is numbered and never waits on the browser's cache: an older answer that arrives after a newer one
    // is dropped, so a slow reply from
    // before the end never turns "Charged" back into "Held", or a stopped computer back into a starting one.
    var asked = 0, shown = 0;

    function header(s) {
        if (stateWord && s.state) stateWord.textContent = s.state;
        if (billingLine && billingWords) { var words = billingWords.line(s); billingLine.textContent = words; billingLine.hidden = !words; }
        if (usedWord && s.usage && s.usage.desk_seconds != null) usedWord.textContent = String(s.usage.desk_seconds);
        if (machineWord && s.placement && s.placement.machine) machineWord.textContent = s.placement.machine;
        if (hostOff && s.state === 'ended') hostOff.hidden = true;
    }

    var holderWord = document.querySelector('[data-control-holder]');
    var leaseDetail = document.querySelector('[data-control-detail]');
    var loadingLog = false, logAgain = false, expiryTimer = 0;
    function showHolder(controller) {
        window.clearTimeout(expiryTimer);
        if (!holderWord || !leaseDetail) return;
        var expires = controller && Number(controller.expires_ms);
        if (expires && expires <= Date.now()) controller = null;
        holderWord.textContent = controller ? controller.label : 'Controller unavailable';
        holderWord.dataset.tone = controller ? controller.tone : 'idle';
        leaseDetail.textContent = controller ? controller.detail : '';
        if (controller && expires) expiryTimer = window.setTimeout(function () { showHolder(null); }, Math.min(2147483647, expires - Date.now()));
    }
    if (holderWord && Number(holderWord.dataset.expires)) {
        showHolder({ label: holderWord.textContent, tone: holderWord.dataset.tone,
            detail: leaseDetail.textContent, expires_ms: Number(holderWord.dataset.expires) });
    }
    function timeline() {
        if (!timelineList || document.hidden) return;
        if (loadingLog) { logAgain = true; return; }
        loadingLog = true;
        fetch(api + '/timeline?control=1', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } })
            .then(function (r) { if (!r.ok) throw Error('Activity unavailable'); return r.json(); })
            .then(function (t) {
                var actions = Array.isArray(t.actions) ? t.actions : null;
                if (!actions) throw Error('Activity unavailable');
                showHolder(t.controller);
                var items = actions.map(function (a) {
                    var li = document.createElement('li');
                    var what = document.createElement('strong');
                    what.textContent = a.action || a.kind || '';
                    var how = document.createElement('span');
                    how.textContent = ((a.actor && a.actor.kind) || '') + ' · ' + (a.result || '') + (a.code ? ' · ' + a.code : '');
                    var when = document.createElement('time');
                    when.textContent = a.at || '';
                    li.append(what, how, when);
                    return li;
                });
                timelineList.replaceChildren.apply(timelineList, items);
                timelineList.hidden = !items.length;
                if (timelineEmpty) { timelineEmpty.hidden = !!items.length; timelineEmpty.textContent = 'No commands recorded yet.'; }
            })
            .catch(function () {
                showHolder(null);
                timelineList.replaceChildren();
                timelineList.hidden = true;
                if (timelineEmpty) { timelineEmpty.hidden = false; timelineEmpty.textContent = 'Activity unavailable.'; }
            }).finally(function () {
                loadingLog = false;
                if (logAgain) { logAgain = false; timeline(); }
            });
    }

    // The agent works independently of the person at this page. Refresh even when the session state stays running.
    setInterval(function () { if (state === 'running') timeline(); }, 5000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) timeline(); });

    function tell(text) { note.textContent = text; }
    // shownSeq is the desk's number for the picture on screen (plan item 170), shownBytes the picture itself; any words
    // over the screen forget both, so the next picture shows even when the desk has not changed.
    var shownSeq = null, shownBytes = null;
    function waiting(text) { shownSeq = null; shownBytes = null; img.hidden = true; wait.hidden = false; say.textContent = text; }
    function sameBytes(a, b) {
        if (!a || !b || a.length !== b.length) return false;
        for (var i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
        return true;
    }

    // The newest picture, loaded beside the old one and swapped in when it is whole, so the screen never flashes. Run
    // says which picture it is (X-OV-Frame-Seq): one already on screen is not drawn again. A blank one (one flat
    // colour, X-OV-Frame-Blank) is kept for its size, and the screen says nothing has loaded rather than show a white box.
    function draw() {
        if (loading || document.hidden || state !== 'running') return;
        loading = true;
        var stop = function () { loading = false; };
        var failed = function () {
            stop(); fails += 1;
            if (fails === 3) waiting('The screen is not answering. It keeps trying.');
        };
        fetch(api + '/still', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { accept: 'image/*' } })
            .then(function (r) {
                if (!r.ok) throw Error('No picture');
                var seq = r.headers.get('X-OV-Frame-Seq');
                seq = /^\d{1,16}$/.test(seq || '') ? seq : null;
                var blank = seq !== null && r.headers.get('X-OV-Frame-Blank') === 'true';
                // Stopped while it came: nothing to draw.
                if (state !== 'running') {
                    if (r.body) r.body.cancel().catch(function () {});
                    stop();
                    return;
                }
                var type = r.headers.get('content-type') || '';
                return r.arrayBuffer().then(function (buf) {
                    var bytes = new Uint8Array(buf);
                    // The same picture again: its seq and its bytes are the ones on screen. The seq alone is not enough,
                    // as a desk's count starts again when its Link restarts or the session moves to another machine.
                    if (state !== 'running' || (seq !== null && seq === shownSeq && sameBytes(bytes, shownBytes))) {
                        stop(); if (state === 'running') fails = 0;
                        return;
                    }
                    var url = URL.createObjectURL(new Blob([bytes], { type: type }));
                    var next = new Image();
                    next.onload = function () {
                        URL.revokeObjectURL(url);
                        stop();
                        if (state !== 'running') return;
                        fails = 0;
                        next.className = img.className; next.alt = img.alt;
                        next.setAttribute('data-live-img', '');
                        next.hidden = blank;
                        img.replaceWith(next); img = next;
                        shownSeq = seq; shownBytes = bytes;
                        if (blank) { wait.hidden = false; say.textContent = 'Nothing has loaded on the desk yet.'; }
                        else wait.hidden = true;
                    };
                    next.onerror = function () { URL.revokeObjectURL(url); failed(); };
                    next.src = url;
                });
            })
            .catch(failed);
    }

    // The session's state: a starting desk shows its screen once it runs; a stopped one says so.
    function check() {
        var mine = ++asked;
        return fetch(api, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (s) {
                if (!s || !s.state || mine < shown) return;
                shown = mine;
                lastCheck = Date.now();
                var changed = s.state !== state;
                if (changed) timeline();
                state = s.state;
                header(s);
                if (state === 'running') { placingSince = 0; draw(); }
                else if (state === 'ended') waiting(s.end_reason === 'unplaceable' ? 'No machine had room for it in time, so it stopped. Start it again, or on one of your own machines.' : 'This computer has stopped.');
                else if (state === 'placing') {
                    // 12-13 (UI note #675): Run looks for a machine with room until the session's time runs out; say so,
                    // and after half a minute say what else works, rather than "Starting" forever.
                    if (!placingSince) placingSince = Date.now();
                    waiting(Date.now() - placingSince < 30000 ? 'Finding a machine with room…'
                        : 'No machine has room for it yet. It keeps trying; or stop it and start it on one of your own machines.');
                }
                else waiting('Starting the desk. The screen shows here when it is ready.');
                // A new state also redraws the tries at this computer's task (computer-tries.js, plan 283). It goes last, so
                // the header and the offline note (plan 285) are already current and nothing here can hold them back.
                if (changed) document.dispatchEvent(new CustomEvent('ov:computer-state', { detail: { state: state } }));
            })
            .catch(function () {});
    }

    function send(cmd, done) {
        if (state !== 'running') { tell('The desk is not running yet.'); return; }
        tell('Sending…');
        fetch(api + '/act', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(cmd) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, b: b }; }); })
            .then(function (x) {
                var b = x.b || {};
                if (x.ok && (!b.result || b.result === 'ack')) { tell(done); setTimeout(draw, 250); timeline(); return; }
                timeline();
                if (b.code === 'run.session.control_held') { tell('Someone else holds the controls. Take over to use it.'); return; }
                if (b.code === 'run.session.not_running') { check(); }
                tell(b.reason || b.title || b.detail || 'The computer did not take that.');
            })
            .catch(function () { tell('Could not reach Computer. Check your connection.'); });
    }

    // Where on the picture, in the picture's own pixels (the machine scales them to its screen).
    function spot(e) {
        if (img.hidden || !img.naturalWidth) return null;
        var r = img.getBoundingClientRect();
        var x = Math.round((e.clientX - r.left) / r.width * img.naturalWidth);
        var y = Math.round((e.clientY - r.top) / r.height * img.naturalHeight);
        if (x < 0 || y < 0 || x > img.naturalWidth || y > img.naturalHeight) return null;
        return { x: x, y: y, width: img.naturalWidth, height: img.naturalHeight };
    }
    function middle() {
        return img.naturalWidth ? { x: Math.round(img.naturalWidth / 2), y: Math.round(img.naturalHeight / 2), width: img.naturalWidth, height: img.naturalHeight } : {};
    }
    function scroll(dy, at) {
        var v = at || middle();
        send({ kind: 'input', value: { action: 'scroll', dy: dy, x: v.x, y: v.y, width: v.width, height: v.height } }, dy > 0 ? 'Scrolled down.' : 'Scrolled up.');
    }

    frame.addEventListener('click', function (e) {
        var at = spot(e);
        if (at) send({ kind: 'input', value: { action: 'click', x: at.x, y: at.y, width: at.width, height: at.height } }, 'Clicked.');
    });
    frame.addEventListener('wheel', function (e) {
        var at = spot(e);
        if (!at) return;
        e.preventDefault();
        var now = Date.now();
        if (now - lastScroll < 300) return;
        lastScroll = now;
        scroll(e.deltaY > 0 ? 3 : -3, at);
    }, { passive: false });

    // A browser opens an address; a whole desktop has no address bar (Run refuses it a browser command) and takes keys
    // and chords instead, such as ctrl+alt+t.
    var openBar = root.querySelector('[data-live-open]');
    if (openBar) openBar.addEventListener('submit', function (e) {
        e.preventDefault();
        var field = e.target.elements.url;
        var url = field.value.trim();
        if (!url) return;
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        send({ kind: 'browser', value: { action: 'open', url: url } }, 'Opened ' + url);
    });
    var chordBar = root.querySelector('[data-live-chord]');
    if (chordBar) chordBar.addEventListener('submit', function (e) {
        e.preventDefault();
        var field = e.target.elements.keys;
        var keys = field.value.replace(/\s+/g, '');
        if (!keys) return;
        send({ kind: 'input', value: { action: 'key', keys: keys } }, 'Pressed ' + keys + '.');
        field.value = '';
    });
    root.querySelector('[data-live-type]').addEventListener('submit', function (e) {
        e.preventDefault();
        var field = e.target.elements.text;
        var text = field.value;
        if (!text) return;
        send({ kind: 'input', value: { action: 'type', text: text.slice(0, 2000) } }, 'Typed.');
        field.value = '';
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-key]'), function (b) {
        b.addEventListener('click', function () { send({ kind: 'input', value: { action: 'key', keys: b.getAttribute('data-key') } }, 'Pressed ' + b.textContent.trim() + '.'); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-scroll]'), function (b) {
        b.addEventListener('click', function () { scroll(Number(b.getAttribute('data-scroll'))); });
    });
    var back = root.querySelector('[data-back]');
    if (back) back.addEventListener('click', function () { send({ kind: 'browser', value: { action: 'back' } }, 'Went back.'); });

    document.addEventListener('visibilitychange', function () { if (!document.hidden) draw(); });
    setInterval(draw, 1000);
    // A starting desk is asked every 4 s; a running one every 15 s, for its seconds used (and whether it still runs).
    setInterval(function () { if (state !== 'running' || fails >= 3 || (!document.hidden && Date.now() - lastCheck > 15000)) check(); }, 4000);
    if (state === 'running') draw(); else check();
}());
