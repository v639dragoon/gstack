/**
 * The compact /ship workflow has no persistent running marker. The context
 * hooks must ignore old ship records and keep their normal handoff behavior.
 */
export function shipInProgress(_cwd: string): boolean {
  return false;
}
