import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { DATA_DIR } from '../helpers.js';
import { makeTestApp, callTool } from '../http.js';

/**
 * Replays every example in data/sample_calls.json against a fresh service.
 * search_faqs is checked the way the sample's note describes: the expected
 * entry must come first; further relevant entries are allowed.
 */
const samples = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sample_calls.json'), 'utf8'));

describe('sample_calls.json conformance', () => {
  it.each(samples.map((sample) => [sample.tool, sample]))(
    'should_match_the_documented_response_for_%s',
    async (_tool, sample) => {
      const { app } = makeTestApp();
      const { caller_id, role, args } = sample.request;
      const res = await callTool(app, sample.tool, caller_id, role, args);

      if (sample.tool === 'search_faqs') {
        expect(res.body.ok).toBe(true);
        expect(res.body.data.results[0]).toEqual(sample.response.data.results[0]);
      } else {
        expect(res.body).toEqual(sample.response);
      }
    },
  );
});
