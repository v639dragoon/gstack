import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

test('Step 11 binds one ordinary adversarial review row to the governed read and stores its run and cycle', () => {
  const section = readFileSync(new URL('../ship/sections/adversarial.md', import.meta.url), 'utf8');
  expect(section).toContain('ordinary `adversarial-review` log row using the bound PASS_START');
  expect(section).toContain('save the carried `run_id`, `cycle`, resolved `model` and `effort` from the dispatch ledger');
});
