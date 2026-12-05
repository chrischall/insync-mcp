// End-to-end boot guard (the mcp-utils /test kit's `defineServerBootSuite`).
// Unit tests mock the transport, so they cannot catch the two failures that
// actually ship broken: an eager top-level import of an esbuild-externalized
// dep (ERR_MODULE_NOT_FOUND the moment a host spawns the bundle, before it
// answers `initialize`), and a `bin` pointing at a path the build never emits.
// The suite spawns the REAL built artifact — once from the repo, once copied
// alone into a temp dir with no node_modules (the .mcpb runtime) — and runs the
// handshake an MCP host runs at install time.
//
// package.json `bin` is dist/bundle.js — the build is `tsc --noEmit` plus the
// bundle, so there is no separate tsc-emitted entrypoint to test.
import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

const ROOT = join(import.meta.dirname, '..');

// Lower bound, not an exact count: PR CI runs the branch merged with main, so a
// hardcoded count breaks the moment another PR adds a tool. The roster is pinned
// exactly by index.test.ts; this only guards that the built artifact serves it.
// A read tool, the confirm-gated write, and the healthcheck — the three kinds of
// tool this server registers — must all be present.
const common = {
  root: ROOT,
  bin: 'dist/bundle.js',
  bundle: 'dist/bundle.js',
  minTools: 18,
  mustInclude: ['insync_list_medications', 'insync_upload_insurance_card', 'insync_healthcheck'],
} as const;

// Credentials pin the bridge-less (server) path, which binds no port and
// touches no network until a tool is called — so tools/list is clean.
defineServerBootSuite({
  ...common,
  title: 'server boot (built artifacts, bridge-less)',
  env: {
    INSYNC_PORTAL: 'https://boot-test.insynchcs.com',
    INSYNC_USERNAME: 'boot-test-user',
    INSYNC_PASSWORD: 'boot-test-pass',
    INSYNC_WS_PORT: '39733',
  },
});

// No credentials: the browser-bridge path. It must still answer tools/list.
// INSYNC_WS_PORT keeps it off the shared fleet concentrator port (37149).
defineServerBootSuite({
  ...common,
  title: 'server boot (built artifacts, bridged)',
  env: { INSYNC_PORTAL: 'https://boot-test.insynchcs.com', INSYNC_WS_PORT: '39734' },
  blankEnv: ['INSYNC_USERNAME', 'INSYNC_PASSWORD', 'INSYNC_TRANSPORT'],
});
