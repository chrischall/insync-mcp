// Context-group hints (`_meta.mint`, the mcp-host context-groups contract),
// asserted against the SERVED tool list — what a host reads — plus the brief
// view the three canonical reads answer. The contract rules come from the
// mcp-utils /test kit; the intent table below is this server's decision.
//
// Every fixture is synthetic: invented names, ids and dates.
import { describe, expect, it } from 'vitest';
import {
  createTestHarness,
  expectCanonicalReadContract,
  expectMintHintContract,
  listRegisteredTools,
  mintHintReport,
  type ListedTool,
} from '@chrischall/mcp-utils/test';
import type { McpServer } from '@modelcontextprotocol/server';
import { InsyncClient } from '../src/client.js';
import { registerAppointmentTools } from '../src/tools/appointments.js';
import { registerClinicalTools } from '../src/tools/clinical.js';
import { registerComposeTools } from '../src/tools/compose.js';
import { registerDashboardTools } from '../src/tools/dashboard.js';
import { registerDocumentTools } from '../src/tools/documents.js';
import { registerDownloadTools } from '../src/tools/downloads.js';
import { registerInsyncHealthcheckTool } from '../src/tools/healthcheck.js';
import { registerMessageTools } from '../src/tools/messages.js';
import { registerProfileTools } from '../src/tools/profile.js';
import { registerRefillTools } from '../src/tools/refills.js';
import { registerSchedulingTools } from '../src/tools/scheduling.js';
import { registerUploadTools } from '../src/tools/uploads.js';
import { briefStatus, mdyToIso, pageNotes } from '../src/view.js';
import { formBrief } from '../src/tools/documents.js';
import { FakeTransport, okJson, stubDownloadIO, stubTransport, type FakeCall } from './_tools.js';

/** Every tool (healthcheck excluded) grouped by the intent it declares — this table is the assertion. */
const EXPECTED_BY_INTENT: Record<string, string[]> = {
  'whats-new': ['insync_get_counts', 'insync_list_messages'],
  'whats-due': ['insync_get_balance', 'insync_list_forms', 'insync_list_surveys'],
  'whats-on': ['insync_get_appointment_calendar', 'insync_list_appointments'],
  lookup: [
    'insync_find_appointment_slots',
    'insync_get_message',
    'insync_get_profile',
    'insync_get_refill_options',
    'insync_list_allergies',
    'insync_list_attachments',
    'insync_list_documents',
    'insync_list_medications',
    'insync_list_message_recipients',
    'insync_list_refill_requests',
  ],
  send: [
    'insync_reply_message',
    'insync_request_refill',
    'insync_send_message',
    'insync_upload_insurance_card',
  ],
  change: ['insync_cancel_appointment', 'insync_request_appointment'],
  other: ['insync_download_attachment', 'insync_download_document', 'insync_upload_slots'],
};

/**
 * Each canonical read's recorded date decision. `ranged` answers for the days
 * asked; `standing` answers with everything open or unread, whatever the days.
 */
const DECISIONS = {
  // Every visit has a date.
  insync_list_appointments: 'ranged',
  // The portal gives a form the date it was SENT and no due date, so a range
  // would hide forms that are still owed.
  insync_list_forms: 'standing',
  // "What's new" means the unread (or latest) messages.
  insync_list_messages: 'standing',
} as const;

const CANONICAL = Object.keys(DECISIONS).sort();

const BRIEF_LINE = /^.+ — (?:\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?|no date) — [a-z][a-z ]*$/;

async function served(): Promise<ListedTool[]> {
  const client = new InsyncClient({ transport: stubTransport });
  return listRegisteredTools((server: McpServer) => {
    registerDashboardTools(server, client);
    registerAppointmentTools(server, client);
    registerClinicalTools(server, client);
    registerMessageTools(server, client);
    registerDocumentTools(server, client);
    registerProfileTools(server, client);
    registerDownloadTools(server, client, stubDownloadIO);
    registerUploadTools(server, client, { allowedRoots: 'unconfined' });
    registerComposeTools(server, client);
    registerRefillTools(server, client);
    registerSchedulingTools(server, client);
    registerInsyncHealthcheckTool(server, client, 'example.insynchcs.com', {
      bridge: undefined,
      credentialsConfigured: true,
    });
  });
}

