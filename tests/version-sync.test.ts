import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReleaseFiles, versionSyncTest } from '@chrischall/mcp-utils/test';
import { VERSION } from '../src/version.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

describe('version sync', () => {
  it('the VERSION the server reports matches package.json', () => {
    expect(VERSION).toBe(pkgVersion);
  });

  it('every x-release-please-version marker in src matches package.json', () => {
    expect(
      versionSyncTest({ srcDir: join(ROOT, 'src'), pkgPath: join(ROOT, 'package.json') })
    ).toEqual([]);
  });

  // The manifests are only kept in step by release-please's `extra-files`
  // registration. A file that carries the version but is missing from that list
  // drifts silently at the next release, so this is the thing that fails the
  // release PR's CI when the registration is wrong.
  it('every version-bearing file matches package.json and is registered with release-please', () => {
    expect(checkReleaseFiles({ root: ROOT, versionFiles: ['src/version.ts'] })).toEqual([]);
  });

  it('is configured so the first release is 0.1.0, not 1.0.0', () => {
    const cfg = readJson('release-please-config.json').packages['.'];
    // With no prior tag release-please applies its initial-release default and
    // proposes 1.0.0 — a brand-new server advertising a stable API it has not
    // earned. `initial-version` pins the first release. Deliberately NOT
    // asserted: that the manifest still reads its 0.0.0 seed — advancing it is
    // release-please's job, so pinning it would fail the first release PR.
    expect(cfg['initial-version']).toBe('0.1.0');
    // Pre-1.0, a breaking change bumps the minor rather than declaring 1.0.0.
    expect(cfg['bump-minor-pre-major']).toBe(true);
  });
});
