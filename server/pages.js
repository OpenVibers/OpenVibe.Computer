'use strict';
const express = require('express');
const crypto = require('crypto');
const { controlDisplay } = require('./control-display');
const { esc } = require('./html');
const { send } = require('./layout');
const { pricing } = require('openvibe-shared/showcase');
const { priceText, kinds, templates, priceLine, cloudNow, pickText, pricingDescription } = require('./product');
const { attemptsOf, tryLabel, END_WORDS, LIST_QUERY } = require('./workspace');
const { harnessesOf } = require('./harness-ready');
const commands = require('./commands');
const { hostedOf, hostedOpen } = require('./hosted-ready');
const { hostOffline, machineOf, nodeOf } = require('./host-offline');

const fs = require('fs');
const path = require('path');
// The live screen's script by its content hash, like the stylesheet: a fix is a new URL, never an hour-old copy.
const jsUrl = (name) => `/js/${name}?v=${crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', name))).digest('hex').slice(0, 12)}`;
const SCREEN_JS = jsUrl('computer-screen.js');
// What it costs, in words (plan 281): the same file the screen script uses to keep the line current.
const BILLING_JS = jsUrl('billing-words.js');
const billingWords = require('../public/js/billing-words.js');
// The tries at one task, kept current while the page is open (plan 283).
const TRIES_JS = jsUrl('computer-tries.js');
// How a Link machine becomes a desk host (a role never installs anything: Link's installer does, Linux x86-64).
const DESK_HOST_DOC = 'https://github.com/OpenVibers/OpenVibe.Link/blob/main/docs/computer.md#desk-hosts---desk-host-link-v0200';
// Where a person installs or signs in a coding agent on their machines (OpenVibe.Codes' Agents page).
const CODES_AGENTS = 'https://openvibe.codes/agents';
// Plan 336: this repository's package and CITATION.cff both declare AGPL-3.0-only.
// The citation contains the declaration (there is no separate LICENSE file); README has Run locally.
const COMPUTER_SOURCE = 'https://github.com/OpenVibers/OpenVibe.Computer';
const PRICING_OWN = {
    licence: require('../package.json').license,
    source: COMPUTER_SOURCE,
    licenceHref: `${COMPUTER_SOURCE}/blob/main/CITATION.cff#L11`,
    selfHost: `${COMPUTER_SOURCE}#run-locally`,
    hosted: "The hosted rate covers computer time on OpenVibe's machines. Running this web facade yourself needs Run and Network configured separately, and your own hardware and service costs.",
};

// Every command with an example, what each answer means, when a computer is ready, and a whole session (commands.js).
const DOCS_COMMANDS = `<h2 id="start">Start</h2><p>POST /api/v1/computers with one of these.</p><pre>${esc(commands.startLines().join('\n'))}</pre>`
    + `<h2 id="commands">Commands</h2><p>POST /api/v1/computers/{id}/act with one of these. Leave out desk: it is always this computer's.</p><pre>${esc(commands.commandLines().join('\n'))}</pre><p>On a desktop, ${esc(commands.DESKTOP_KINDS.join(' and '))} only.</p>`
    + `<h2 id="answers">Answers</h2><ul>${commands.ANSWERS.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`
    + `<h2 id="ready">When it is ready</h2><p>${esc(commands.READY)}</p><h2 id="start-to-stop">From start to stop</h2><pre>${esc(commands.CURL)}</pre>`;

