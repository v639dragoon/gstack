/** D1 (2026-09-30): upstream audit contract; fork attempt telemetry survives. */
import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
const ROOT = path.resolve(import.meta.dir, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf-8');
describe('document-release audit telemetry (D1)', () => {
  const content = read('ship/sections/documentation.md');
  test('audit follows upstream input-based reentry and blocked recovery', () => {
    expect(content).toContain('What to audit goes by what changed, never by how many audits ran.');
    expect(content).toContain('Nothing changed since the finished audit: launch no child.');
    expect(content).toContain('When it fails the same way again with nothing changed in between');
    expect(content).toContain("--carry-stopped <the stopped audit's Prepare snapshot>");
    expect(content).toContain('stop for repair (recommended), or ship with the specific named');
    expect(read('ship/sections/release-prep.md')).toContain('Step 14.5: Documentation audit');
    expect(read('ship/sections/pr-body.md')).not.toContain('Documentation sync (via subagent');
  });
  test('every attempt including failure writes best-effort audit metadata', () => {
    expect(content).toContain('on every failed launch, invalid output or blocked recovery');
    for (const field of ['gate":"doc-release', 'audit_id', 'attempt', 'status', 'files_updated_count', 'documentation_section', 'fix_cycle', 'rerun_cause', 'doc_impact_would_dispatch', 'false_negative']) expect(content).toContain(field);
    expect(content).toContain('error if blocked or invalid');
    expect(content).toContain('Telemetry failure never changes the audit gate');
    expect(content).toContain('"attempt":{actual attempt number}');
    expect(content).not.toContain('doc_commit');
    expect(content).not.toContain('redispatch_would_skip');
    expect(content).not.toContain('"pushed"');
  });
  test('audit accounting uses the carried cycle without replacing attempt telemetry', () => {
    const governor = read('ship/sections/governor.md');
    expect(governor).toContain('verdict "$RUN_ID" <gate> <clean|issues_found|error|timeout> --cycle "$CYCLE"');
    expect(content).toContain('"rerun_cause":{null initially, "audit-repair" on retry or "fix-loop" after a fixing cycle}');
  });
});
