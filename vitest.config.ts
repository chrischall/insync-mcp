import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

// Coverage-enforced: `npm run test:coverage` fails on any regression below
// 100%. Genuinely-unreachable defensive branches are excluded inline with
// `/* v8 ignore next */`. The bare `npm test` stays coverage-free for fast
// local iteration. `**/worktrees/**` keeps nested checkouts of this repo out
// of the run (the preset already excludes `.claude/**`).
export default defineFleetConfig({
  coverage100: true,
  exclude: ['**/worktrees/**'],
});
