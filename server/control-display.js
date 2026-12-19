'use strict';

// Owner console only. Project the existing lease; no watcher roster, host metadata or command payloads.
function controlDisplay(lease) {
    const holder = lease?.holder;
    if (!holder) return null;
    if (holder.kind === 'nobody') return { label: 'Controls are free', tone: 'idle', detail: '' };
    if (!['ai', 'person'].includes(holder.kind) || typeof holder.subject !== 'string' || !holder.subject) return null;
    const subject = holder.subject.slice(0, 200);
    const expires = lease.expires_ms;
    const validExpiry = Number.isSafeInteger(expires) && expires > 0 && expires < 8.64e15;
    if (expires != null && (!validExpiry || expires <= Date.now())) return null;
    // A fixed CSS palette, never an identifier as a class name or colour.
    const bucket = Array.from(subject).reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 0) % 4;
    return { label: (holder.kind === 'ai' ? 'AI' : 'person') + ' · ' + subject,
        tone: holder.kind === 'ai' ? 'agent-' + bucket : 'person',
        detail: (Number.isSafeInteger(lease.seq) ? 'Lease ' + lease.seq : 'Lease') + (validExpiry ? ' · expires ' + new Date(expires).toISOString() : ''),
        expires_ms: validExpiry ? expires : null };
}
module.exports = { controlDisplay };
