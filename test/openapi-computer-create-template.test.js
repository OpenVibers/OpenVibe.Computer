'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { components } = require('../public/openapi.json');

test('ComputerCreate documents its optional template choice without opening the schema', () => {
    const schema = components.schemas.ComputerCreate;
    assert.deepEqual(schema.properties.template, {
        type: 'string', enum: ['browser', 'kept-browser', 'throwaway'],
    });
    assert.equal(schema.additionalProperties, false);
    assert.ok(!(schema.required || []).includes('template'), 'template stays optional');
});
