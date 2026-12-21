import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretScrubber } from '../src/secrets.js';
import { createSessionCache } from '../src/session-cache.js';
import { ServerTransport } from '../src/transport-server.js';

const PORTAL = 'https://example.insynchcs.com';
const USERNAME = 'User@Example.com';
const PASSWORD = 'pw-secret 1';
const DASH = '<html><head><title>Portal :: Dashboard</title></head><body>ok</body></html>';
const LOGIN_PAGE = '<html><head><title>Portal :: Login</title></head><body></body></html>';
const LANDING =
  '<html><head><title>Portal :: Login</title></head>' +
  '<input name="__RequestVerificationToken" type="hidden" value="TOK123" /></html>';
const loginOk = () =>
  JSON.stringify({
    Status: 1,
    url: '/Login/RedirectWithoutMessage',
    AvailablePractice: [],
    S3AccessKeyID: 'AKIATESTKEY12345',
    S3SecretAccessKey: 'SECRETKEY67890ABCDEF',
    S3BucketName: 'test-bucket-synthetic',
    IsAWSS3Enabled: true,
  });

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'insync-session-'));
  file = join(dir, 'session.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake portal that counts sign-ins; `expireNext` answers the next data call with the sign-in page. */
function portal(opts: { reject?: boolean } = {}) {
  const state = { logins: 0, expireNext: false, dataCookies: [] as string[] };
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (method === 'GET' && url.pathname === '/') return new Response(LANDING);
    if (method === 'POST' && url.pathname === '/Login/userLogin') {
      state.logins += 1;
      if (opts.reject) return new Response(JSON.stringify({ Status: 0 }));
      const h = new Headers();
      h.append('set-cookie', `.ASPXAUTH=auth${state.logins}; path=/; HttpOnly`);
      return new Response(loginOk(), { headers: h });
    }
    if (url.pathname === '/Login/RedirectWithoutMessage') {
      return new Response('', { status: 302, headers: { location: '/Dashboard' } });
    }
    if (url.pathname === '/Dashboard') return new Response(DASH);
    state.dataCookies.push(String(headers.Cookie ?? ''));
    if (state.expireNext) {
      state.expireNext = false;
      return new Response(LOGIN_PAGE);
    }
    return new Response('{"data":[]}');
  }) as typeof fetch;
  return { fetchImpl, state };
}

function server(p: ReturnType<typeof portal>, over: { password?: string } = {}) {
  const password = over.password ?? PASSWORD;
  const scrubber = new SecretScrubber();
  const t = new ServerTransport({
    portal: PORTAL,
    username: USERNAME,
    password,
    scrubber,
    fetchImpl: p.fetchImpl,
    persistence: createSessionCache({
      portal: PORTAL,
      username: USERNAME,
      password,
      env: { INSYNC_SESSION_FILE: file },
    }),
  });
  return t;
}

describe('the sign-in survives a restart', () => {
  it('a second transport reuses the saved session without signing in', async () => {
    const p = portal();
    await server(p).getJson('Dashboard/GetDashBoradCount');
    expect(p.state.logins).toBe(1);

    // A restart: a fresh transport over the same cache file.
    const t = server(p);
    await t.getJson('Dashboard/GetDashBoradCount');
    expect(p.state.logins).toBe(1);
    expect(p.state.dataCookies.at(-1)).toContain('.ASPXAUTH=auth1');
    expect(t.status()).toMatchObject({ signedIn: true });
  });

  it('writes the file 0600 with neither the password nor the practice storage keys', async () => {
    const p = portal();
    await server(p).getJson('x');
    const raw = readFileSync(file, 'utf8');
    for (const secret of [PASSWORD, USERNAME, USERNAME.toLowerCase(), 'AKIATESTKEY12345', 'SECRETKEY67890ABCDEF', 'test-bucket-synthetic']) {
      expect(raw).not.toContain(secret);
    }
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('signs in again when the restored session has expired, and saves the new one', async () => {
    const p = portal();
    await server(p).getJson('x');
    p.state.expireNext = true;
    await server(p).getJson('y');
    expect(p.state.logins).toBe(2);
    await server(p).getJson('z');
    expect(p.state.logins).toBe(2);
    expect(p.state.dataCookies.at(-1)).toContain('.ASPXAUTH=auth2');
  });

  it('never restores a session minted with a different password', async () => {
    const p = portal();
    await server(p).getJson('x');
    await server(p, { password: 'another one' }).getJson('y');
    expect(p.state.logins).toBe(2);
  });

  it('leaves no file behind when the re-sign-in is rejected', async () => {
    const ok = portal();
    await server(ok).getJson('x');
    const bad = portal({ reject: true });
    bad.state.expireNext = true;
    await server(bad).getJson('y').catch(() => undefined);
    expect(bad.state.logins).toBe(1);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });

  it('is off with INSYNC_SESSION_CACHE=false, and without credentials', () => {
    const env = { INSYNC_SESSION_FILE: file, INSYNC_SESSION_CACHE: 'false' };
    expect(createSessionCache({ portal: PORTAL, username: USERNAME, password: PASSWORD, env })).toBeNull();
    expect(createSessionCache({ portal: PORTAL, username: USERNAME, password: undefined, env: {} })).toBeNull();
  });
});
