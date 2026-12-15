import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { hash } from './proof.mjs';

const id = () => randomBytes(32).toString('base64url');
export const SESSION = '__Host-af-session';
export const FLOW = '__Host-af-flow';
const SESSION_SECONDS = 12 * 60 * 60;
const FLOW_SECONDS = 10 * 60;
const sessionKey = (sid) => 'af:bff:session:' + hash(sid);
const flowKey = (nonce) => 'af:bff:flow:' + hash(nonce);
const cookie = (name, value, seconds) =>
  name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds;
export const expire = (name) => cookie(name, '', 0);

export function readCookie(request, name) {
  const values = (request.headers.cookie || '').split(';')
    .map((s) => s.trim()).filter((entry) => entry.startsWith(name + '='));
  const value = values[0]?.slice(name.length + 1);

  return values.length === 1 && /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : null;
}

export class Rejected extends Error {
  constructor(status = 403) {
    super('Request denied');
    this.status = status;
  }
}

// Only this deliberately small projection reaches Redis. Browser-visible markers
// carry no upstream credential and are valid only with the right HttpOnly cookie.
function project(raw, marker) {
  const expires = raw?.expires_at ?? Math.floor(Date.now() / 1000) + raw?.expires_in;

  if (typeof raw?.user?.id !== 'string' || !raw.user.id || !Number.isSafeInteger(expires) ||
      expires <= Date.now() / 1000 || typeof raw.access_token !== 'string' ||
      !/^[A-Za-z0-9_.-]+$/.test(raw.access_token) ||
      typeof raw.refresh_token !== 'string' || !raw.refresh_token) throw new Rejected(502);

  return {
    access: raw.access_token, refresh: raw.refresh_token, expires, marker,
    user: { id: raw.user.id, email: raw.user.email },
  };
}

export function browserView(session) {
  return {
    user: session.user, access_token: session.marker, refresh_token: session.marker, expires_at: session.expires,
  };
}

// One owner refreshes a rotating token across replicas. A late refresh must
// neither overwrite a subsequent rotation nor resurrect a signed-out session.
const LOGOUT = `
local current = redis.call('GET', KEYS[1])
if not current or cjson.decode(current).marker ~= ARGV[1] then return false end
redis.call('DEL', KEYS[1])
return current`;
const COMMIT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1`;
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

export class Sessions {
  constructor(redis, auth) {
    this.redis = redis;
    this.auth = auth;
  }

  async begin(challenge) {
    const nonce = id();
    const verifier = id();

    await this.redis.set(flowKey(nonce), JSON.stringify({ challenge, verifier }), { EX: FLOW_SECONDS });
    return { cookie: cookie(FLOW, nonce, FLOW_SECONDS), challenge: hash(verifier) };
  }

  async exchange(nonce, code, verifier, previousSid) {
    if (!nonce || typeof verifier !== 'string' || !/^[a-z0-9_-]{43,128}$/i.test(verifier) ||
        typeof code !== 'string' || !code || code.length > 2048) throw new Rejected(400);
    const flow = JSON.parse(await this.redis.getDel(flowKey(nonce)));

    if (!flow || flow.challenge !== hash(verifier)) throw new Rejected(401);
    const raw = await this.auth('/token?grant_type=pkce', { auth_code: code, code_verifier: flow.verifier });
    const session = project(raw, 'afweb-' + id());
    const sid = id();

    if (previousSid) await this.redis.del(sessionKey(previousSid));
    await this.redis.set(sessionKey(sid), JSON.stringify(session), { EX: SESSION_SECONDS });
    return { session, cookies: [cookie(SESSION, sid, SESSION_SECONDS), expire(FLOW)] };
  }

  async get(sid, marker, refresh = false) {
    if (!sid || !marker) throw new Rejected(401);
    const key = sessionKey(sid);
    const lock = key + ':rotate';
    const owner = id();
    let initial;

    for (let n = 0; n < 40; n++) {
      const current = await this.redis.get(key);
      const session = JSON.parse(current);

      if (!session || marker !== session.marker) throw new Rejected(401);
      initial ??= current;
      if (initial !== current || (!refresh && session.expires > Date.now() / 1000 + 30)) return session;
      if (!await this.redis.set(lock, owner, { NX: true, EX: 15 })) {
        await delay(100);
        continue;
      }
      try {
        if (current !== await this.redis.get(key)) continue;
        const token = await this.auth('/token?grant_type=refresh_token', { refresh_token: session.refresh });
        const next = project(token, marker);

        if (next.user.id !== session.user.id) throw new Rejected(401);
        const saved = await this.redis.eval(COMMIT, { keys: [key], arguments: [current, JSON.stringify(next)] });

        if (!saved) throw new Rejected(401);
        return next;
      } catch (error) {
        if (error.status === 401) await this.redis.eval(RELEASE, { keys: [key], arguments: [current] });
        throw error;
      } finally {
        await this.redis.eval(RELEASE, { keys: [lock], arguments: [owner] });
      }
    }
    throw new Rejected(503);
  }

  async logout(sid, marker) {
    // Invalidate locally even if GoTrue is unavailable or the access token
    // has expired. A late refresh can no longer restore a deleted session.
    if (!sid || !marker) throw new Rejected(401);
    const raw = await this.redis.eval(LOGOUT, { keys: [sessionKey(sid)], arguments: [marker] });

    if (!raw) throw new Rejected(401);
    await this.auth('/logout?scope=local', undefined, JSON.parse(raw).access);
  }
}
