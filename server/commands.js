'use strict';
// The commands POST /computers/{id}/act sends: bot.command@1's screen, input and browser kinds, as Run takes them
// (run.session-control-request@1, without desk). The allowed values come from the pinned openvibe-contracts, never a
// copy. 12-28: a refused command answered 200 and the reason said only "must be equal to one of the allowed values";
// an agent that read the status thought the page opened. Now only ack is 200, and the reason names the values.
const contracts = require('openvibe-contracts');

const KINDS = ['screen', 'input', 'browser'];
const BOT_COMMAND = 'bot.command@1';
// Run puts the command on the session's own desk. A desk stands in while checking, so that input's seq (aimed at a
// desk picture) checks as Run will send it; it is never sent from here.
const SESSION_DESK = 'private';

const valueSchema = (kind) => contracts.schema(BOT_COMMAND).allOf.find((a) => a.if.properties.kind.const === kind).then.properties.value;
const fieldsOf = (kind) => Object.keys(valueSchema(kind).properties || {}).filter((k) => k !== 'desk');
const actionsOf = (kind) => ((valueSchema(kind).properties || {}).action || {}).enum || [null];

// One working example for every kind and action, as the docs, llms files and OpenAPI show them.
const ROUTINE = { name: 'Close the panel', version: 1, origin: 'https://en.wikipedia.org', steps: [{ id: 'close', do: 'press', key: 'Escape', expect: { text: 'Wikipedia' } }] };
const EXAMPLES = [
    { kind: 'browser', value: { action: 'open', url: 'https://en.wikipedia.org/' }, says: 'open a page' },
    { kind: 'browser', value: { action: 'read' }, says: 'read the page: its address, title and text' },
    { kind: 'browser', value: { action: 'click', text: 'Talk' }, says: 'click the button or link showing a text (or selector: a CSS selector)' },
    { kind: 'browser', value: { action: 'fill', selector: 'input[name=search]', text: 'Ada Lovelace' }, says: 'type into a field' },
    { kind: 'browser', value: { action: 'press', key: 'Enter' }, says: 'press a key' },
    { kind: 'browser', value: { action: 'back' }, says: 'go back a page' },
    { kind: 'browser', value: { action: 'screenshot', max_width: 1024 }, says: 'a picture of the page' },
    { kind: 'browser', value: { action: 'routine', routine: ROUTINE, inputs: {} }, says: 'replay an approved routine (link.browser-routine@1) on the page in front' },
    { kind: 'browser', value: { action: 'close' }, says: 'close the browser' },
    { kind: 'screen', value: { max_width: 1024 }, says: 'a picture of the whole screen (the same as POST /screenshot)' },
    { kind: 'input', value: { action: 'move', x: 640, y: 400, width: 1280, height: 800 }, says: 'move the mouse to x, y in the picture you last saw' },
    { kind: 'input', value: { action: 'click', x: 640, y: 400, width: 1280, height: 800 }, says: 'click at x, y' },
    { kind: 'input', value: { action: 'double_click', x: 640, y: 400, width: 1280, height: 800 }, says: 'double-click at x, y' },
    { kind: 'input', value: { action: 'right_click', x: 640, y: 400, width: 1280, height: 800 }, says: 'right-click at x, y' },
    { kind: 'input', value: { action: 'scroll', dy: 3 }, says: 'scroll down 3 clicks (negative scrolls up)' },
    { kind: 'input', value: { action: 'type', text: 'hello' }, says: 'type into whatever has focus' },
    { kind: 'input', value: { action: 'key', keys: 'ctrl+a' }, says: 'press a key or chord' },
];

// What POST /computers starts, one example each (run.session-create-request@1's kinds). A desktop is driven with screen
// and input only: Run answers a browser command on it 422 run.session.kind_mismatch.
const CREATE_KINDS = ['browser', 'desktop'];
const DESKTOP_KINDS = ['screen', 'input'];
const STARTS = [
    { body: { kind: 'browser' }, says: 'a browser computer (the default): screen, input and browser commands' },
    { body: { kind: 'desktop' }, says: 'a whole desktop, with its own apps, a browser window and a terminal: screen and input commands only, a browser command answers 422 run.session.kind_mismatch. It starts on a machine that lends desktops to you, such as your own computer with Link and desktops switched on. This API approves no price, so a desktop that would cost money (on OpenVibe\'s machines) does not start from it; Run\'s answer says why' },
];
const startLines = () => STARTS.map((x) => `${x.body.kind}: ${x.says}. ${JSON.stringify(x.body)}`);

