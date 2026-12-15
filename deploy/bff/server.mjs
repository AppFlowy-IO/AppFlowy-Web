import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream';

import { authClient, login } from './login.mjs';
import { route, signedTarget } from './policy.mjs';
import { readCookie, Rejected, SESSION, Sessions } from './session.mjs';
import { connection } from './transport.mjs';

const requestHeaders = [
  'accept', 'accept-language', 'content-type', 'content-length', 'content-encoding', 'if-match', 'if-none-match',
  'range', 'if-range', 'cache-control', 'client-version', 'client-timestamp', 'device-id', 'idempotency-key',
  'x-request-stream-id', 'x-request-time', 'x-appflowy-sync-lane', 'x-transcription-duration',
  'prefer', 'x-appflowy-media-retry',
];
const responseHeaders = [
  'content-type', 'content-length', 'content-range', 'accept-ranges', 'content-encoding', 'content-disposition',
  'etag', 'last-modified', 'retry-after', 'x-request-id', 'x-request-stream-id', 'x-appflowy-duplicate-task-id',
];
const security = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; sandbox; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function select(headers, allowed) {
  return Object.fromEntries(allowed.filter((key) => headers[key] !== undefined).map((key) => [key, headers[key]]));
}

function reject(response, error) {
  if (response.headersSent) return response.destroy();
  const status = error instanceof Rejected ? error.status : 503;

  response.writeHead(status, { ...security, 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ error: status >= 500 ? 'temporarily_unavailable' : 'request_denied' }));
}

async function prepare(request, action, config) {
  const headers = { ...config.upstream.headers, ...select(request.headers, requestHeaders) };
  const method = request.method;
  const { gateway, sessions, signer } = config;
  let path = action.target;

  headers['x-platform'] = 'web';
  if (request.headers['x-host']) headers['x-host'] = gateway.origin;
  if (action.type !== 'public') {
    const session = await sessions.get(readCookie(request, SESSION), action.marker);

    path = signedTarget(action, session.access);
    headers.authorization = 'Bearer ' + session.access;
    headers.dpop = signer.proof(method, gateway.origin, path, session.access);
  }
  return { ...config.upstream, method, path, headers };
}

// Only the bootstrap result is public. A downstream error or diagnostic
// must never echo the private verify path, which carries a GoTrue JWT.
async function sendVerification(result, response) {
  if (result.statusCode !== 200) {
    result.destroy();
    throw new Rejected(result.statusCode >= 500 ? 502 : 401);
  }
  let body = '';

  result.setEncoding('utf8');
  for await (const chunk of result) {
    body += chunk;
    if (body.length > 8192) throw new Rejected(502);
  }
  const payload = JSON.parse(body);

  if (payload.code !== 0 || typeof payload.data?.is_new !== 'boolean') throw new Rejected(401);
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ code: 0, message: 'OK', data: { is_new: payload.data.is_new } }));
}

// Each session client captures one validated visitor address. This also binds
// background WebSocket refreshes to the address of the original handshake.
function forVisitor(config, headers) {
  const { gateway, gotrue, redis, transport } = config;
  const authURL = new URL(gotrue);
  const auth = authClient(authURL, connection(authURL, transport, headers));
  const upstream = connection(gateway, transport, headers);

  return { ...config, upstream, sessions: new Sessions(redis, auth) };
}

async function handle(request, response, service) {
  if (request.url === '/health' && request.method === 'GET') {
    response.writeHead(service.redis.isReady ? 200 : 503);
    return response.end();
  }
  const action = route(request, service.web, false);
  const config = forVisitor(service, request.headers);

  for (const [name, value] of Object.entries(security)) response.setHeader(name, value);
  if (action.type === 'auth') return login(action, request, response, config);
  const options = await prepare(request, action, config);

  if (response.destroyed || request.aborted) return;
  const upstream = httpsRequest(options, (result) => {
    // Never redirect a credential-bearing operation or relay Set-Cookie and
    // other origin-changing headers from an upstream service to the browser.
    if (result.statusCode >= 300 && result.statusCode < 400 && result.statusCode !== 304) {
      result.destroy();
      return reject(response, new Rejected(502));
    }
    if (action.type === 'verify') {
      return sendVerification(result, response).catch((error) => reject(response, error));
    }
    response.writeHead(result.statusCode, select(result.headers, responseHeaders));
    pipeline(result, response, () => {});
  });

  upstream.on('error', () => reject(response, new Rejected(502)));
  upstream.setTimeout(210_000, () => upstream.destroy());
  response.on('close', () => upstream.destroy());
  request.on('error', () => upstream.destroy());
  request.pipe(upstream);
}

function rejectSocket(socket, error) {
  if (socket.destroyed || socket.writableEnded) return;
  const status = error instanceof Rejected ? error.status : 503;
  socket.end('HTTP/1.1 ' + status + ' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}

async function upgrade(request, socket, head, service) {
  socket.on('error', () => socket.destroy());
  const action = route(request, service.web, true);
  const config = forVisitor(service, request.headers);
  const options = await prepare(request, action, config);

  if (socket.destroyed) return;
  Object.assign(options.headers, {
    connection: 'Upgrade', upgrade: 'websocket',
    'sec-websocket-key': request.headers['sec-websocket-key'],
    'sec-websocket-version': '13',
  });
  const upstream = httpsRequest(options);

  socket.once('close', () => upstream.destroy());
  upstream.setTimeout(10_000, () => upstream.destroy());
  upstream.once('error', () => rejectSocket(socket, new Rejected(502)));
  upstream.once('response', (result) => {
    result.destroy();
    rejectSocket(socket, new Rejected([401,403,429].includes(result.statusCode) ? result.statusCode : 502));
  });
  upstream.once('upgrade', (result, remote, first) => {
    const accept = result.headers['sec-websocket-accept'];

    if (socket.destroyed || result.statusCode !== 101 || !accept) {
      remote.destroy();
      return rejectSocket(socket, new Rejected(502));
    }
    remote.setTimeout(0);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    if (first.length) socket.write(first);
    if (head.length) remote.write(head);
    const checkSession = setInterval(() => {
      config.sessions.get(readCookie(request, SESSION), action.marker).catch(() => socket.destroy());
    }, 60_000);

    socket.once('close', () => {
      clearInterval(checkSession);
      remote.destroy();
    });
    remote.on('error', () => socket.destroy());
    remote.once('close', () => socket.destroy());
    socket.pipe(remote).pipe(socket);
  });
  upstream.end();
}

export function webServer(config) {
  const server = createServer((request, response) => {
    handle(request, response, config).catch((error) => reject(response, error));
  });

  server.on('upgrade', (request, socket, head) => {
    upgrade(request, socket, head, config).catch((error) => rejectSocket(socket, error));
  });
  return server;
}
