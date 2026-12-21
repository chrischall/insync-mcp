import {
  createEnvSessionCache,
  credentialBinding,
  reportCacheWriteFailure as cacheWriteReporter,
  type PersistedCookieSession,
  type SyncStatePersistence,
} from '@chrischall/mcp-utils/session';

/**
 * What goes on disk: the jar's rendered `Cookie` header (`CookieJar.fromHeader`
 * rebuilds it; a live jar is a class instance that cannot be JSON round-tripped)
 * and whether the practice has S3 storage turned on.
 *
 * The practice-wide S3 credentials the sign-in response carries are
 * deliberately NOT stored: nothing reads them, and they are not this account's
 * to keep. A restored session has `{ enabled }` only.
 */
export interface StoredSession {
  cookieHeader: string;
  s3Enabled: boolean;
}

/** Guard the stored envelope: a non-empty cookie header, and a login time. */
function isStored(raw: unknown): raw is PersistedCookieSession<StoredSession> {
  if (raw === null || typeof raw !== 'object') return false;
  const r = raw as Partial<PersistedCookieSession<StoredSession>>;
  if (typeof r.sessionAt !== 'number') return false;
  const s = r.session as Partial<StoredSession> | undefined;
  if (s === null || typeof s !== 'object') return false;
  // An empty header is not a session: restoring one would look signed in and
  // then fail every request until the expiry check caught it.
  return typeof s.cookieHeader === 'string' && s.cookieHeader !== '' && typeof s.s3Enabled === 'boolean';
}

/** Options for {@link createSessionCache}. */
export interface SessionCacheOptions {
  /** INSYNC_PORTAL: the same login at another practice's portal is a different session. */
  portal: string;
  username: string | undefined;
  password: string | undefined;
  env?: NodeJS.ProcessEnv;
}

/**
 * The session cache, or `null` when it must not be used
 * (`INSYNC_SESSION_CACHE=false`, or no username and password to bind to). The
 * file is `INSYNC_SESSION_FILE`, else
 * `<MCP_DATA_DIR|HOME>/.insync-mcp/session.json`, written 0600 in a 0700
 * directory.
 *
 * The portal counts failed sign-ins toward an account lockout, and a server
 * that restarts often (an idle timeout, a scale-to-zero host) would otherwise
 * post the password on every start. With the cache, a restart reuses the saved
 * session; an expired one is caught on the first request (`isSignedOut`), which
 * drops the file, signs in again and saves the new session.
 *
 * The record is bound to the username (case-folded), password and portal that
 * minted it, so changing any of them discards it. Only a salted digest of that
 * binding is written, never the username or password. The session cookies ARE
 * on disk in plaintext; set `INSYNC_SESSION_CACHE=false` on a shared or
 * backed-up machine to keep the session in memory only.
 */
export function createSessionCache(
  opts: SessionCacheOptions,
): SyncStatePersistence<PersistedCookieSession<StoredSession>> | null {
  return createEnvSessionCache<PersistedCookieSession<StoredSession>>({
    envPrefix: 'INSYNC',
    subdir: '.insync-mcp',
    boundTo: credentialBinding('login', opts.username, opts.password, opts.portal.trim().toLowerCase()),
    validate: (raw) => (isStored(raw) ? raw : null),
    ...(opts.env !== undefined ? { env: opts.env } : {}),
  });
}

/**
 * Report a cache write that failed (the manager's `onPersistError`). Not fatal:
 * the session can be signed in again from the credentials, so a lost write
 * costs the next start a sign-in rather than access. stderr only.
 */
export const reportCacheWriteFailure = cacheWriteReporter('insync-mcp', { consequence: 'sign in again' });
