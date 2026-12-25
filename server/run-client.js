'use strict';
class RunError extends Error {
    constructor(status, body) { super(body.detail || body.title || `Run returned ${status}`); this.status = status; this.code = body.code || 'run.upstream_error'; this.body = body; }
}

function createRunClient({ baseUrl, fetchImpl = globalThis.fetch }) {
    async function request(token, path, { method = 'GET', body, signal } = {}) {
        const res = await fetchImpl(`${baseUrl}/api/v1${path}`, {
            method, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new RunError(res.status, data);
        return data;
    }
    return {
        list: (token, query = '', { signal } = {}) => request(token, `/sessions${query}`, { signal }),
        get: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}`),
        create: (token, body) => {
            const { template, ...payload } = body || {};
            return request(token, `/sessions${template ? `?template=${encodeURIComponent(template)}` : ''}`, { method: 'POST', body: payload });
        },
        stop: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}/end`, { method: 'POST', body: {} }),
        command: (token, id, body) => request(token, `/sessions/${encodeURIComponent(id)}/commands`, { method: 'POST', body }),
        control: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}/control`),
        take: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}/control/take`, { method: 'POST', body: {} }),
        timeline: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}/timeline`),
        snapshot: (token, id) => request(token, `/sessions/${encodeURIComponent(id)}/snapshot`),
        // The newest frame of the session's desk (Run: at most once a second, at most 640 px wide), as bytes.
        still: async (token, id) => {
            const res = await fetchImpl(`${baseUrl}/api/v1/sessions/${encodeURIComponent(id)}/still`, { headers: { authorization: `Bearer ${token}`, accept: 'image/*' }, signal: AbortSignal.timeout(8000) });
            if (!res.ok) throw new RunError(res.status, await res.json().catch(() => ({})));
            const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').split(';')[0].trim().toLowerCase();
            return { type, bytes: Buffer.from(await res.arrayBuffer()) };
        },
    };
}
module.exports = { createRunClient, RunError };