describe('_meta.mint on tools/list', () => {
  it('meets the mcp-host hint contract, every tool in the health group', async () => {
    expectMintHintContract(await served(), { prefix: 'insync', domain: 'health' });
  });

  it('declares the intent in the table on every tool, and canonical on exactly the chosen three', async () => {
    const report = mintHintReport(await served(), { prefix: 'insync', domain: 'health' });
    const sorted = Object.fromEntries(
      Object.entries(report.byIntent).map(([intent, names]) => [intent, [...names].sort()]),
    );
    expect(sorted).toEqual(EXPECTED_BY_INTENT);
    expect([...report.canonical].sort()).toEqual(CANONICAL);
  });

  it('declares no subject: one portal login is one patient, with nothing to list at start', async () => {
    for (const t of await served()) {
      expect((t._meta?.mint as { subject?: string } | undefined)?.subject, t.name).toBeUndefined();
    }
  });

  it('records a date decision for every canonical read, and the hints match it', async () => {
    const tools = await served();
    expectCanonicalReadContract(tools, DECISIONS);
    const hint = tools.find((t) => t.name === 'insync_list_appointments')!._meta?.mint;
    expect(hint).toMatchObject({ when: { start: 'start', end: 'end' } });
  });

  it('each canonical read offers view "brief"', async () => {
    const tools = await served();
    for (const name of CANONICAL) {
      const view = tools.find((t) => t.name === name)!.inputSchema!.properties!.view as { enum?: string[] };
      expect(view.enum, name).toContain('brief');
    }
  });
});

describe('brief helpers', () => {
  it('mdyToIso turns the portal’s US dates into ISO, with or without a time', () => {
    expect(mdyToIso('11/03/2026')).toBe('2026-11-03');
    expect(mdyToIso('11/03/2026', '10:00 AM')).toBe('2026-11-03T10:00');
    expect(mdyToIso('11/03/2026', '12:15 AM')).toBe('2026-11-03T00:15');
    expect(mdyToIso('11/03/2026', '12:15 PM')).toBe('2026-11-03T12:15');
    expect(mdyToIso('10/20/2026 09:30 PM')).toBe('2026-10-20T21:30');
    expect(mdyToIso('1/2/2026')).toBe('2026-01-02');
    expect(mdyToIso('11/03/2026', 'soon')).toBe('2026-11-03');
    expect(mdyToIso('Oct 20, 2026')).toBe('no date');
    expect(mdyToIso(undefined)).toBe('no date');
    expect(mdyToIso('')).toBe('no date');
  });

  it('briefStatus lowercases the status to letters, and reads a blank one as unknown', () => {
    expect(briefStatus('Check In')).toBe('check in');
    expect(briefStatus('No-Show!')).toBe('no show');
    expect(briefStatus('')).toBe('unknown');
    expect(briefStatus('!!')).toBe('unknown');
  });

  it('pageNotes uses the portal total when it is a number, else "more" on a full page', () => {
    expect(pageNotes(1, '3', 5)).toEqual({ total: 3, more: false });
    expect(pageNotes(2, 2, 2)).toEqual({ total: 2, more: false });
    expect(pageNotes(1, undefined, 5)).toEqual({ more: false });
    expect(pageNotes(1, null, 1)).toEqual({ more: true });
    expect(pageNotes(1, '', 1)).toEqual({ more: true });
    expect(pageNotes(1, 'many', 1)).toEqual({ more: true });
  });
});

describe('formBrief', () => {
  it('reads a non-string status as unknown', () => {
    expect(formBrief({ FormName: 'Consent', Status: 3 })).toBe('Consent — no date — unknown');
  });
});

// ── the brief view on each canonical read ───────────────────────────────────

type Envelope = { untrusted_content: boolean; note: string; data: string[] };

/** Call one tool THROUGH the served schema (so defaults apply) with view "brief". */
async function brief(
  register: (server: never, client: InsyncClient) => void,
  name: string,
  args: Record<string, unknown>,
  responder: (c: FakeCall) => ReturnType<typeof okJson>,
): Promise<Envelope> {
  const client = new InsyncClient({ transport: new FakeTransport(responder) });
  const h = await createTestHarness((server) => register(server as never, client));
  const res = (await h.client.callTool({ name, arguments: { ...args, view: 'brief' } })) as {
    content: { text: string }[];
  };
  await h.close();
  return JSON.parse(res.content[0]!.text) as Envelope;
}

function expectBriefLines(env: Envelope) {
  expect(env.untrusted_content).toBe(true);
  expect(env.note).toMatch(/practice/);
  expect(Array.isArray(env.data)).toBe(true);
  for (const line of env.data) {
    expect(line.length).toBeLessThanOrEqual(120);
    if (!line.startsWith('-- ')) expect(line).toMatch(BRIEF_LINE);
  }
}

const VISIT = {
  VisitID: 'V1',
  VisitDate: '11/03/2026',
  StartTime: '10:00 AM',
  Provider: 'Dr. Test Provider',
  FacilityName: 'Example Clinic',
  VisitType: 'Therapy',
  VisitStatus: 'Check In',
};

