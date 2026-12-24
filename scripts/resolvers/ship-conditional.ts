/** Ship-only conditional bodies; shared resolvers keep their default bytes. */
import type { TemplateContext } from './types';
import { generateTestBootstrap } from './testing';
import { SECTION } from './sections';

function splitAt(text: string, marker: string): [string, string] {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`Ship conditional boundary missing: ${marker}`);
  return [text.slice(0, at), text.slice(at)];
}

export function shipBootstrapLead(ctx: TemplateContext): string {
  const [lead] = splitAt(generateTestBootstrap(ctx), '### B2. Research best practices');
  return lead + 'When (and only when) the bootstrap condition above holds:\n\n' + SECTION(ctx, ['test-bootstrap-body']);
}

export function shipBootstrapBody(ctx: TemplateContext): string {
  return splitAt(generateTestBootstrap(ctx), '### B2. Research best practices')[1];
}
