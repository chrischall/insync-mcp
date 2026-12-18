import { z } from 'zod';
import {
  IsoDate,
  McpToolError,
  NO_DATE,
  asNumber,
  asString,
  briefLine,
  briefWindowParams,
  inBriefWindow,
  shiftIsoDate,
  todayIso,
} from '@chrischall/mcp-utils';
import type { McpServer } from '@modelcontextprotocol/server';
import type { InsyncClient } from '../client.js';
import { READ, asRecord, asRecordArray, tidy } from './_shared.js';
import { healthMeta } from './hints.js';
import {
  PASSTHROUGH_NOTE,
  briefStatus,
  mdyToIso,
  pageNotes,
  passthroughBriefKit,
  viewArg,
  viewResponse,
} from '../view.js';

/**
 * One visit as `<type> with <provider> at <facility> — <ISO start> — <status>`,
 * at most 120 characters.
 */
export function appointmentBrief(a: Record<string, unknown>): string {
  const text = (v: unknown): string | undefined => asString(v, { trim: true });
  const parts = [text(a.VisitType) ?? 'Appointment'];
  const provider = text(a.Provider);
  if (provider !== undefined) parts.push(`with ${provider}`);
  const facility = text(a.FacilityName);
  if (facility !== undefined) parts.push(`at ${facility}`);
  return briefLine({
    title: parts.join(' '),
    date: mdyToIso(a.VisitDate, a.StartTime),
    status: briefStatus(text(a.VisitStatus) ?? 'scheduled'),
  });
}

