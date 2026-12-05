import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { checkManifestRoster } from '@chrischall/mcp-utils/test';
import { readToolRoster } from './_tools.js';

describe('manifest.json tools', () => {
  // Both directions: a tool registered but absent from manifest.json is callable
  // by name yet invisible to an mcpb host; one listed but unregistered promises
  // a tool the server does not serve. `insync_healthcheck` is registered by the
  // index alongside the read modules, so it belongs in the manifest too.
  it('equals the registered roster in both directions, every tool described', () => {
    const registered = [...readToolRoster(), 'insync_healthcheck'];
    expect(checkManifestRoster({ root: join(import.meta.dirname, '..'), registered })).toEqual([]);
  });
});
