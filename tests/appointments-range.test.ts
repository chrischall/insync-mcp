// The date range on insync_list_appointments. Every fixture is synthetic:
// invented names, ids and dates, against a fake portal that pages and sorts
// the way the real lists are asked to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAppointmentTools } from '../src/tools/appointments.js';
import { capture, jsonOf, okJson, textOf, type FakeCall } from './_tools.js';

type Row = Record<string, unknown>;
type Body = { pageOptions: { PageSize: number; CurrentPage: number } };

const visit = (id: string | number, date: string | undefined, extra: Row = {}): Row => ({
  VisitID: id,
  VisitDate: date,
  StartTime: '10:00 AM',
  VisitType: String(id),
  VisitStatus: 'Scheduled',
  ...extra,
});

const isPast = (c: FakeCall) => c.path.includes('PastAppiontmentDetails');

/** A portal holding two lists, each already in the order the tool asks for. */
function portal(lists: { upcoming?: Row[]; past?: Row[] }, opts: { total?: boolean } = {}) {
  return (c: FakeCall) => {
    const rows = (isPast(c) ? lists.past : lists.upcoming) ?? [];
    const { PageSize, CurrentPage } = (c.body as Body).pageOptions;
    const page = rows.slice((CurrentPage - 1) * PageSize, CurrentPage * PageSize);
    return okJson({
      currentAppointment: { ...(opts.total === false ? {} : { TotalRows: rows.length }), Appointment: page },
    });
  };
}

function rig(responder: (c: FakeCall) => ReturnType<typeof okJson>) {
  const { handlers, transport } = capture(registerAppointmentTools, responder);
  const call = handlers.get('insync_list_appointments')!;
  return {
    transport,
    call,
    brief: async (args: Row) => jsonOf(await call({ ...args, view: 'brief' })).data as string[],
    lists: () => transport.calls.map((c) => (isPast(c) ? 'past' : 'upcoming')),
  };
}

