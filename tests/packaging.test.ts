import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPackaging } from '@chrischall/mcp-utils/test';

const ROOT = join(import.meta.dirname, '..');

describe('packaging', () => {
  // The publish-time invariants that only fail once a tag exists (mcp-utils
  // /test kit): repository.url for provenance, public scoped access, `files`
  // shipping dist + skills + mint.yaml, the plugin's `mcpServers` key, the
  // `.mcp.json` npx launch, the server.json 100-char description and schema,
  // and the mcpb manifest schema. server.json and .claude-plugin must ship
  // too: an npm-sourced registration reads the published tarball.
  it('passes the fleet packaging checks', () => {
    expect(checkPackaging({ root: ROOT, requireFiles: ['server.json', '.claude-plugin'] })).toEqual([]);
  });

  it('points the plugin at the skills directory', () => {
    const plugin = JSON.parse(readFileSync(join(ROOT, '.claude-plugin/plugin.json'), 'utf8')) as { skills?: string };
    expect(plugin.skills).toBe('./skills/');
  });
});