/** Why a command cannot be sent, in one sentence that names what is allowed; null when it can. */
function invalidReason(kind, value) {
    if (!KINDS.includes(kind)) return `kind must be one of ${KINDS.join(', ')}`;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `value must be an object, for example ${JSON.stringify(EXAMPLES.find((e) => e.kind === kind).value)}`;
    if (Object.hasOwn(value, 'desk')) return 'leave out desk: a command always goes to this computer\'s own desk';
    const check = contracts.validate(BOT_COMMAND, { type: 'command', kind, value: { ...value, desk: SESSION_DESK } });
    if (check.valid) return null;
    const e = check.errors[0] || { path: '/value', message: 'is not valid' };
    const props = valueSchema(kind).properties || {};
    const field = (String(e.path).match(/^\/value\/([^/]+)$/) || [])[1];
    const missing = (String(e.message).match(/required property '([^']+)'/) || [])[1];
    if (field && props[field] && props[field].enum && /allowed values/.test(e.message)) return `${field} must be one of ${props[field].enum.join(', ')}`;
    if (missing && e.path === '/value') return `${kind}${value.action ? ` ${value.action}` : ''} needs ${missing}`;
    const extra = e.path === '/value' && /additional properties/.test(e.message) && Object.keys(value).find((k) => !props[k]);
    if (extra) return `${extra} is not a ${kind} field: use ${fieldsOf(kind).join(', ')}`;
    return `${String(e.path).replace(/^\/value\/?/, '') || 'value'} ${e.message}`;
}

// What a result other than ack means over HTTP (bot.command-result@1): the same fields, as problem+json.
const TITLES = {
    422: 'The command is not valid', 409: 'The computer refused the command', 503: 'The command did not reach the computer',
    502: 'The computer could not do the command', 504: 'The computer did not answer in time',
};
const RETRY_AFTER_S = 5;
function statusOf(out) {
    if (!out || typeof out.result !== 'string' || out.result === 'ack') return 200;
    if (out.code === 'bot.invalid_input' || out.code === 'run.session.invalid') return 422;
    if (out.delivery === 'not_delivered' && out.state !== 'ended') return 503;
    return { refused: 409, pending: 409, nack: 502, expired: 504 }[out.result] || 502;
}
function answer(res, out) {
    const status = statusOf(out);
    if (status === 200) return res.json(out);
    if (status === 503) res.set('Retry-After', String(RETRY_AFTER_S));
    res.status(status).type('application/problem+json').json({
        type: 'about:blank', title: TITLES[status], status, detail: out.reason || TITLES[status],
        ...out, code: out.code || `computer.command.${out.result}`,
    });
}
function refuseInvalid(res, reason) {
    res.status(422).type('application/problem+json').json({
        type: 'about:blank', title: TITLES[422], status: 422, detail: reason, code: 'computer.command.invalid',
        result: 'refused', reason, delivery: 'not_delivered', retry: { safe: true, reason: 'Nothing was sent: fix the command and send it again' },
    });
}

/** What to do about a 403 run.session.control_held, from the lease as Run holds it now. */
async function controlHeldDetail(run, token, id) {
    const lease = await Promise.resolve().then(() => run.control(token, id)).then((c) => c && c.lease, () => null);
    const h = lease && lease.holder;
    const lapsed = !h || h.kind === 'nobody' || (lease.expires_ms != null && lease.expires_ms <= Date.now());
    const why = lapsed ? 'Your hold on the controls ran out: it lasts one minute after your last command.'
        : `${h.kind === 'ai' ? 'An agent' : 'Someone else'} holds the controls now.`;
    return `${why} Take them back with POST /api/v1/computers/${id}/handoff, then send the command again.`;
}

