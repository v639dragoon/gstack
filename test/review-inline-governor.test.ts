import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { runGeneration } from '../scripts/gen-skill-docs';

test('/review renders its upstream flow on every host without governor assets', async () => {
  const result = await runGeneration({ host: 'all', dryRun: true });
  expect(result.artifacts.some(a => /(?:^|\/)gstack-review\/governor-structured\.md$/.test(a.relativePath))).toBe(false);
  expect(existsSync(new URL('../review/sections/governor.md', import.meta.url))).toBe(false);
  const skill = readFileSync(new URL('../review/SKILL.md', import.meta.url), 'utf8');
  expect(skill).not.toContain('sections/governor.md');
  expect(skill).toContain('sections/review-army.md');
});