function createPages({ config, run, sso, machines = null, prices = null, noteWaitMs = 1500 }) {
    const r = express.Router();
    // Plan 285: the offline note is extra. Its lookup never holds the page longer than noteWaitMs, and a lookup that fails
    // or is late is "not known" (no note), never "offline".
    const within = (p, ms = noteWaitMs) => new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), ms);
        Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v || null); }, () => { clearTimeout(timer); resolve(null); });
    });
    const isOpen = (s) => s && (s.state === 'starting' || s.state === 'running') && s.placement && s.placement.machine;
    // Bot's public /nodes (main's nodesOf below, one cached read): the official machines, for a computer on one of OpenVibe's
    // machines (Bot's /machines answers only yours). An answer that is not a list is "not known".
    const listOf = (answer) => (answer && Array.isArray(answer.nodes) ? answer.nodes : null);
    const charging = () => !!(config && config.charging);
    // openvibe-sdk/sso gives the person's claims and no `kind`: asking for kind 'user' made every signed-in person a guest here, so nobody could start a
    // computer, and Sign in led back to the same page (found 2026-12-07; the tests' stand-in had set the kind itself).
    const viewerOf = (req) => (req.user ? { ...req.user, kind: 'user' } : { kind: 'anonymous' });
    const tokenOf = (req) => sso.extractToken(req);
    const actorUrl = (config && config.actorUrl) || 'https://openvibe.actor';
    // The other tries are extra: a list Run is slow to give must not hold the page (its screen and Stop button) with it.
    // After this long the read is dropped and the page shows this try alone, as when the list fails.
    const listWaitMs = Number(config && config.triesListWaitMs) || 3000;
    const listWithin = (token) => new Promise((resolve) => {
        const stop = new AbortController();
        const timer = setTimeout(() => { stop.abort(); resolve(null); }, listWaitMs);
        Promise.resolve().then(() => run.list(token, LIST_QUERY, { signal: stop.signal }))
            .then((list) => { clearTimeout(timer); resolve(list); }, () => { clearTimeout(timer); resolve(null); });
    });
    // Where it runs (12-08 walk: the form offered a template and no machine): OpenVibe's machines at the hour's price, or one
    // of your own Link machines that hosts desks, free. An offline machine is listed but cannot be picked.
    const hostsOf = (mine) => (mine || []).filter((x) => Array.isArray(x.roles) && x.roles.includes('desks.host'));
    // 12-13 (UI note #654): a machine of yours that hosts no desks was left out with no word; it is listed, not pickable, with why.
    const notHostsOf = (mine) => (mine || []).filter((x) => !(Array.isArray(x.roles) && x.roles.includes('desks.host')));
    // Plan 282: two machines of yours with the same name look alike in the picker, so the row you tap could be the other one.
    // Such a machine is never picked (not by a tap, not by ?where=, not by /start) until one is renamed in OpenVibe.Link.
    // Names that look the same are the same name: Unicode-equivalent spellings (an "é" as one code point or as "e" plus a
    // combining accent, a full-width letter), marks that draw nothing (format and control characters, the combining
    // grapheme joiner, variation selectors, the Hangul filler), case and runs of spaces all fold together. A name of only
    // such marks is no name: the machine is shown and compared by its id, as a machine with no name is.
    // A blank that still takes room (the braille blank, the Hangul fillers) reads as a space, never as nothing.
    // Bidi controls do draw something: they turn the letters around ("\u202Ecba" reads "abc"), so a name is shown without
    // them, and what you read is what is compared.
    const UNSEEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
    const BLANK = /[\u115F\u1160\u2800\u3164\uFFA0]/gu;
    const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
    const fold = (v) => String(v || '').normalize('NFKC').replace(BLANK, ' ').replace(UNSEEN, '').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFKC');
    const labelOf = (x) => (fold(x.name) ? String(x.name).replace(BIDI, '') : String(x.id));
    const namedOf = (x) => !!(x && fold(x.name));
    // Which of yours carry each name, gathered once for the list: a row looks its name up, never the whole list again.
    const grouped = new WeakMap();
    const groupsOf = (mine) => {
        const list = mine || [];
        let g = grouped.get(list);
        if (!g) { g = new Map(); for (const y of list) { if (!y) continue; const k = fold(labelOf(y)); if (!g.has(k)) g.set(k, []); g.get(k).push(String(y.id)); } grouped.set(list, g); }
        return g;
    };
    const sharersOf = (x, mine) => { const k = fold(labelOf(x)); return k ? groupsOf(mine).get(k) || [] : []; };
    const sharesName = (x, mine) => sharersOf(x, mine).length > 1;
    // A machine whose name another of yours shares is told apart by its id's end, wherever it is named: four characters,
    // more when another machine of that name ends the same way.
    const tailOf = (x, mine) => {
        const id = String(x.id); const others = sharersOf(x, mine).filter((o) => o !== id);
        for (let n = 4; n < id.length; n += 1) { const t = id.slice(-n).toUpperCase(); if (!others.some((o) => o.slice(-n).toUpperCase() === t)) return t; }
        return id;
    };
    const shownName = (x, mine) => (sharesName(x, mine) ? `${labelOf(x)} …${tailOf(x, mine)}` : labelOf(x));
    const RENAME_LINK = 'https://openvibe.link';
    // Choices as rows you tap, never a native select (UI note #474, 12-11: at 390 px the select cut the price to "10¢ an
    // hour l…"): each row names the place and says its price on its own line, so nothing is cut.
    const pickRow = (name, value, title, line, { checked = false, disabled = false, required = false } = {}) => `<label class="pick-row${disabled ? ' is-off' : ''}"><input class="pick-in" type="radio" name="${esc(name)}" value="${esc(value)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}${required ? ' required' : ''}><span class="pick-body"><b>${esc(title)}</b>${line ? `<small>${esc(line)}</small>` : ''}</span></label>`;
    const availableTemplate = (id) => templates.some((t) => t.available && t.id === id);
    const reviewHref = (id) => `/?template=${encodeURIComponent(id)}#start`;
    const signInHref = (id) => `/auth/login?next=${encodeURIComponent(reviewHref(id))}`;
    // Network can preselect a Link host via ?where=<machine>, but only if it's yours and online.
    // Never select hosted placement on behalf of the user, even if their host is unavailable.
    // Plan 49: OpenVibe's machines say how many are online from Bot's public list, and cannot be picked when none is;
    // machines other people share are shown with why they are not offered (this hosted choice is first-party only).
    const hostedRow = (hour, hosted) => {
        const price = pickText(hour, config);
        if (!hosted) return pickRow('where', 'openvibe', 'OpenVibe\'s machines', price, { required: true });
        const n = hosted.official.online;
        return pickRow('where', 'openvibe', 'OpenVibe\'s machines', `${price} · ${n ? `${n} online now` : 'none online now'}`, { required: true, disabled: !hostedOpen(hosted) });
    };
    const communityRow = (hosted) => (hosted && hosted.community.total ? pickRow('where', 'community', 'Community machines', `shared by people · ${hosted.community.online} online · not offered here`, { disabled: true }) : '');
    // Nothing reads the nodes for a guest, and a stand-in registry without them is "not known".
    const nodesOf = () => (machines && typeof machines.nodes === 'function' ? machines.nodes().catch(() => null) : Promise.resolve(null));
    const whereSelect = (k, mine, hour, chosen = '', hosted = null) => `<fieldset class="pick"><legend>Where it runs</legend>${hostedRow(hour, hosted)}${hostsOf(mine).map((x) => sharesName(x, mine)
        ? pickRow('where', x.id, shownName(x, mine), 'same name as another machine', { disabled: true })
        : pickRow('where', x.id, labelOf(x), x.online ? 'free' : 'free · offline', { checked: x.online && x.id === chosen, disabled: !x.online })).join('')}${notHostsOf(mine).map((x) => pickRow('where', x.id, labelOf(x), 'does not run computers yet', { disabled: true })).join('')}${communityRow(hosted)}${notHostsOf(mine).length ? `<p class="fine-print pick-why">A machine of yours runs computers once its Link is installed as a desk host (Linux). <a href="${DESK_HOST_DOC}">How to set it up</a></p>` : ''}${hostsOf(mine).some((x) => sharesName(x, mine)) ? `<p class="fine-print pick-why">Two of your machines have the same name, so we cannot tell which one you mean. Give one a new name to pick it. <a href="${RENAME_LINK}">Rename in OpenVibe.Link</a></p>` : ''}</fieldset>`;
    const card = (k, template, where) => `<article class="kind-card kind-card--ready"><span class="eyebrow">${esc(k.badge)}</span><h3>${esc(k.name)}</h3><p>${esc(k.for)}</p><p class="runs">Runs on ${esc(k.runs)}</p><form method="post" action="/start"><input type="hidden" name="kind" value="${esc(k.id)}"><fieldset class="pick pick--chips"><legend>Start from template</legend>${pickRow('template', 'browser', 'Browser', '', { checked: template === 'browser' })}${pickRow('template', 'throwaway', 'Throwaway', '', { checked: template === 'throwaway' })}${pickRow('template', 'kept-browser', 'Kept browser', 'not available yet', { disabled: true })}</fieldset>${where}<button class="button-primary" type="submit">${where ? `Start a ${esc(k.name.toLowerCase())}` : 'Sign in to choose where it runs'}</button></form></article>`;
    const soon = (k) => `<li class="kind-soon"><b>${esc(k.name)}</b><span>${esc(k.for)}</span><small>${esc(k.runs.replace(/\.$/, ''))}</small></li>`;
    const machineLabel = (id, mine) => {
        if (!id) return '';
        const m = (mine || []).find((x) => x && x.id === id);
        const raw = String(id);
        if (namedOf(m)) return shownName(m, mine);
        return raw.startsWith('dev_') ? `Link machine …${raw.slice(-4).toUpperCase()}` : raw;
    };
    // A whole desktop (Run's kind desktop) is named as one; any other kind Run sends is shown as it is.
    const kindName = (kind) => (kind === 'browser' ? 'Browser computer' : kind === 'desktop' ? 'Desktop computer' : String(kind || 'Computer'));
    const whenText = (v) => {
        if (!v) return '';
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    };
    r.get('/', async (req, res) => {
        const viewer = viewerOf(req); let sessions = []; let mine = null; let hosted = null; let nodes = null;
        const template = availableTemplate(req.query.template) ? req.query.template : 'browser';
        if (viewer.kind === 'user') {
            const t = tokenOf(req);
            const [s, ms, ns] = await Promise.all([
                run.list(t, '?state=all&limit=8').then((x) => x.sessions || []).catch(() => []),   // show the service page anyway
                machines ? machines.list(t).then((x) => x.machines || []).catch(() => null) : Promise.resolve(null),
                nodesOf(),
            ]);
            sessions = s; mine = ms; hosted = hostedOf(ns);
            // Plan 285: a computer on OpenVibe's machine is matched in the same /nodes answer the start form read; no call of its own.
            nodes = listOf(ns);
        }
        const hour = prices ? await prices.hourNano() : null;
        // A computer is told apart by where it runs and how long it has been used, never by its raw ses_ id (12-16, UI note
        // #1477; the id stays on the computer's own page): "on node-01 · 12 min used · …X7K2".
        const rowDetail = (s) => {
            const start = whenText(s.started_at || s.start_time || s.created_at);
            const end = whenText(s.ended_at || s.end_time || s.finished_at || s.stopped_at);
            return [s.placement && s.placement.machine ? `on ${machineLabel(s.placement.machine, mine)}` : (s.state === 'ended' ? '' : 'Run is choosing a machine'),
                billingWords.minutesUsed(s.usage && s.usage.desk_seconds) ? `${billingWords.minutesUsed(s.usage.desk_seconds)} min used` : '',
                s.state === 'ended' && start ? `started ${start}` : '',
                s.state === 'ended' && end ? `ended ${end}` : '',
                `…${String(s.id || '').slice(-4).toUpperCase()}`].filter(Boolean).join(' · ');
        };
        const computerRows = sessions.map((s) => {
            const ended = s.state === 'ended';
            const name = `<strong>${esc(kindName(s.kind))}</strong>`;
            // Plan 285: Run still says running when its machine has gone offline, and counts its time; say so beside Stop.
            const off = hostOffline(s, machineOf(s, mine) || nodeOf(s, nodes), { charging: charging() });
            return `<li>${ended ? name : `<a href="/computers/${encodeURIComponent(s.id)}">${name}</a>`}<span class="status is-${esc(s.state)}">${esc(s.state)}</span><span class="muted">${esc(rowDetail(s))}</span>${ended ? '' : `<a href="/computers/${encodeURIComponent(s.id)}">Open</a><form method="post" action="/computers/${encodeURIComponent(s.id)}/stop"><button class="button-quiet">Stop</button></form>`}${off ? `<p class="host-off" data-cost="${off.cost}">${esc(off.note)}</p>` : ''}</li>`;
        }).join('');
        const body = `<section class="hero"><div><span class="eyebrow">YOUR COMPUTER, WHEREVER YOU ARE</span><h1>Start a remote desktop in your browser for yourself or an AI, on your own computer or an OpenVibe machine.</h1><p>Choose where it runs, keep control close, and bring your own Link machine for free use.</p><a class="button-primary" href="#start">Start a computer</a> <a class="button-secondary" href="/templates">Explore templates</a></div></section>
        <section id="start"><div class="section-heading"><div><span class="eyebrow">PICK A COMPUTER</span><h2>Start a computer</h2></div><p>Each session runs where its kind is supported. Run chooses placement and enforces budgets.</p></div><p class="price-line">${esc(priceLine(config, hour))} <a href="/pricing">Pricing</a></p><div class="kind-grid">${kinds(config, hour).filter((k) => k.available).map((k) => card(k, template, viewer.kind === 'user' ? whereSelect(k, mine, hour, String(req.query.where || '').slice(0, 64), hosted) : '')).join('')}</div>
        <h3 class="soon-h">Coming as Run adds them <span class="muted">${kinds(config, hour).filter((k) => !k.available).length}</span></h3><ul class="kind-soon-grid">${kinds(config).filter((k) => !k.available).map(soon).join('')}</ul></section>
        ${viewer.kind === 'user' ? `<section class="your-computers"><div class="section-heading"><div><span class="eyebrow">YOUR WORKSPACE</span><h2>Your computers</h2></div><a href="/api/v1/computers">Open API</a></div>${computerRows ? `<ul class="computer-list">${computerRows}</ul>` : '<p>No running or recent computers yet. Start a browser computer to see it here.</p>'}</section>` : `<section class="sign-in-callout"><h2>Keep your computers close</h2><p>Sign in to open, stop and manage your sessions.</p><a class="button-secondary" href="${signInHref(template)}">Sign in with OpenVibe</a></section>`}`;
        // Your machines (plan §AD.15: machines are Computer's): your own computers through the Link and the shared nodes.
        // Where it is on its own network (Link v0.73 specs.lan; plan §AD.15): the first address, and how many more.
        const lanOf = (x) => { const l = x && x.specs && Array.isArray(x.specs.lan) ? x.specs.lan.filter((a) => typeof a === 'string' && /^[0-9a-f.:]{3,45}$/i.test(a)) : []; return l.length ? `<span class="lan" title="${esc(l.join(', '))}">${esc(l[0])}${l.length > 1 ? ` +${l.length - 1}` : ''}</span>` : ''; };
        // Its coding agents (plan 49): each one Ready or why not, from the machine's last reading. Ready only on a fresh
        // check by the machine itself: Bot's receipt time (fleet_at) is not when the agents were checked, so a reading of
        // unknown or stale age says "Not confirmed". Whether it runs Codes jobs is what its Link reports (a `code` worker),
        // not the saved role. Installed is not signed in; the fix for an agent is on OpenVibe.Codes.
        const BADGE = { ready: 'Ready', unconfirmed: 'Not confirmed', blocked: 'Not ready' };
        const WORKER = {
            current: () => 'Codes job runner reported by its Link.',
            legacy: () => 'Codes job runner reported by its Link, set up on the machine without the Codes worker role.',
            missing: (role) => (role ? 'Codes worker role is on, but its Link reports no Codes job runner.' : 'Its Link reports no Codes job runner.'),
        };
        const checkLine = (c) => {
            if (c.state === 'fresh') return `Checked ${c.at}`;
            if (c.state === 'stale') return `Last checked ${c.at}: stale, so no agent shows Ready until it checks again`;
            return `${c.received ? `Last report received ${c.received}; ` : ''}when its agents were checked is not known, so no agent shows Ready`;
        };
        const harnessBlock = (x) => {
            const h = harnessesOf(x);
            if (!h) return '';
            const role = Array.isArray(x.roles) && x.roles.includes('codes.worker');
            const rows = h.agents.map((a) => `<li class="harness is-${a.state}"><b>${esc(a.name)}</b><span class="harness-badge">${BADGE[a.state]}</span><small>${esc(a.reason)}</small></li>`).join('');
            const reported = Array.isArray(x.fleet);
            const none = !reported ? 'No reading yet. Its OpenVibe.Codes runner reports its agents when it checks in.' : h.check.state === 'unknown' ? 'No coding agent in its last report.' : 'No coding agent found on its last check.';
            const fix = h.agents.some((a) => a.fix === 'agent') ? `<a class="harness-fix" href="${CODES_AGENTS}">Fix it on OpenVibe.Codes</a>` : '';
            return `<div class="harnesses"><span class="harness-h">Coding agents</span><small class="harness-worker" data-worker="${h.worker}">${esc(WORKER[h.worker](role))}</small>${rows ? `<ul class="harness-list">${rows}</ul>` : `<p class="harness-none">${none}</p>`}${reported ? `<small class="harness-at" data-check="${h.check.state}">${esc(checkLine(h.check))}</small>` : ''}${fix}</div>`;
        };
        const machineRow = (x) => `<li><strong>${esc(shownName(x, mine))}</strong><span class="status${x.online ? ' is-on' : ''}">${x.online ? 'online' : 'offline'}</span><span>${esc(x.specs_words || x.os || '')}</span>${lanOf(x)}${(Array.isArray(x.roles) ? x.roles : []).map((r) => `<span class="role">${esc(r)}</span>`).join('')}${harnessBlock(x)}</li>`;
        const machinesSec = viewer.kind === 'user' && mine !== null ? `<section class="your-machines"><div class="section-heading"><div><span class="eyebrow">YOUR MACHINES</span><h2>Your machines</h2></div><a href="/api/v1/machines">Open API</a></div>${mine.length ? `<ul class="computer-list machine-list">${mine.map(machineRow).join('')}</ul>` : '<p>No machine yet. Pair a computer with the <a href="https://openvibe.link">OpenVibe Link</a> and it shows here, with what it lends to your agents.</p>'}<p class="muted"><a href="https://openvibe.link">Add a machine</a></p></section>` : '';
        send(res, { title: 'A computer for you, your AI, or both', body: body + machinesSec, viewer, config, path: '/' });
    });
    r.post('/start', express.urlencoded({ extended: false }), async (req, res) => {
        const kind = String(req.body.kind || 'browser');
        if (kind !== 'browser') return res.redirect(303, '/#start');
        const template = req.body.template ?? 'browser';
        const viewer = viewerOf(req);
        if (!availableTemplate(template)) return res.redirect(303, '/#start');
        if (viewer.kind !== 'user') return res.redirect(303, signInHref(template));
        // One of your own machines, if you picked one: only a machine of yours that hosts desks and is online (Run checks again).
        const where = req.body.where;
        if (typeof where !== 'string' || !where.trim()) return res.redirect(303, reviewHref(template));
        let machine = null;
        if (where === 'openvibe' && !hostedOpen(hostedOf(await nodesOf()))) {
            return send(res, { title: 'Pick another machine', body: `<section class="page-intro"><h1>No OpenVibe machine is online now</h1><p>Nothing was started. Try again in a few minutes, or start it on a machine of yours.</p><a href="${reviewHref(template)}">Back</a></section>`, viewer, config, path: '/' }, 409);
        }
        if (where !== 'openvibe') {
            const mine = machines ? await machines.list(tokenOf(req)).then((x) => x.machines || []).catch(() => []) : [];
            const pick = hostsOf(mine).find((x) => x.id === where && x.online);
            if (pick && sharesName(pick, mine)) return send(res, { title: 'Rename a machine first', body: `<section class="page-intro"><h1>Two machines have this name</h1><p>We cannot tell which one you mean, so nothing started. Give one of them a new name in OpenVibe.Link, then pick it again.</p><p><a href="${RENAME_LINK}">Rename in OpenVibe.Link</a> · <a href="${reviewHref(template)}">Back</a></p></section>`, viewer, config, path: '/' }, 409);
            if (!pick) return send(res, { title: 'Pick another machine', body: `<section class="page-intro"><h1>That machine cannot take it now</h1><p>It is offline, or it does not host desks. Start it on OpenVibe's machines, or bring the machine online in OpenVibe.Link.</p><a href="${reviewHref(template)}">Back</a></section>`, viewer, config, path: '/' }, 409);
            machine = pick.id;
        }
        // Choosing OpenVibe's machines is first-party only, even when the person's general Run settings allow community hosts.
        const placement = machine ? { machine } : {
            requirements: { kind: 'run.browser', mobility: 'session', latency_class: 'interactive', objective: 'balanced', trust: ['first-party'] },
        };
        try { const session = await run.create(tokenOf(req), { kind: 'browser', template, ...placement, idempotency_key: `computer:${crypto.randomUUID()}` }); return res.redirect(303, `/computers/${encodeURIComponent(session.id)}`); }
        catch (e) { send(res, { title: 'Could not start computer', body: `<section class="page-intro"><h1>Could not start this computer</h1><p>${esc(e.message)}</p><a href="/#start">Try again</a></section>`, viewer, config, path: '/' }, e.status || 503); }
    });
    // The live screen (UI note #653, 12-13): Run's still each second, and your taps, typing and keys sent to the desk.
    const screenOf = (session) => {
        if (session.state === 'ended') return '<div class="live"><div class="live-frame"><div class="live-wait"><span class="screen-led"></span><p>This computer has stopped. <a href="/#start">Start another</a></p></div></div></div>';
        const running = session.state === 'running';
        // A desktop takes screen and input only (Run: 422 run.session.kind_mismatch for a browser command): no address bar
        // and no browser Back; a box for keys and chords in their place.
        const desktop = session.kind === 'desktop';
        const where = desktop ? 'desktop' : 'page';
        return `<div class="live" data-live data-id="${esc(session.id)}" data-state="${esc(session.state)}">`
            + `<div class="live-frame" data-live-frame><img class="live-img" data-live-img alt="This computer's screen" hidden><div class="live-wait" data-live-wait><span class="screen-led"></span><p data-live-say>${running ? 'Connecting to the screen…' : session.state === 'placing' ? 'Finding a machine with room…' : 'Starting the desk. The screen shows here when it is ready.'}</p></div></div>`
            + (desktop
                ? '<form class="live-bar" data-live-chord><label class="sr-only" for="live-chord">Press keys</label><input id="live-chord" name="keys" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Press keys, like ctrl+alt+t" maxlength="64" required><button class="button-primary">Press</button></form>'
                : '<form class="live-bar" data-live-open><label class="sr-only" for="live-url">Go to an address</label><input id="live-url" name="url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Go to an address" required><button class="button-primary">Go</button></form>')
            + `<form class="live-bar" data-live-type><label class="sr-only" for="live-text">Type into the ${where}</label><input id="live-text" name="text" type="text" autocomplete="off" placeholder="Type into the ${where}" maxlength="2000" required><button class="button-secondary">Type</button></form>`
            + `<div class="live-keys">${desktop ? '' : '<button type="button" class="button-quiet" data-back><i data-ov-icon="arrow-left" aria-hidden="true"></i> Back</button>'}<button type="button" class="button-quiet" data-key="Return">Enter</button><button type="button" class="button-quiet" data-key="Tab">Tab</button><button type="button" class="button-quiet" data-key="Escape">Esc</button><button type="button" class="button-quiet" data-scroll="-5" aria-label="Scroll up"><i data-ov-icon="arrow-up" aria-hidden="true"></i></button><button type="button" class="button-quiet" data-scroll="5" aria-label="Scroll down"><i data-ov-icon="arrow-down" aria-hidden="true"></i></button></div>`
            + '<p class="fine-print" data-live-note role="status">Tap the picture to click there.</p>'
            + `<script src="${BILLING_JS}" defer></script><script src="${SCREEN_JS}" defer></script></div>`;
    };
    // One task, every try (plan 283): the task is what lasts; this computer is one try at it. Each try links to its own
    // page, and the task to its page in Actor. A count from 1 only when Run's list held every try; a partial or unreadable list says so and numbers nothing. The
    // script beside it asks /attempts again when this computer's state changes, when the tab comes back and every 30 s,
    // so a try that ends or a new try at the task shows without a reload.
    const TRIES_NOTE = { partial: 'Only your newest 100 computers were searched, so older tries may be missing.', unlisted: 'Your other computers could not be read just now, so only this try is shown.' };
    const tryRow = (a, attempts, complete) => `<li data-try="${esc(a.id)}"${a.current ? ' data-current' : ''}>${a.current ? `<strong>${esc(tryLabel(a, attempts, complete))}</strong>` : `<a href="/computers/${encodeURIComponent(a.id)}">${esc(tryLabel(a, attempts, complete))}</a>`}<span class="status is-${esc(a.state)}" data-try-state>${esc(a.state)}</span>${a.end_reason ? `<span class="muted" data-try-end>${esc(END_WORDS[a.end_reason])}</span>` : ''}</li>`;
    const triesOf = (sessionId, { task_id: id, complete, listed, attempts }) => {
        const me = attempts.find((a) => a.current);
        const note = !listed ? TRIES_NOTE.unlisted : complete ? '' : TRIES_NOTE.partial;
        const rows = attempts.map((a) => tryRow(a, attempts, complete)).join('');
        return `<section class="timeline task-tries" data-task="${esc(id)}" data-task-tries data-id="${esc(sessionId)}" data-end-words="${esc(JSON.stringify(END_WORDS))}" data-partial-note="${esc(TRIES_NOTE.partial)}" data-unlisted-note="${esc(TRIES_NOTE.unlisted)}"><span class="eyebrow">ONE TASK</span><h2 data-tries-heading>${complete && me && me.n ? `Try ${me.n} of ${attempts.length}` : 'Tries at this task'}</h2><p>This computer is one try at a task. Every try keeps the same task.</p><p><a class="button-secondary" href="${esc(actorUrl)}/tasks/${encodeURIComponent(id)}">Open the task</a></p><ol class="computer-list" data-tries-list>${rows}</ol><p class="fine-print" data-tries-note aria-live="polite"${note ? '' : ' hidden'}>${esc(note)}</p><script src="${TRIES_JS}" defer></script></section>`;
    };
    r.get('/computers/:id', async (req, res) => {
        const viewer = viewerOf(req); if (viewer.kind !== 'user') return res.redirect(303, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        try {
            const session = await run.get(tokenOf(req), req.params.id);
            // Plan 285: the machine it runs on, as the registry answers the person; a failed lookup says nothing about it.
            // Your own machine from /machines/:id; OpenVibe's from the public /nodes (the first answers only yours); a session with no
            // trust recorded (made before Run set it) tries yours first.
            const placed = isOpen(session) ? session.placement.machine : null;
            const trust = placed ? session.placement.trust : null;
            const own = () => machines.get(tokenOf(req), placed).then((x) => (x && x.machine) || null);
            const official = () => nodesOf().then((answer) => nodeOf(session, listOf(answer)));
            const lookup = () => (trust === 'user-owned' ? own() : trust ? official() : own().catch(() => null).then((m) => m || official()));
            const [control, timeline, snapshot, host] = await Promise.all([run.control(tokenOf(req), session.id), run.timeline(tokenOf(req), session.id), run.snapshot(tokenOf(req), session.id),
                placed && machines ? within(Promise.resolve().then(lookup)) : null]);
            const off = hostOffline(session, host, { charging: charging() });
            // The other tries at the same task (plan 283), from the person's own list; without the list, this try alone.
            const task = session.task_id ? attemptsOf(session, await listWithin(tokenOf(req))) : null;
            const presence = controlDisplay(control.lease);
            const billing = billingWords.line(session);
            const actions = (timeline.actions || []).map((a) => `<li><strong>${esc(a.action || a.kind)}</strong><span>${esc(a.actor.kind)} · ${esc(a.result)}${a.code ? ` · ${esc(a.code)}` : ''}</span><time>${esc(a.at)}</time></li>`).join('');
            const body = `<section class="page-intro"><a href="/"><i data-ov-icon="arrow-left" aria-hidden="true"></i> Your computers</a><div class="title-row"><div><span class="eyebrow"><span data-live-state>${esc(session.state)}</span> · ${esc(session.id)}</span><h1>${esc(kindName(session.kind))}</h1></div><form method="post" action="/computers/${encodeURIComponent(session.id)}/stop"><button class="button-danger" ${session.state === 'ended' ? 'disabled' : ''}>Stop computer</button></form></div><p>Placed by OpenVibe Run. <span data-live-machine>${esc(session.placement?.machine ? machineLabel(session.placement.machine, null) : 'Run is choosing a machine')}</span> · <span data-live-used>${esc(session.usage?.desk_seconds || 0)}</span> seconds used.</p><p class="fine-print" data-live-billing${billing ? '' : ' hidden'}>${esc(billing)}</p>${off ? `<p class="host-off" data-host-off data-cost="${off.cost}" role="status">${esc(off.note)}</p>` : ''}</section>
            <section class="screen-panel">${screenOf(session)}<div class="mode-panel"><span class="eyebrow">WHO HOLDS THE CONTROLS</span><h2 data-control-holder data-tone="${esc(presence?.tone || 'idle')}" data-expires="${esc(presence?.expires_ms || '')}">${esc(presence?.label || 'Controller unavailable')}</h2><p class="fine-print" data-control-detail>${esc(presence?.detail || '')}</p><form method="post" action="/computers/${encodeURIComponent(session.id)}/handoff"><button class="button-primary" ${session.state === 'ended' ? 'disabled' : ''}>Take over</button></form></div></section><section class="timeline"><span class="eyebrow">ACTIVITY</span><h2>Action timeline</h2><ol class="computer-list" data-live-timeline ${actions ? '' : 'hidden'}>${actions}</ol><p data-live-timeline-empty ${actions ? 'hidden' : ''}>No commands recorded yet.</p><p class="fine-print">${esc(snapshot.message || 'Snapshots are not available on this machine.')}</p></section>${task ? triesOf(session.id, task) : ''}`;
            send(res, { title: `Your ${kindName(session.kind).toLowerCase()}`, body, viewer, config, path: req.path });
        } catch (e) { send(res, { title: 'Computer unavailable', body: `<section class="page-intro"><h1>Computer unavailable</h1><p>${esc(e.message)}</p><a href="/">Back to your computers</a></section>`, viewer, config, path: req.path }, e.status || 503); }
    });
    r.post('/computers/:id/stop', async (req, res) => { try { await run.stop(tokenOf(req), req.params.id); res.redirect(303, '/'); } catch (e) { send(res, { title: 'Could not stop computer', body: `<h1>Could not stop computer</h1><p>${esc(e.message)}</p><a href="/">Back</a>`, viewer: viewerOf(req), config }, e.status || 503); } });
    r.post('/computers/:id/handoff', async (req, res) => {
        const viewer = viewerOf(req); if (viewer.kind !== 'user') return res.redirect(303, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        try { await run.take(tokenOf(req), req.params.id); res.redirect(303, `/computers/${encodeURIComponent(req.params.id)}`); }
        catch (e) { send(res, { title: 'Could not take over', body: `<h1>Could not take over</h1><p>${esc(e.message)}</p>`, viewer, config }, e.status || 503); }
    });
    r.get('/templates', async (req, res) => {
        const viewer = viewerOf(req);
        const href = viewer.kind === 'user' ? reviewHref : signInHref;
        const hour = prices ? await prices.hourNano() : null;
        const rate = `Hosted rate on OpenVibe's machines: ${cloudNow(hour, config)}.`;
        const cards = templates.map((t) => `<article class="template-card"><span class="template-mark">${esc(t.mark)}</span><h2>${esc(t.name)}</h2><p>${esc(t.text)}</p><p class="runs">Runs on ${esc(t.placement || 'OpenVibe workers.')}</p><p class="fine-print">${esc(t.retention || '')}</p><p class="fine-print">${esc(rate)}</p>${t.available ? `<a class="button-primary" href="${href(t.id)}">Choose ${esc(t.name)}</a>` : `<span class="availability">Not available yet. ${esc(t.eligibility || '')} <a href="/pricing">Eligibility and Pricing</a></span>`}</article>`).join('');
        send(res, { title: 'Computer templates', description: 'Computer templates: pick a browser template, review your machines and pricing, then start your computer.', body: `<section class="page-intro"><span class="eyebrow">START A BROWSER COMPUTER</span><h1>Templates</h1><p>Choose a browser template, then review your machines and pricing before starting. Each template describes the profile it starts with.</p></section><div class="template-grid">${cards}</div>`, viewer, config, path: '/templates' });
    });
    r.get('/pricing', async (req, res) => {
        const hour = prices ? await prices.hourNano() : null;
        const choices = pricing({ id: 'computer-pricing', title: 'Where your computer runs',
            tiers: [
                { name: 'Your Link machines', price: 'Free, with no time limit.' },
                { name: "OpenVibe's machines", price: `${priceText(hour, config)}.` },
            ],
            note: 'Your price stays. The price when you joined is the most you will pay; a lower price reaches everyone.',
            own: PRICING_OWN,
        });
        send(res, { title: 'Pricing', description: pricingDescription(hour, config), body: `<section class="page-intro"><span class="eyebrow">CLEAR BEFORE YOU START</span><h1>Pricing</h1><p>${esc(priceLine(config, hour))}</p></section>${choices}<p class="fine-print">The price comes from OpenVibe's public price list, <a href="https://billing.openvibe.network/prices">billing.openvibe.network/prices</a>. What we make goes back into OpenVibe.</p>`, viewer: viewerOf(req), config, path: '/pricing' });
    });
    r.get('/docs', (_req, res) => send(res, { title: 'Computer API docs', description: 'Computer API docs: start, stop and hand off computer sessions with your OpenVibe token; Run owns budgets, placement and session state.', body: `<section class="page-intro"><span class="eyebrow">BUILD ON COMPUTER</span><h1>API documentation</h1><p>Computer forwards each signed-in person's Network token to Run. Run owns budgets, placement and session state.</p><p class="resource-links"><a href="/openapi.json">OpenAPI 3.1</a> · <a href="/.well-known/agent.json">Agent descriptor</a></p></section><pre>GET  /api/v1/computers\nPOST /api/v1/computers\nGET  /api/v1/computers/{id}\nGET  /api/v1/computers/{id}/attempts\nPOST /api/v1/computers/{id}/stop\nPOST /api/v1/computers/{id}/screenshot\nPOST /api/v1/computers/{id}/act\nPOST /api/v1/computers/{id}/handoff</pre><p>Use a user Network token with the matching Run session capability. Computer does not use a service token on the person's behalf.</p>${DOCS_COMMANDS}`, viewer: viewerOf(_req), config, path: '/docs' }));
    r.get('/updates', (_req, res) => send(res, { title: 'Updates', description: 'What shipped on OpenVibe.Computer: browser sessions first; desktop, GPU and always-on sessions follow as placement arrives in Run.', body: '<section class="page-intro"><span class="eyebrow">UPDATES</span><h1>Computer is taking shape</h1><p>The first front door uses Run browser sessions. Desktop, GPU and always-on sessions follow as placement and templates arrive in Run.</p></section>', viewer: viewerOf(_req), config, path: '/updates' }));
    return r;
}
module.exports = { createPages };
