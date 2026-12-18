'use strict';

const legacy = require('../public/.well-known/agent.json');

const descriptor = {
    id: 'computer',
    name: legacy.name,
    home: legacy.url,
    purpose: legacy.description,
    docs: legacy.documentation,
    openapi: legacy.openapi,
    api: '/api/v1/computers',
    policy: {
        auth: ['bearer'],
        rateLimit: 'Computer does not publish a separate per-minute API quota; Run manages session budgets.',
    },
};

module.exports = { descriptor, legacy };