beforeEach(() => {
  vi.stubEnv('MCP_USER_TZ', 'UTC');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-04T12:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('insync_list_appointments date range', () => {
  const UPCOMING = [
    visit('Before', '11/09/2026'),
    visit('First', '11/10/2026'),
    visit('Middle', '11/12/2026'),
    visit('Last', '11/14/2026', { StartTime: '11:30 PM' }),
    visit('After', '11/15/2026'),
  ];

  it('keeps only visits in the range, both ends inclusive', async () => {
    const r = rig(portal({ upcoming: UPCOMING }));
    expect(await r.brief({ start: '2026-11-10', end: '2026-11-14' })).toEqual([
      'First — 2026-11-10T10:00 — scheduled',
      'Middle — 2026-11-12T10:00 — scheduled',
      'Last — 2026-11-14T23:30 — scheduled',
    ]);
    expect(r.lists()).toEqual(['upcoming']);
  });

  it('accepts one open end', async () => {
    const r = rig(portal({ upcoming: UPCOMING }));
    expect(await r.brief({ start: '2026-11-14' })).toEqual([
      'Last — 2026-11-14T23:30 — scheduled',
      'After — 2026-11-15T10:00 — scheduled',
    ]);
    const open = rig(portal({ upcoming: UPCOMING, past: [visit('Old', '01/05/2026')] }));
    expect(await open.brief({ end: '2026-11-09' })).toEqual([
      'Old — 2026-01-05T10:00 — scheduled',
      'Before — 2026-11-09T10:00 — scheduled',
    ]);
  });

  it('answers "-- none" when nothing falls in the range', async () => {
    const r = rig(portal({ upcoming: UPCOMING }));
    expect(await r.brief({ start: '2026-12-01', end: '2026-12-02' })).toEqual(['-- none']);
  });

  it('reads the past list for past days, and both lists, oldest first, for a range around today', async () => {
    const lists = {
      past: [visit('Today', '11/04/2026'), visit('Monday', '11/02/2026'), visit('Older', '10/01/2026')],
      upcoming: [visit('Today', '11/04/2026'), visit('Friday', '11/06/2026')],
    };
    const week = rig(portal(lists));
    expect(await week.brief({ start: '2026-11-02', end: '2026-11-08' })).toEqual([
      'Monday — 2026-11-02T10:00 — scheduled',
      'Today — 2026-11-04T10:00 — scheduled',
      'Friday — 2026-11-06T10:00 — scheduled',
    ]);
    expect(week.lists()).toEqual(['past', 'upcoming']);

    const before = rig(portal(lists));
    expect(await before.brief({ start: '2026-10-01', end: '2026-11-02' })).toHaveLength(2);
    expect(before.lists()).toEqual(['past']);
  });

  it('counts a visit in both lists once, when its id is a number or missing', async () => {
    for (const extra of [{}, { VisitID: undefined }, { VisitID: '' }]) {
      const today = visit(900, '11/04/2026', extra);
      const later = visit(901, '11/04/2026', { StartTime: '3:00 PM', ...extra });
      const r = rig(portal({ past: [today], upcoming: [{ ...today }, later] }));
      expect(await r.brief({ start: '2026-11-04', end: '2026-11-04' })).toEqual([
        '900 — 2026-11-04T10:00 — scheduled',
        '901 — 2026-11-04T15:00 — scheduled',
      ]);
    }
  });

  it('finds today’s visits for a caller whose day is behind or ahead of the server’s', async () => {
    vi.setSystemTime(new Date('2026-11-05T00:30:00Z'));
    const evening = visit('Evening', '11/04/2026', { StartTime: '8:00 PM' });
    const behind = rig(portal({ upcoming: [evening] }));
    expect(await behind.brief({ start: '2026-11-04', end: '2026-11-04' })).toEqual([
      'Evening — 2026-11-04T20:00 — scheduled',
    ]);

    vi.setSystemTime(new Date('2026-11-30T23:30:00Z'));
    const ahead = rig(portal({ past: [visit('Early', '12/01/2026', { StartTime: '7:00 AM' })] }));
    expect(await ahead.brief({ start: '2026-12-01', end: '2026-12-01' })).toEqual([
      'Early — 2026-12-01T07:00 — scheduled',
    ]);
    const later = rig(portal({}));
    await later.brief({ start: '2026-12-02' });
    expect(later.lists()).toEqual(['upcoming']);
  });

  it('keeps to the list named by when', async () => {
    const r = rig(portal({ past: [visit('Monday', '11/02/2026')], upcoming: [visit('Friday', '11/06/2026')] }));
    expect(await r.brief({ when: 'past', start: '2026-11-02', end: '2026-11-08' })).toEqual([
      'Monday — 2026-11-02T10:00 — scheduled',
    ]);
    expect(r.lists()).toEqual(['past']);
  });

  it('reads on past the first page, and stops once a page ends beyond the range', async () => {
    const many = Array.from({ length: 250 }, (_, i) => visit(`V${i}`, i < 150 ? '11/10/2026' : '11/20/2026'));
    const r = rig(portal({ upcoming: many }));
    expect(await r.brief({ start: '2026-11-10', end: '2026-11-12', page: 3, page_size: 5 })).toEqual([
      '-- visits with no date on unread pages are not counted',
      ...Array.from({ length: 150 }, (_, i) => `V${i} — 2026-11-10T10:00 — scheduled`),
    ]);
    expect(r.transport.calls.map((c) => (c.body as Body).pageOptions)).toEqual([
      { PageSize: 100, CurrentPage: 1 },
      { PageSize: 100, CurrentPage: 2 },
    ]);
  });

  it('reads the past list newest first, stopping before the start or at its end', async () => {
    const many = [
      ...Array.from({ length: 100 }, (_, i) => visit(`U${i}`, undefined)),
      ...Array.from({ length: 150 }, (_, i) => visit(`V${i}`, i < 50 ? '11/03/2026' : '10/01/2026')),
    ];
    const bounded = rig(portal({ past: many }));
    const lines = await bounded.brief({ start: '2026-11-01', end: '2026-11-03' });
    expect(lines[0]).toBe('-- at least 100 with no date, not shown');
    expect(lines).toHaveLength(51);
    expect(bounded.lists()).toEqual(['past', 'past', 'upcoming']);

    const compact = jsonOf(await bounded.call({ start: '2026-11-01', end: '2026-11-03' }));
    expect(compact.range).toMatchObject({ undated: 100, undatedIsMinimum: true, complete: true });

    const open = rig(portal({ past: many }));
    const all = await open.brief({ end: '2026-11-02' });
    expect(all).toHaveLength(101);
    expect(all[0]).toBe('-- 100 with no date, not shown');
    expect(open.lists()).toEqual(['past', 'past', 'past']);
  });

  it('pages without a total until a short page', async () => {
    const many = Array.from({ length: 130 }, (_, i) => visit(`V${i}`, '11/10/2026'));
    const r = rig(portal({ upcoming: many }, { total: false }));
    expect(await r.brief({ start: '2026-11-10' })).toHaveLength(130);
    expect(r.transport.calls).toHaveLength(2);
  });

  it('says more exist when it stops before the end of the range', async () => {
    const many = Array.from({ length: 1100 }, (_, i) => visit(`V${i}`, '11/10/2026'));
    const r = rig(portal({ upcoming: many }));
    const lines = await r.brief({ start: '2026-11-10' });
    expect(lines).toHaveLength(1001);
    expect(lines.at(-1)).toBe('-- more');
  });

  it('never says "-- none" when the range was not fully read', async () => {
    // The same page for ever: the second one brings nothing new.
    const stuck = rig(() =>
      okJson({ currentAppointment: { TotalRows: 9, Appointment: [visit('Soon', '11/05/2026')] } }),
    );
    const lines = await stuck.brief({ start: '2026-11-10' });
    expect(stuck.transport.calls).toHaveLength(2);
    expect(lines).not.toContain('-- none');
    expect(lines.at(-1)).toMatch(/^-- error: /);

    // Numeric ids, and a total the repeats would add up to.
    const repeat = rig(() =>
      okJson({ currentAppointment: { TotalRows: 2, Appointment: [visit(900, '11/10/2026')] } }),
    );
    const repeated = await repeat.brief({ start: '2026-11-10' });
    expect(repeat.transport.calls).toHaveLength(2);
    expect(repeated.filter((l) => l.startsWith('900'))).toHaveLength(1);
    expect(repeated.at(-1)).toBe('-- more');

    // A total the pages never reach: the second page is empty.
    const hollow = rig((c) =>
      okJson({
        currentAppointment: {
          TotalRows: 5,
          Appointment: (c.body as Body).pageOptions.CurrentPage === 1 ? [visit(900, '11/10/2026')] : [],
        },
      }),
    );
    expect((await hollow.brief({ start: '2026-11-10' })).at(-1)).toBe('-- more');
    expect(hollow.transport.calls).toHaveLength(2);

    const odd = rig(() => okJson({}));
    expect((await odd.brief({ start: '2026-11-10' })).at(-1)).toMatch(/^-- error: /);
    const empty = rig(() => okJson({ currentAppointment: { TotalRows: '0', Appointment: null } }));
    expect(await empty.brief({ start: '2026-11-10' })).toEqual(['-- none']);
  });

  it('counts visits with no date in one note', async () => {
    const r = rig(
      portal({ upcoming: [visit('A', undefined, { VisitID: undefined }), visit('B', 'TBD'), visit('C', '11/10/2026')] }),
    );
    expect(await r.brief({ start: '2026-11-10', end: '2026-11-10' })).toEqual([
      '-- 2 with no date, not shown',
      'C — 2026-11-10T10:00 — scheduled',
    ]);
  });

  it('filters the other views too, and reports what the range left out', async () => {
    const r = rig(portal({ upcoming: [...UPCOMING, visit('A', undefined)] }));
    const compact = jsonOf(await r.call({ start: '2026-11-15' }));
    expect(compact).toMatchObject({
      total: 1,
      appointments: [{ visitId: 'After', date: '11/15/2026' }],
      range: { start: '2026-11-15', undated: 1, complete: true },
    });
    const raw = jsonOf(await r.call({ start: '2026-11-15', view: 'raw' }));
    expect(raw.currentAppointment).toEqual({ TotalRows: 1, Appointment: [UPCOMING[4]] });
  });

  it('refuses a range that ends before it starts, without calling the portal', async () => {
    const r = rig(portal({ upcoming: UPCOMING }));
    await expect(r.call({ start: '2026-11-14', end: '2026-11-10' })).rejects.toThrow(/start .* after end/);
    expect(r.transport.calls).toEqual([]);
  });

  it('is unchanged with no dates: one page of the upcoming list, in the portal’s order', async () => {
    const r = rig(portal({ upcoming: [...UPCOMING, visit('A', undefined)] }));
    const lines = await r.brief({ page: 2, page_size: 3 });
    expect(lines).toEqual([
      'Last — 2026-11-14T23:30 — scheduled',
      'After — 2026-11-15T10:00 — scheduled',
      'A — no date — scheduled',
      '-- 3 of 6 shown',
    ]);
    expect(r.transport.calls).toHaveLength(1);
    expect(r.lists()).toEqual(['upcoming']);
    const full = { currentAppointment: { TotalRows: 6, Appointment: [...UPCOMING, visit('A', undefined)] } };
    expect(textOf(await r.call({ page: 1, page_size: 20, view: 'full' }))).toBe(JSON.stringify(full));
  });
});