// The docs: every kind and action, what the answers mean, when a computer is ready, and a whole session in curl.
const commandLines = () => EXAMPLES.map((e) => `${e.kind}${e.value.action ? ` ${e.value.action}` : ''}: ${e.says}. ${JSON.stringify({ kind: e.kind, value: e.value })}`);
const ANSWERS = [
    '200: the computer did it (result ack); a picture or a page comes back in data.',
    '422: the command is not valid; detail names what is allowed. Nothing ran.',
    '409: the computer refused it (result refused), for example the session has ended.',
    '503: it did not reach the computer; nothing ran. Wait Retry-After seconds and send it again.',
    '502: the computer could not do it (result nack); detail says why.',
    '504: no answer in time. It may have run: read the page before you repeat it.',
    '403 run.session.control_held: you do not hold the controls. They last one minute after your last command; POST /handoff takes them back.',
];
const READY = 'state running means Run has placed the computer; its browser can need a few seconds more. Run cannot tell before the browser answers, so take a picture first (POST /screenshot): a 200 means it is ready, a 502, 503 or 504 means wait two seconds and try again.';
const CURL = [
    'API=https://openvibe.computer/api/v1; AUTH="authorization: Bearer $OV_TOKEN"; JSON="content-type: application/json"',
    'ID=$(curl -s -X POST $API/computers -H "$AUTH" -H "$JSON" -d \'{"kind":"browser"}\' | jq -r .id)',
    'curl -s $API/computers/$ID -H "$AUTH" | jq -r .state    # repeat until running',
    'curl -s -X POST $API/computers/$ID/screenshot -H "$AUTH" -H "$JSON" -d \'{}\'    # 200 when the browser is ready',
    ...['open', 'read', 'fill', 'press', 'click', 'screenshot'].map((a) => EXAMPLES.find((e) => e.kind === 'browser' && e.value.action === a))
        .map(({ kind, value }) => `curl -s -X POST $API/computers/$ID/act -H "$AUTH" -H "$JSON" -d '${JSON.stringify({ kind, value })}'`),
    'curl -s -X POST $API/computers/$ID/stop -H "$AUTH" -H "$JSON" -d \'{}\'',
].join('\n');
const docsText = () => ['Start (POST /api/v1/computers):', ...startLines(), 'Commands (POST /api/v1/computers/{id}/act):', ...commandLines(), `On a desktop: ${DESKTOP_KINDS.join(' and ')} only.`, 'Answers:', ...ANSWERS, `Ready: ${READY}`, 'From start to stop:', CURL].join('\n');

// /openapi.json: the static description, with Act's value filled from the contract and an example of each command.
function docValue(kind) {
    const v = structuredClone(valueSchema(kind));
    for (const k of ['desk', 'origins']) delete v.properties[k];
    if (v.properties.routine) v.properties.routine = { type: 'object', description: v.properties.routine.description + ' (link.browser-routine@1)' };
    if (kind === 'input') { delete v.if; delete v.then; }
    return v;
}
function openapi(doc) {
    const out = structuredClone(doc);
    out.components.schemas.Act = {
        ...out.components.schemas.Act,
        oneOf: KINDS.map((kind) => ({ properties: { kind: { const: kind }, value: docValue(kind) } })),
        examples: EXAMPLES.map(({ kind, value }) => ({ kind, value })),
    };
    out.paths['/computers'].post.requestBody.content['application/json'].examples = Object.fromEntries(
        STARTS.map(({ body, says }) => [body.kind, { summary: says, value: body }]));
    out.paths['/computers/{id}/act'].post.requestBody.content['application/json'].examples = Object.fromEntries(
        EXAMPLES.map(({ kind, value, says }) => [`${kind}-${value.action || 'picture'}`, { summary: says, value: { kind, value } }]));
    return out;
}

module.exports = { KINDS, CREATE_KINDS, DESKTOP_KINDS, STARTS, startLines, EXAMPLES, ANSWERS, READY, CURL, actionsOf, invalidReason, statusOf, answer, refuseInvalid, controlHeldDetail, commandLines, docsText, openapi };