/** ISO `YYYY-MM-DD` → the portal's `MM/DD/YYYY`. The schema has already validated it as a real calendar date. */
export function isoToMdy(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${month}/${day}/${year}`;
}

/** First and last day of the month containing `iso` (`YYYY-MM-DD`), as ISO dates. */
export function monthRange(iso: string): { from: string; to: string } {
  const [year, month] = iso.split('-');
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return { from: `${year}-${month}-01`, to: `${year}-${month}-${String(lastDay).padStart(2, '0')}` };
}

type Visit = Record<string, unknown>;
type VisitList = 'upcoming' | 'past';

/** The largest page the portal is asked for, and how many of them one range may read per list. */
const RANGE_PAGE_SIZE = 100;
const RANGE_MAX_PAGES = 10;

/** What makes two rows the same visit: the id, which the portal sends as a number or a string, else the whole row. */
function visitKey(row: Visit): string {
  const id = typeof row.VisitID === 'number' ? String(row.VisitID) : asString(row.VisitID, { trim: true });
  return id ?? JSON.stringify(row);
}

/**
 * How far reading one list got: all of it (`end`), as far as the range needs
 * (`edge`), or neither (`short`).
 */
type Reach = 'end' | 'edge' | 'short';

/**
 * Add to `visits` (keyed, so a visit seen twice counts once) the pages of one
 * list that a range needs. The portal's lists take no date filter, but they are
 * sorted by visit time (upcoming ascending, past descending), so reading stops
 * at the first page that ends beyond the range's far edge.
 */
async function readList(
  client: InsyncClient,
  list: VisitList,
  range: { start?: string; end?: string },
  visits: Map<string, Visit>,
): Promise<Reach> {
  let read = 0;
  for (let page = 1; page <= RANGE_MAX_PAGES; page++) {
    const raw = await client.listAppointments(list, { pageSize: RANGE_PAGE_SIZE, currentPage: page });
    const current = asRecord(asRecord(raw).currentAppointment);
    const rows = asRecordArray(current.Appointment);
    const total = asNumber(current.TotalRows, { numericString: true });
    if (!Array.isArray(current.Appointment)) return total === 0 ? 'end' : 'short';

    const before = visits.size;
    for (const row of rows) visits.set(visitKey(row), row);
    // A page that repeats an earlier one means the portal is not advancing.
    if (page > 1 && rows.length > 0 && visits.size === before) return 'short';
    read += rows.length;
    if (total === undefined ? rows.length < RANGE_PAGE_SIZE : read >= total) return 'end';

    const last = rows.map((row) => mdyToIso(row.VisitDate)).filter((date) => date !== NO_DATE).at(-1);
    if (last !== undefined) {
      const { start, end } = range;
      if (list === 'upcoming' ? end !== undefined && last > end : start !== undefined && last < start) return 'edge';
    }
    // An empty page short of the total: there is nothing more to ask for.
    if (page > 1 && rows.length === 0) return 'short';
  }
  return 'short';
}

/**
 * Every visit dated inside an inclusive range, oldest first. Without `when` the
 * range decides which lists hold it: days up to today are in the past list, days
 * from today on in the upcoming one, and today's visits may be in either. The
 * caller's day can be one off this server's, so each list is read a day wider.
 *
 * `undated` counts the pages read; `undatedIsMinimum` says some were not.
 */
async function visitsInRange(
  client: InsyncClient,
  when: VisitList | undefined,
  range: { start?: string; end?: string },
): Promise<{ visits: Visit[]; undated: number; undatedIsMinimum: boolean; complete: boolean }> {
  const { start, end } = range;
  if (start !== undefined && end !== undefined && start > end) {
    throw new McpToolError(`The range start ${start} is after end ${end}.`, {
      hint: 'Pass start on or before end; both days are included.',
    });
  }
  const yesterday = shiftIsoDate(todayIso(), -1);
  const tomorrow = shiftIsoDate(todayIso(), 1);
  const lists: VisitList[] = [];
  if (when === 'past' || (when === undefined && (start === undefined || start <= tomorrow))) lists.push('past');
  if (when === 'upcoming' || (when === undefined && (end === undefined || end >= yesterday))) lists.push('upcoming');

  const seen = new Map<string, Visit>();
  const reached: Reach[] = [];
  for (const list of lists) reached.push(await readList(client, list, range, seen));

  const all = [...seen.values()];
  const startsAt = (v: Visit): string => mdyToIso(v.VisitDate, v.StartTime);
  return {
    visits: all
      .filter((v) => inBriefWindow(startsAt(v), start, end))
      .sort((a, b) => startsAt(a).localeCompare(startsAt(b))),
    undated: all.filter((v) => startsAt(v) === NO_DATE).length,
    undatedIsMinimum: reached.some((r) => r !== 'end'),
    complete: !reached.includes('short'),
  };
}

/** The note on visits a range cannot place. An incomplete read already says more exist. */
function undatedNote(undated: number, isMinimum: boolean, complete: boolean): string[] {
  if (undated > 0) return [`${isMinimum ? 'at least ' : ''}${undated} with no date, not shown`];
  return isMinimum && complete ? ['visits with no date on unread pages are not counted'] : [];
}

const WHO_WROTE = 'Visit types, provider and facility names are written by your practice.';

export function registerAppointmentTools(server: McpServer, client: InsyncClient): void {
  server.registerTool(
    'insync_list_appointments',
    {
      description:
        'List the patient’s appointments / visits — upcoming or past — with date, ' +
        'time, provider, facility, visit type, status and expected copay. Covers therapy, ' +
        'psychiatry and any other scheduled visit. Pass start and/or end for the visits in a date range ' +
        '(e.g. tomorrow, this week, last month); past and upcoming lists are then both read as needed.',
      annotations: READ,
      _meta: healthMeta('whats-on', {
        canonical: true,
        when: { start: 'start', end: 'end' },
        aliases: ['therapy', 'therapist', 'psychiatrist', 'counseling', 'session', 'appointment', 'visit'],
      }),
      inputSchema: z.object({
        when: z
          .enum(['upcoming', 'past'])
          .optional()
          .describe(
            'Which appointments to list. Default upcoming; with start or end, default is whichever lists the range covers.',
          ),
        ...briefWindowParams(),
        page: z
          .number()
          .int()
          .min(1)
          .default(1)
          .describe('1-based page number. Default 1. Ignored with start or end, which read every page the range needs.'),
        page_size: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe('Appointments per page (1–100). Default 20. Ignored with start or end.'),
        view: passthroughBriefKit.viewArg(
          `${PASSTHROUGH_NOTE} A "brief" line reads <type> with <provider> at <facility> — <ISO start> — <status>. ` +
            'With start or end every view holds only the visits in the range, oldest first.',
        ),
      }),
    },
    async ({ when, start, end, page, page_size, view }) => {
      let raw: unknown;
      if (start !== undefined || end !== undefined) {
        const { visits, undated, undatedIsMinimum, complete } = await visitsInRange(client, when, { start, end });
        if (passthroughBriefKit.isBrief(view)) {
          return passthroughBriefKit.briefResult(visits.map(appointmentBrief), {
            header: undatedNote(undated, undatedIsMinimum, complete),
            more: !complete && visits.length > 0,
            errors: !complete && visits.length === 0 ? ['the whole range could not be read'] : [],
            whoWrote: WHO_WROTE,
          });
        }
        raw = {
          currentAppointment: { TotalRows: visits.length, Appointment: visits },
          range: { start, end, undated, ...(undatedIsMinimum ? { undatedIsMinimum } : {}), complete },
        };
      } else {
        raw = await client.listAppointments(when ?? 'upcoming', { pageSize: page_size, currentPage: page });
      }
      if (passthroughBriefKit.isBrief(view)) {
        const current = asRecord(asRecord(raw).currentAppointment);
        const visits = asRecordArray(current.Appointment);
        return passthroughBriefKit.briefResult(visits.map(appointmentBrief), {
          ...pageNotes(visits.length, current.TotalRows, page_size),
          whoWrote: WHO_WROTE,
        });
      }
      return viewResponse(view, raw, (data) => {
        const current = asRecord(asRecord(data).currentAppointment);
        if (!Array.isArray(current.Appointment)) return undefined;
        return {
          total: current.TotalRows,
          appointments: asRecordArray(current.Appointment).map((a) =>
            tidy({
              visitId: a.VisitID,
              date: a.VisitDate,
              start: a.StartTime,
              end: a.EndTime,
              provider: a.Provider,
              facility: a.FacilityName,
              type: a.VisitType,
              status: a.VisitStatus,
              expectedCopay: a.ExpectedCopay,
            }),
          ),
          range: asRecord(data).range,
        };
      });
    },
  );

  server.registerTool(
    'insync_get_appointment_calendar',
    {
      description:
        'Get the monthly appointment calendar — the day, time slot and label of each ' +
        'scheduled visit in a date range. Defaults to the current month when no range is given.',
      annotations: READ,
      _meta: healthMeta('whats-on'),
      inputSchema: z.object({
        from: IsoDate.optional().describe(
          'Range start (ISO YYYY-MM-DD). Defaults to the first day of the current month.',
        ),
        to: IsoDate.optional().describe(
          'Range end (ISO YYYY-MM-DD). Defaults to the last day of the current month.',
        ),
        view: viewArg(),
      }),
    },
    async ({ from, to, view }) => {
      const month = monthRange(todayIso());
      const fromIso = from ?? month.from;
      const toIso = to ?? month.to;
      const raw = await client.getAppointmentCalendar(isoToMdy(fromIso), isoToMdy(toIso));
      return viewResponse(view, raw, (data) => {
        const appointments = asRecord(data).appointments;
        if (!Array.isArray(appointments)) return undefined;
        return {
          total: asRecord(data).totalCount,
          appointments: asRecordArray(appointments).map((a) =>
            tidy({
              date: a.VisitDate,
              time: a.TimeSlab,
              label: a.AppText,
              visitId: a.VisitID,
            }),
          ),
        };
      });
    },
  );
}
