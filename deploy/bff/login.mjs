import { request as httpsRequest } from 'node:https';

import { bearer } from './policy.mjs';
import { browserView, expire, FLOW, readCookie, Rejected, SESSION } from './session.mjs';

// Only browser-initiated authorization code flows can mint cookies. In
// particular an existing bearer or refresh token cannot enroll a session.
const validProvider = /^(google|github|apple|discord|custom:[a-zA-Z0-9_.-]+)$/;

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new Rejected(415);
  let data = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    data += chunk;
    if (data.length > 8192) throw new Rejected(413);
  }
  try {
    const result = JSON.parse(data);

    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch { /* Never return a parser diagnostic containing request data. */ }
  throw new Rejected(400);
}

function loginParams(web, redirect, challenge, method) {
  let callback;

  try { callback = new URL(redirect); } catch { throw new Rejected(400); }
  if (callback.origin !== web.origin || callback.pathname !== '/auth/callback' ||
      callback.hash || callback.username || callback.password ||
      !/^[0-9]{13}\.[0-9a-f]{32}$/.test(callback.searchParams.get('loginAttempt') || '') ||
      method !== 's256' || !/^[a-zA-Z0-9_-]{43}$/.test(challenge || '')) throw new Rejected(400);
  for (const [name, value] of callback.searchParams) {
    if (callback.searchParams.getAll(name).length !== 1) throw new Rejected(400);
    if (name === 'loginAttempt') continue;
    if (!['formAuth', 'mcpAuth'].includes(name) || !/^[a-f0-9]{32}$/.test(value)) throw new Rejected(400);
  }
  return callback.href;
}

function json(response, value) {
  response.setHeader('Content-Type','application/json');
  response.end(JSON.stringify(value));
}

export function authClient(gotrue, upstream) {
  const prefix = gotrue.pathname.replace(/\/$/, '');

  return async (path, data, token) => {
    const result = await new Promise((resolve, reject) => {
      const request = httpsRequest({
        ...upstream, path: prefix + path, method: data || token ? 'POST' : 'GET',
        headers: {
          ...upstream.headers, 'content-type': 'application/json',
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
        signal: AbortSignal.timeout(8_000),
      }, resolve);

      request.once('error', reject);
      request.end(data ? JSON.stringify(data) : undefined);
    });
    const status = result.statusCode;

    // Do not follow redirects, relay errors or expose provider credentials.
    if (status < 200 || status >= 300) {
      result.destroy();
      throw new Rejected(status === 429 ? 429 : status >= 500 ? 503 : 401);
    }
    if (!path.startsWith('/token?') && path !== '/settings') {
      result.resume();
      return {};
    }
    let dataText = '';

    result.setEncoding('utf8');
    for await (const chunk of result) {
      dataText += chunk;
      if (dataText.length > 128 * 1024) throw new Rejected(502);
    }
    return JSON.parse(dataText);
  };
}

export async function login({ path, query }, request, response, { web, gotrue, sessions }) {
  const sid = readCookie(request, SESSION);
  const redirect = query.get('redirect_to');

  if (path === '/authorize' && request.method === 'GET') {
    const provider = query.get('provider');

    if (!validProvider.test(provider || '')) throw new Rejected();
    const challenge = query.get('code_challenge');
    const callback = loginParams(web, redirect, challenge, query.get('code_challenge_method'));
    const flow = await sessions.begin(challenge);
    const params = new URLSearchParams({
      provider, redirect_to: callback, code_challenge: flow.challenge, code_challenge_method: 's256',
    });

    if (provider === 'google') params.set('prompt', 'consent');
    response.writeHead(302, { Location: gotrue + '/authorize?' + params, 'Set-Cookie': flow.cookie });
    return response.end();
  }
  if (path === '/settings' && request.method === 'GET') {
    return json(response, await sessions.auth('/settings'));
  }
  if (request.method !== 'POST') throw new Rejected();
  if (path === '/logout') {
    await sessions.logout(sid, bearer(request));
    response.setHeader('Set-Cookie', expire(SESSION));
    return json(response, {});
  }

  const data = await body(request);

  if (path === '/magiclink') {
    if (typeof data.email !== 'string' || data.email.length > 320) throw new Rejected(400);
    const callback = loginParams(web, redirect, data.code_challenge, data.code_challenge_method);
    const flow = await sessions.begin(data.code_challenge);

    await sessions.auth('/magiclink?redirect_to=' + encodeURIComponent(callback), {
      email: data.email, data: {}, code_challenge: flow.challenge, code_challenge_method: 's256',
    });
    response.setHeader('Set-Cookie', flow.cookie);
    return json(response, {});
  }
  if (path === '/token' && query.get('grant_type') === 'pkce') {
    const result = await sessions.exchange(readCookie(request, FLOW), data.auth_code, data.code_verifier, sid);

    response.setHeader('Set-Cookie', result.cookies);
    return json(response, browserView(result.session));
  }
  if (path === '/token' && query.get('grant_type') === 'refresh_token') {
    return json(response, browserView(await sessions.get(sid, data.refresh_token, true)));
  }
  throw new Rejected();
}