describe('insync_list_appointments view brief', () => {
  it('answers one enveloped line per visit', async () => {
    const env = await brief(registerAppointmentTools, 'insync_list_appointments', {}, () =>
      okJson({ currentAppointment: { TotalRows: 2, Appointment: [VISIT, { VisitID: 'V2' }] } }),
    );
    expectBriefLines(env);
    expect(env.data).toEqual([
      'Therapy with Dr. Test Provider at Example Clinic — 2026-11-03T10:00 — check in',
      'Appointment — no date — scheduled',
    ]);
  });

  it('notes a partial page', async () => {
    const env = await brief(registerAppointmentTools, 'insync_list_appointments', { page_size: 1 }, () =>
      okJson({ currentAppointment: { TotalRows: 5, Appointment: [VISIT] } }),
    );
    expectBriefLines(env);
    expect(env.data.at(-1)).toBe('-- 1 of 5 shown');
  });

  it('notes "-- more" when the page is full and the total is unknown', async () => {
    const env = await brief(registerAppointmentTools, 'insync_list_appointments', { page_size: 1 }, () =>
      okJson({ currentAppointment: { Appointment: [VISIT] } }),
    );
    expect(env.data.at(-1)).toBe('-- more');
  });

  it('notes an empty result', async () => {
    const env = await brief(registerAppointmentTools, 'insync_list_appointments', { when: 'past' }, () =>
      okJson({ currentAppointment: { TotalRows: 0, Appointment: [] } }),
    );
    expect(env.data).toEqual(['-- none']);
    const odd = await brief(registerAppointmentTools, 'insync_list_appointments', {}, () => okJson({}));
    expect(odd.data).toEqual(['-- none']);
  });
});

const MESSAGE = {
  TODOChildId: 'C1',
  TODOMasterId: 'M1',
  GroupName: 'Example Clinic',
  ToGroupName: 'Pat Example',
  TaskSubject: 'Your appointment reminder',
  ReminderDateText: '10/20/2026 09:00 AM',
  IsFromPatient: false,
};

describe('insync_list_messages view brief', () => {
  it('answers one enveloped line per message, the folder as its status', async () => {
    const env = await brief(registerMessageTools, 'insync_list_messages', {}, () =>
      okJson({ recordsTotal: 1, data: [MESSAGE] }),
    );
    expectBriefLines(env);
    expect(env.data).toEqual(['Your appointment reminder (from Example Clinic) — 2026-10-20T09:00 — unread']);
  });

  it('escapes a subject that would read as a note line', async () => {
    const env = await brief(registerMessageTools, 'insync_list_messages', {}, () =>
      okJson({ recordsTotal: 1, data: [{ ...MESSAGE, TaskSubject: '-- none' }] }),
    );
    expect(env.data).toEqual(['\\-- none (from Example Clinic) — 2026-10-20T09:00 — unread']);
  });

  it('names the recipient on a sent message, and copes with a missing subject', async () => {
    const env = await brief(registerMessageTools, 'insync_list_messages', { folder: 'sent' }, () =>
      okJson({ recordsTotal: 1, data: [{ ...MESSAGE, IsFromPatient: true }, { IsFromPatient: true }] }),
    );
    expectBriefLines(env);
    expect(env.data).toEqual([
      'Your appointment reminder (to Pat Example) — 2026-10-20T09:00 — sent',
      'Message — no date — sent',
    ]);
  });

  it('notes a partial page and an empty folder', async () => {
    const partial = await brief(registerMessageTools, 'insync_list_messages', {}, () =>
      okJson({ recordsTotal: 40, data: [MESSAGE] }),
    );
    expect(partial.data.at(-1)).toBe('-- 1 of 40 shown');
    const none = await brief(registerMessageTools, 'insync_list_messages', {}, () => okJson({ recordsTotal: 0, data: [] }));
    expect(none.data).toEqual(['-- none']);
  });
});

describe('insync_list_forms view brief', () => {
  const FORMS = {
    PatientFormcollection: [
      { FormName: 'Intake Questionnaire', Status: 'Sent', SentOn: '10/01/2026', PatientUserPassword: 'HASH' },
      { FormName: 'Consent', Status: 'Received', ReceivedOn: '09/01/2026' },
    ],
  };

  it('answers one enveloped line per pending form by default, never a secret field', async () => {
    const env = await brief(registerDocumentTools, 'insync_list_forms', {}, () => okJson(FORMS));
    expectBriefLines(env);
    expect(env.data).toEqual(['Intake Questionnaire — 2026-10-01 — to complete']);
    expect(JSON.stringify(env)).not.toContain('HASH');
  });

  it('covers every form on status all', async () => {
    const env = await brief(registerDocumentTools, 'insync_list_forms', { status: 'all' }, () =>
      okJson({ PatientFormcollection: [...FORMS.PatientFormcollection, { Status: '' }] }),
    );
    expectBriefLines(env);
    expect(env.data).toEqual([
      'Intake Questionnaire — 2026-10-01 — to complete',
      'Consent — 2026-09-01 — received',
      'Form — no date — unknown',
    ]);
  });

  it('notes an empty result', async () => {
    const env = await brief(registerDocumentTools, 'insync_list_forms', {}, () => okJson({ PatientFormcollection: [] }));
    expect(env.data).toEqual(['-- none']);
  });
});
