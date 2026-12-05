// Context-group hints, published on each tool as `_meta.mint` (the mcp-host
// context-groups contract, held in `@chrischall/mcp-utils/mint`). Inert data:
// a host that does not read them sees an extra `_meta` key and nothing else.
// The confirm-gated writes take theirs through `defineWrite({ _meta })`.
//
// Every tool here is in the `health` group. `subject` is never set: one portal
// login is one patient, so there is no set of subjects to list at start.
// `aliases` are the words a person says — lowercase, at most 8, each at most
// 40 chars.

import { mintMeta } from '@chrischall/mcp-utils/mint';

/** `_meta` for an InSync tool. */
export const healthMeta = mintMeta('health');
