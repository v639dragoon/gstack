import * as fs from 'fs';
import * as path from 'path';
/**
 * The command name a skill is registered under: `gstack-<skill>` under
 * `./setup --prefix`, `<skill>` otherwise. Read from the name: line of the
 * checkout's <skill>/SKILL.md, which setup patches in prefix mode, so a hook
 * message never names a command the host did not register.
 */
export function installedCommand(root: string, skill: string): string {
  try {
    const m = /^name:\s*([A-Za-z0-9_-]+)\s*$/m.exec(fs.readFileSync(path.join(root, skill, 'SKILL.md'), 'utf8').slice(0, 2000));
    if (m) return m[1];
  } catch {
    /* fall through to the plain name */
  }
  return skill;
}
