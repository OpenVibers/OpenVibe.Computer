'use strict';

const seo = require('openvibe-shared/seo');

function llmsText({ name, summary, commandDocs }) {
    return seo.llmsTxt({
        name,
        summary,
        base: 'https://openvibe.computer',
        details: '- [Templates](/templates)\n- [Pricing](/pricing)\n- [API docs](/docs)\n- [OpenAPI](/openapi.json)\n- [Agent descriptor](/.well-known/agent.json)\n- [Full text for language models](/llms-full.txt)\n\n## Computer commands\n\n' + commandDocs,
        agents: true,
        // Keep the existing public docs as written. Only the shared public-site directory is new.
        // A titled section overrides the corresponding generated section; an empty one renders nothing.
        sections: [{ title: 'For AI agents', links: [] }, { title: 'What an agent can do here', links: [] }],
    });
}

module.exports = { llmsText };
