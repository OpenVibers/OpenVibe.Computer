'use strict';
const { controlDisplay } = require('./control-display');
const { attemptsOf, LIST_QUERY } = require('./workspace');
const commands = require('./commands');
const express = require('express');

function createApi({ run, sso, machines = null }) {
    const r = express.Router();
    r.use(express.json({ limit: '64kb' }));
    const token = (req, res) => {
        const value = sso.extractToken(req);
        if (!value) { res.status(401).type('application/problem+json').json({ type: 'about:blank', title: 'Sign in required', status: 401, code: 'computer.auth.required' }); return null; }
        return value;
    };
    const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch((e) => {
        if (res.headersSent) return next(e);
        const status = Number(e.status) || 502;
        res.status(status).type('application/problem+json').json({ type: 'about:blank', title: e.message || 'Run request failed', status, code: e.code || 'computer.run_error', ...(e.detail ? { detail: e.detail } : {}) });
    });
    // Machines (plan §AD.15): your own computers through the OpenVibe Link and the shared nodes you may use, and desks
    // leased on them. Computer is their front door; the registry answers as the person (machines-client.js).
    const m = (fn) => wrap(async (req, res) => {
        if (!machines) return res.status(503).type('application/problem+json').json({ type: 'about:blank', title: 'Machines are not configured here', status: 503, code: 'computer.machines.unavailable' });
        const t = token(req, res); if (!t) return;
        return fn(t, req, res);
    });
    r.get('/machines', m(async (t, _req, res) => res.json(await machines.list(t))));
    r.get('/machines/:id', m(async (t, req, res) => res.json(await machines.get(t, req.params.id))));
    r.get('/machines/:id/desks', m(async (t, req, res) => res.json(await machines.desks(t, req.params.id))));
    r.get('/machines/:id/shares', m(async (t, req, res) => res.json(await machines.shares(t, req.params.id))));
    r.post('/machines/:id/desk-leases', m(async (t, req, res) => res.status(201).json(await machines.leaseCreate(t, req.params.id, req.body))));
    r.get('/machines/:id/desk-leases/:desk', m(async (t, req, res) => res.json(await machines.leaseGet(t, req.params.id, req.params.desk))));
    r.post('/machines/:id/desk-leases/:desk/commands', m(async (t, req, res) => res.json(await machines.leaseCommand(t, req.params.id, req.params.desk, req.body))));
    r.delete('/machines/:id/desk-leases/:desk', m(async (t, req, res) => { await machines.leaseEnd(t, req.params.id, req.params.desk); res.status(204).end(); }));
    r.get('/computers', wrap(async (req, res) => { const t = token(req, res); if (!t) return; res.json(await run.list(t, `?state=${encodeURIComponent(req.query.state || 'all')}&limit=${encodeURIComponent(req.query.limit || '20')}`)); }));
    r.post('/computers', wrap(async (req, res) => {
        const t = token(req, res); if (!t) return;
        // A browser (the default) or a whole desktop, as Run takes them (run.session-create-request@1). Run decides where a
        // desktop may run and refuses what it does not take (a template, an origin list). Nothing here approves a price:
        // Run's approved_hour_nano is never sent from this API, so a desktop that would cost money does not start from it.
        const { template, kind = 'browser', ...runBody } = req.body || {};
        if (!commands.CREATE_KINDS.includes(kind)) return res.status(422).type('application/problem+json').json({ type: 'about:blank', title: 'Unknown kind', status: 422, code: 'computer.kind.unsupported', detail: `kind is ${commands.CREATE_KINDS.join(' or ')}` });
        if (template && !['browser', 'kept-browser', 'throwaway'].includes(template)) return res.status(422).json({ code: 'computer.template.invalid', detail: 'Choose browser, kept-browser or throwaway.' });
        res.status(201).json(await run.create(t, { kind, ...(template ? { template } : {}), ...runBody }));
    }));
    r.get('/computers/:id', wrap(async (req, res) => { const t = token(req, res); if (!t) return; res.json(await run.get(t, req.params.id)); }));
    // Every try at this computer's task (plan 283), oldest first, from the caller's own sessions. No task: no tries.
    r.get('/computers/:id/attempts', wrap(async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const t = token(req, res); if (!t) return;
        const session = await run.get(t, req.params.id);
        // An answer that is not this computer (an empty or foreign body with a 200) is a failed read, never "no task".
        if (!session || typeof session !== 'object' || session.id !== req.params.id) throw Object.assign(new Error('Run did not answer with this computer'), { status: 502, code: 'computer.run_bad_answer' });
        const task = session.task_id ? attemptsOf(session, await run.list(t, LIST_QUERY)) : null;
        res.json(task || { task_id: null, complete: true, listed: true, attempts: [] });
    }));
    r.post('/computers/:id/stop', wrap(async (req, res) => { const t = token(req, res); if (!t) return; res.json(await run.stop(t, req.params.id)); }));
    // The session page's activity list, kept current by its screen script (12-13: it was drawn once, at load).
    r.get('/computers/:id/timeline', wrap(async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const t = token(req, res); if (!t) return;
        // Timeline is owner-only at Run. Do not look up the (guest-readable) lease until it succeeds.
        const log = await run.timeline(t, req.params.id);
        if (req.query.control !== '1') return res.json(log);
        const control = await run.control(t, req.params.id);
        res.json({ ...log, controller: controlDisplay(control.lease) });
    }));
    // A command's answer: 200 only for ack, anything else problem+json (commands.js). A 403 because the controls are
    // not the caller's says why and what to do (12-28: the first try after 74 idle seconds got a bare 403).
    const send = async (t, id, cmd, res) => {
        let out;
        try { out = await run.command(t, id, cmd); } catch (e) {
            if (e && e.code === 'run.session.control_held') e.detail = await commands.controlHeldDetail(run, t, id);
            throw e;
        }
        commands.answer(res, out);
    };
    // The live screen (UI note #653): the desk's newest picture through the person's own token. Only a picture
    // passes, and nothing keeps it.
    const STILL_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
    r.get('/computers/:id/still', wrap(async (req, res) => {
        const t = token(req, res); if (!t) return;
        const shot = await run.still(t, req.params.id);
        if (!STILL_TYPES.has(shot.type)) return res.status(502).type('application/problem+json').json({ type: 'about:blank', title: 'The screen did not answer with a picture', status: 502, code: 'computer.still.not_image' });
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        // Plan item 170: the screen skips a picture whose seq it already shows, and says when the desk is blank.
        if (shot.frame) {
            res.set('X-OV-Frame-Seq', String(shot.frame.seq));
            if (typeof shot.frame.blank === 'boolean') res.set('X-OV-Frame-Blank', String(shot.frame.blank));
        }
        res.type(shot.type).send(shot.bytes);
    }));
    r.post('/computers/:id/screenshot', wrap(async (req, res) => {
        const t = token(req, res); if (!t) return;
        const width = Math.min(1920, Math.max(320, Number(req.body?.max_width) || 1280));
        await send(t, req.params.id, { kind: 'screen', value: { max_width: width } }, res);
    }));
    r.post('/computers/:id/act', wrap(async (req, res) => {
        const t = token(req, res); if (!t) return;
        const { kind, value, id } = req.body || {};
        const invalid = commands.invalidReason(kind, value);
        if (invalid) return commands.refuseInvalid(res, invalid);
        await send(t, req.params.id, { kind, value, ...(id ? { id } : {}) }, res);
    }));
    r.post('/computers/:id/handoff', wrap(async (req, res) => {
        const t = token(req, res); if (!t) return;
        res.json(await run.take(t, req.params.id));
    }));
    return r;
}
module.exports = { createApi };
