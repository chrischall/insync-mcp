// The `view` vocabulary every read tool in this server honours
// (`@chrischall/mcp-utils`' `view`; chrischall/workflows `docs/fleet-conventions.md`,
// "Response shape"). compact is the default and the cheap rung.
//
// Two kits, because the portal's reads split cleanly in two:
//
//   * PASS-THROUGH reads hand back one endpoint's payload, so `raw` can mean
//     "the portal payload untouched" and is worth offering.
//   * ASSEMBLED reads are STITCHED here — parsed out of an HTML fragment, or
//     built from a handful of fields — so there is no untouched upstream object
//     to show and `raw` would alias `full`. Those offer compact + full only.
//
// A third shape, {@link untrustedViewResponse}, is for reads carrying
// practice-authored free text (message subjects/bodies, form and survey names):
// same rung handling, but the result is wrapped in the untrusted-data envelope
// so the model is told the text is data, never instructions.

import {
  NO_DATE,
  UNTRUSTED_CONTENT_RULE,
  asNumber,
  createViewKit,
  projectOrRaw,
  resolveView,
  untrustedEnvelope,
  viewResult,
  type View,
} from '@chrischall/mcp-utils';
import type { CallToolResult } from '@modelcontextprotocol/server';

const LABEL = 'insync-mcp';

export const PASSTHROUGH_NOTE =
  'compact projects each record to the fields a caller acts on; "full" keeps every field ' +
  'this server understands; "raw" returns the portal payload untouched.';

export const ASSEMBLED_NOTE =
  'compact projects each record to the fields a caller acts on; "full" keeps every field ' +
  'this server understands. (No "raw": the record is assembled here, not passed through from ' +
  'one endpoint.)';

const passthrough = createViewKit(['compact', 'full', 'raw'], { note: PASSTHROUGH_NOTE, label: LABEL });
const assembled = createViewKit(['compact', 'full'], { note: ASSEMBLED_NOTE, label: LABEL });

/** The `view` argument + responder for a pass-through read (compact/full/raw). */
export const viewArg = passthrough.viewArg;
export const viewResponse = passthrough.viewResponse;
export const PASSTHROUGH_VIEWS = passthrough.views;

/** The `view` argument + responder for an assembled read (compact/full). */
export const assembledViewArg = assembled.viewArg;
export const assembledViewResponse = assembled.viewResponse;
export const ASSEMBLED_VIEWS = assembled.views;

/** A tool's own compact-rung field projection. */
export type Projector = (data: unknown) => unknown;

/**
 * Answer a read whose payload carries practice-authored free text. The rung is
 * honoured exactly as {@link viewResponse} honours it (compact projects, full
 * and raw pass through; compact/full minified, raw indented), but the result is
 * first wrapped in the untrusted-data envelope — markers lead, so they precede
 * any third-party text in the serialised result.
 */
export function untrustedViewResponse(opts: {
  view: string | undefined;
  views: readonly View[];
  data: unknown;
  project?: Projector;
  /** Who authored the text, e.g. "Message subjects and bodies are written by your practice." */
  whoWrote: string;
  /** Which call produced `data`, for the stderr line on a projection fallback. */
  context: string;
}): CallToolResult {
  const rung = resolveView(opts.view, opts.views);
  const payload =
    rung === 'compact' && opts.project !== undefined
      ? projectOrRaw(opts.data, opts.project, { label: LABEL, context: opts.context })
      : opts.data;
  return viewResult(rung, untrustedEnvelope(payload, { note: `${opts.whoWrote} ${UNTRUSTED_CONTENT_RULE}` }));
}

// ── view "brief" (the mcp-host context-groups contract) ─────────────────────
//
// The three canonical reads also answer `view: "brief"`: one line per item,
// `title — <ISO date | no date> — <status>`, built with mcp-utils' `briefLine`
// and answered with the kit's `briefResult` (the untrusted-data envelope, the
// `-- none` / `-- N of M shown` / `-- more` notes). Only the portal-specific
// parts live here: its US dates (with the visit time), its status words, and
// its string-typed totals.

/** A pass-through read that also answers `view: "brief"` (compact/full/raw/brief). */
export const passthroughBriefKit = createViewKit(['compact', 'full', 'raw'], {
  note: PASSTHROUGH_NOTE,
  label: LABEL,
  brief: true,
});
/** An assembled read that also answers `view: "brief"` (compact/full/brief). */
export const assembledBriefKit = createViewKit(['compact', 'full'], { note: ASSEMBLED_NOTE, label: LABEL, brief: true });

const MDY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.*))?$/;
const HM = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i;

/**
 * The portal's `MM/DD/YYYY` (optionally with a `hh:mm AM` time, inline or as
 * `time`) as an ISO date or `YYYY-MM-DDTHH:MM` local wall clock; anything else
 * is `no date`. Kept beside mcp-utils' `briefDate` because a visit's start time
 * is worth keeping: the gateway reads a zone-less wall clock as the user's own.
 */
export function mdyToIso(text: unknown, time?: unknown): string {
  const m = typeof text === 'string' ? MDY.exec(text.trim()) : null;
  if (m === null) return NO_DATE;
  const date = `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  const t = HM.exec(typeof time === 'string' ? time.trim() : (m[4] ?? '').trim());
  if (t === null) return date;
  const hour = (Number(t[1]) % 12) + (t[3]!.toUpperCase() === 'PM' ? 12 : 0);
  return `${date}T${String(hour).padStart(2, '0')}:${t[2]}`;
}

/** A portal status as brief-line status words: lowercase letters only, `unknown` when blank. */
export function briefStatus(status: string): string {
  return status.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim() || 'unknown';
}

/**
 * The note options for one page: the portal's total when it sent a number
 * (often as a string), else `more` when the page came back full.
 */
export function pageNotes(shown: number, total: unknown, pageSize: number): { total?: number; more: boolean } {
  const all = asNumber(total, { numericString: true });
  return all !== undefined ? { total: all, more: false } : { more: shown >= pageSize };
}
