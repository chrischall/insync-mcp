import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// skills/insync-fpx/references/fpx-setup.md is a verbatim copy of the shared
// fpx setup reference that @fetchproxy/cli ships (a published .skill must be
// self-contained, so it cannot link into node_modules). A @fetchproxy/cli bump
// that changes the text fails here until the copy is refreshed:
//   cp node_modules/@fetchproxy/cli/skill-reference/SETUP.md skills/insync-fpx/references/fpx-setup.md
const ROOT = join(import.meta.dirname, '..');
// The package's `exports` exposes only its JS entry, so read the file by path.
const cliDir = join(ROOT, 'node_modules', '@fetchproxy', 'cli');

describe('fpx skill setup reference', () => {
  it('is an exact copy of the one @fetchproxy/cli ships', () => {
    const shipped = readFileSync(join(cliDir, 'skill-reference', 'SETUP.md'), 'utf8');
    const copy = readFileSync(join(ROOT, 'skills/insync-fpx/references/fpx-setup.md'), 'utf8');
    expect(copy).toBe(shipped);
  });

  it('is linked from the skill', () => {
    expect(readFileSync(join(ROOT, 'skills/insync-fpx/SKILL.md'), 'utf8')).toContain('references/fpx-setup.md');
  });
});
