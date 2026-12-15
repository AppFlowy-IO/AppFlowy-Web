import { Rejected } from './session.mjs';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SOCKET = new RegExp('^/ws/v2/' + ID + '/?$','i');
const API = [
  /^\/api\/workspace(?:\/|$)/,
  /^\/api\/user\/(?:profile|workspace|update)$/,
  /^\/api\/integrations\/unsplash\/(?:photos|download)$/,
  /^\/api\/(?:file_storage|sharing|search|access-request|chat|ai|meeting|presentation|import|export|template-center|invite-code-info)(?:\/|$)/,
];
const WS_KEYS = new Set(['clientId', 'deviceId', 'token', 'cv', 'cp', '_rc']);
// The login page fetches localized public errors before it has a session.
const DISCOVERY = new Set(['/api/server-info', '/api/server-info/auth-providers', '/api/error-messages']);

// Route comparisons and the signed upstream path must describe exactly the
// same resource, even if a downstream component performs URL decoding.
export function route(request, web, websocket) {
  const { headers, method, url } = request;
  const read = method === 'GET' || method === 'HEAD';

  if (headers.host !== web.host || !METHODS.has(method)) throw new Rejected();
  if (headers.origin && headers.origin !== web.origin) throw new Rejected();
  if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') throw new Rejected();
  if ((!read || websocket) && headers.origin !== web.origin) throw new Rejected();
  if (!headers.origin && headers['sec-fetch-site'] !== 'same-origin') throw new Rejected();
  if (headers.dpop || (read && (headers['transfer-encoding'] || Number(headers['content-length'])))) {
    throw new Rejected();
  }

  if (!url.startsWith('/_af/') || url.includes('#') || url.includes('\\')) throw new Rejected();
  const target = url.slice('/_af'.length);
  const path = target.split('?')[0];
  const parsed = new URL(target, web);

  if (parsed.origin !== web.origin || parsed.pathname !== path ||
      !/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes('//')) throw new Rejected();

  const query = parsed.searchParams;

  if (websocket) {
    if (method !== 'GET' || !SOCKET.test(path) || headers.authorization ||
        (query.has('cp') && query.get('cp') !== 'web') ||
        headers.upgrade?.toLowerCase() !== 'websocket' ||
        headers['sec-websocket-version'] !== '13' ||
        !/^[A-Za-z0-9+/]{22}==$/.test(headers['sec-websocket-key'] || '')) throw new Rejected();
    for (const name of query.keys()) {
      if (!WS_KEYS.has(name) || query.getAll(name).length !== 1) throw new Rejected();
    }
    return { type: 'socket', path, marker: query.get('token'), query };
  }
  if (path.startsWith('/auth/')) return { type: 'auth', path: path.slice('/auth'.length), query };
  for (const name of query.keys()) {
    if (/^(?:access_token|token|refresh_token|authorization|dpop)$/i.test(name)) throw new Rejected();
  }
  if (read && DISCOVERY.has(path)) return { type: 'public', target };
  const verify = /^\/api\/user\/verify\/(afweb-[a-zA-Z0-9_-]{43})$/.exec(path);

  if (method === 'GET' && verify && !parsed.search) return { type: 'verify', marker: verify[1] };
  const allowed = (method === 'DELETE' && path === '/api/user') || API.some((prefix) => prefix.test(path));

  if (!allowed || /\/collab\/[^/]+\/json\/?$/i.test(path)) throw new Rejected();

  return { type: 'api', target, marker: bearer(request) };
}

export function bearer(request) {
  return /^Bearer (afweb-[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
}

export function signedTarget(action, token) {
  if (action.type === 'verify') return '/api/user/verify/' + encodeURIComponent(token);
  if (action.type !== 'socket') return action.target;
  action.query.set('token', token);
  return action.path + '?' + action.query.toString();
}
