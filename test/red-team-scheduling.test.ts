import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

test('the ship Red Team stays in the staged loop and receives the outstanding findings', () => {
  const section = readFileSync(new URL('../ship/sections/review-army.md', import.meta.url), 'utf8');
  expect(section).toContain('on `DISPATCH: red-team`');
  expect(section).toContain('the brief file on its `READER:` line, unchanged');
  expect(section).toContain('lists every finding still');
  expect(section).toContain('the reply answers each one');
  expect(section).toContain('stage --stage red-team');
  expect(section).toContain('model: "sonnet"');
});
