import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { createClient } from '@redis/client';

import { hash, signer } from '../proof.mjs';
import { webServer } from '../server.mjs';
import { Sessions } from '../session.mjs';
import { connection, privateTransport } from '../transport.mjs';

const web = new URL('https://web.example.test');
const gotrue = 'https://cloud.example.test/gotrue';
const verifier = 'f'.repeat(64);
const login = { auth_code: 'one-time-code', code_verifier: verifier };
const grant = '/auth/token?grant_type=pkce';
const callback = web.origin + '/auth/callback?loginAttempt=' + Date.now() + '.' + 'a'.repeat(32);
const pkce = { code_challenge: hash(verifier), code_challenge_method: 's256' };
const authorize = '/auth/authorize?' + new URLSearchParams({ provider: 'google', redirect_to: callback, ...pkce });
const raw = {
  access_token: 'private.access.credential', refresh_token: 'private-refresh', provider_token: 'private-oidc',
  expires_in: 3600, user: { id: 'user', email: 'user@example.test', private: 'private-profile' },
};

function checkProof(req, gateway, jwk) {
  assert.equal(req.headers.authorization, 'Bearer ' + raw.access_token);
  assert.equal(req.headers.cookie, undefined);
  assert.equal(req.headers['x-platform'], 'web');
  const [header, body, signature] = req.headers.dpop.split('.');
  const decode = (s) => JSON.parse(Buffer.from(s, 'base64url'));

  assert.deepEqual(decode(header), { typ: 'dpop+jwt', alg: 'ES256', jwk });
  assert(!('d' in jwk));
  assert(verify('sha256', Buffer.from(header + '.' + body), {
    key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363',
  }, Buffer.from(signature, 'base64url')));
  const { htm, htu, ath, qsh, iat, jti } = decode(body);
  const parts = req.url.split('?');

  assert.equal(htm, req.method);
  assert.equal(htu, gateway.origin + parts.shift());
  assert.equal(qsh, hash(parts.join('?')));
  assert.equal(ath, hash(raw.access_token));
  assert(Math.abs(iat - Date.now() / 1000) < 10);
  assert.match(jti, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  return jti;
}

// No developer services, shared credentials, TCP Redis port or external network.
async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'afbff-'));
  const path = join(dir, 'redis.sock');
  const child = spawn('redis-server', [
    '--dir', dir, '--port', '0', '--unixsocket', path, '--save', '', '--appendonly', 'no',
  ], { stdio: 'ignore' });
  const redis = createClient({ socket: { path, reconnectStrategy: false } });

  t.after(async () => {
    if (redis.isOpen) redis.destroy();
    if (child.exitCode == null && child.kill()) await once(child, 'exit');
    rmSync(dir, { recursive: true, force: true });
  });
  for (let n = 0; n < 200 && !existsSync(path); n++) await delay(10);
  await redis.connect();

  const requests = [];
  const auth = [];
  const sessions = new Sessions(redis, async (path, data, token) => {
    auth.push({ path, data, token });
    if (path.endsWith('=refresh_token')) {
      await delay(50);
      return { ...raw, refresh_token: 'private-rotated' };
    }
    return raw;
  });
  const keyFile = join(dir, 'fixture.pem');
  const certFile = join(dir, 'fixture.crt');

  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
    '-keyout', keyFile, '-out', certFile, '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const cert = readFileSync(certFile);
  const key = signer(keyFile);
  const gateway = new URL('https://cloud.example.test');
  const verifyTLS = (req) => {
    assert(req.socket.authorized);
    assert.equal(req.socket.servername, 'localhost');
    assert.equal(req.headers['x-appflowy-web-mtls'], undefined);
    assert.equal(req.headers.host, gateway.host);
    assert.equal(req.headers['x-real-ip'], '192.0.2.44');
    assert.equal(req.headers['x-forwarded-for'], undefined);
  };
  const cloud = createServer({
    cert, key: readFileSync(keyFile), ca: cert, requestCert: true, rejectUnauthorized: true,
  }, async (req, res) => {
    verifyTLS(req);
    if (req.url.startsWith('/gotrue/')) {
      let content = '';

      req.setEncoding('utf8');
      for await (const part of req) content += part;
      const result = await sessions.auth(req.url.slice('/gotrue'.length), content ? JSON.parse(content) : undefined,
        req.headers.authorization?.slice('Bearer '.length));

      return res.end(JSON.stringify(result));
    }
    requests.push(req);
    res.setHeader('Set-Cookie', 'invalid=private-jwt');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 0, message: req.url, data: { is_new: true } }));
  });
  const sockets = new Set();

  cloud.on('upgrade', (req, socket) => {
    verifyTLS(req);
    requests.push(req);
    sockets.add(socket);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] +
      '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  });
  cloud.listen(0, '127.0.0.1');
  await once(cloud, 'listening');
  const transport = privateTransport({
    APPFLOWY_WEB_BFF_PRIVATE_URL: 'https://localhost:' + cloud.address().port,
    APPFLOWY_WEB_BFF_TLS_CA_FILE: certFile, APPFLOWY_WEB_BFF_TLS_KEY_FILE: keyFile,
    APPFLOWY_WEB_BFF_TLS_CERT_FILE: certFile,
  });
  const server = webServer({ web, gateway, gotrue, redis, signer: key, transport });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    sockets.forEach((socket) => socket.destroy());
    transport.agent.destroy();
    server.close();
    cloud.close();
  });

  function call(path, headers = {}, data) {
    return new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1', port: server.address().port, path: '/_af' + path,
        method: data ? 'POST' : 'GET', headers: {
          host: web.host, origin: web.origin, 'sec-fetch-site': 'same-origin',
          'x-real-ip': '192.0.2.44', 'x-forwarded-for': '192.0.2.99', 'x-appflowy-web-mtls': 'spoofed',
          'content-type': 'application/json', ...headers,
        },
      }, (res) => {
        let body = '';
        res.on('data', (data) => { body += data; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      });

      req.on('upgrade', (res, socket) => {
        sockets.add(socket);
        resolve({ status: res.statusCode });
      });
      req.on('error', reject);
      req.end(data && JSON.stringify(data));
    });
  }
  return { auth, call, requests, proof: (req) => checkProof(req, gateway, key.jwk), redis, sessions };
}

const cookieOf = (response) => response.headers['set-cookie'][0].split(';')[0];

test('PKCE exchange, signed HTTPS, WebSocket, fallback and logout', async (t) => {
  const { call, auth, requests, proof } = await setup(t);
  const start = await call(authorize);

  assert.equal(start.status, 302);
  assert.match(start.headers['set-cookie'][0], /^__Host-af-flow=.*; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  const challenge = new URL(start.headers.location).searchParams.get('code_challenge');

  assert.equal(new URL(start.headers.location).origin, new URL(gotrue).origin);
  assert.notEqual(challenge, pkce.code_challenge);
  const cookie = cookieOf(start);
  const result = await call(grant, { cookie }, login);

  assert.equal(result.status, 200);
  assert.equal(hash(auth[0].data.code_verifier), challenge);
  assert.doesNotMatch(result.body, /private/);
  assert.match(result.headers['set-cookie'][0], /^__Host-af-session=.*; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  assert.equal((await call(grant, { cookie }, login)).status, 401);
  const marker = JSON.parse(result.body).access_token;
  const session = cookieOf(result);
  const headers = { cookie: session, authorization: 'Bearer ' + marker };
  const verify = await call('/api/user/verify/' + marker, { cookie: session });

  assert.equal(verify.status, 200);
  assert.doesNotMatch(verify.body, /private/);
  assert.equal(requests.at(-1).url, '/api/user/verify/' + raw.access_token);
  const list = await call('/api/workspace?filter=hello%20world&key=a+b', headers);

  assert.equal(list.status, 200);
  assert.equal(list.headers['set-cookie'], undefined);
  assert.equal(requests.at(-1).url, '/api/workspace?filter=hello%20world&key=a+b');
  const fallback = await call('/api/workspace/v1/id/collab/full-sync/batch', {
    ...headers, 'device-id': 'web-device', 'x-appflowy-sync-lane': 'slow', 'x-host': 'untrusted',
  }, { payload: true });

  assert.equal(fallback.status, 200);
  assert.equal(requests.at(-1).headers['device-id'], 'web-device');
  assert.equal(requests.at(-1).headers['x-appflowy-sync-lane'], 'slow');
  assert.equal(requests.at(-1).headers['x-host'], new URL(gotrue).origin);
  const ws = await call('/ws/v2/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/?deviceId=device&token=' + marker, {
    cookie: session, connection: 'Upgrade', upgrade: 'websocket',
    'sec-websocket-key': randomBytes(16).toString('base64'), 'sec-websocket-version': '13',
  });

  assert.equal(ws.status, 101);
  assert.equal(new URL(requests.at(-1).url, web).searchParams.get('token'), raw.access_token);
  assert.equal(new Set(requests.map(proof)).size, 4);
  assert.equal((await call('/auth/logout?scope=local', headers, {})).status, 200);
  assert.equal(auth.at(-1).token, raw.access_token);
  assert.equal((await call('/api/workspace', headers)).status, 401);
});

test('no forwarding on an untrusted origin, missing browser factor, or ambiguous target', async (t) => {
  const { call, auth, requests } = await setup(t);
  const flow = cookieOf(await call(authorize));

  assert.equal((await call(authorize.replace('web.example.test', 'other.test'))).status, 400);

  assert.equal((await call(authorize, { 'x-real-ip': '' })).status, 403);
  assert.equal((await call('/api/server-info', { 'x-real-ip': '192.0.2.99, 192.0.2.44' })).status, 403);
  assert.equal((await call(grant, {}, login)).status, 400);
  assert.equal((await call(grant, { cookie: flow }, { ...login, code_verifier: 'a'.repeat(64) })).status, 401);
  assert.equal((await call(grant, { cookie: flow }, login)).status, 401);
  assert.equal((await call('/auth/token?grant_type=password', {}, { password: 'irrelevant' })).status, 403);
  assert.equal((await call('/auth/token?grant_type=refresh_token', {}, raw)).status, 401);
  assert.equal((await call('/api/workspace', { authorization: 'Bearer ' + raw.access_token })).status, 401);
  assert.equal(auth.length, 0);
  const result = await call(grant, { cookie: cookieOf(await call(authorize)) }, login);
  const cookie = cookieOf(result);
  const authorization = 'Bearer ' + JSON.parse(result.body).access_token;
  const headers = { cookie, authorization };
  const url = '/api/workspace';

  for (const override of [{ origin: 'https://other.test' }, { 'sec-fetch-site': 'cross-site' },
    { dpop: 'foreign' }, { host: 'other.test' }, { cookie: cookie + '; ' + cookie },
    { authorization: '' }, { cookie: '' }, { authorization: 'Bearer afweb-' + 'x'.repeat(43) }]) {
    assert((await call(url, { ...headers, ...override })).status >= 400);
  }
  for (const path of ['/admin', '/api/user/verify/fake.jwt.token', '/api/workspace?token=invalid',
    '/api/workspace/../../admin', '/api/workspace/%2E%2E/admin', '/api/workspace/v1/ws/collab/obj/json',
    '/api/workspace//admin', '//other.test/api/workspace', '/api/mcp']) {
    assert.equal((await call(path, headers)).status, 403, path);
  }
  assert.equal(requests.length, 0);
  assert.equal((await call('/api/server-info')).status, 200);
  assert.equal(requests[0].headers.authorization, undefined);
  assert.equal(requests[0].headers.dpop, undefined);
});

test('bootstrap routes work before login and never forward browser credentials', async (t) => {
  const { call, requests } = await setup(t);
  const catalog = '/api/error-messages?schema_version=1&platform=web&client_version=0.19.0&locale=en';

  for (const path of ['/api/server-info', '/api/server-info/auth-providers', catalog]) {
    assert.equal((await call(path, { authorization: 'Bearer ignored', cookie: 'other=ignored' })).status, 200);
    const upstream = requests.at(-1);

    assert.equal(upstream.url, path);
    for (const name of ['authorization', 'cookie', 'dpop']) assert.equal(upstream.headers[name], undefined);
  }
  for (const path of ['/api/error-messages/internal', '/api/error-messages?token=foo', '/api/server-info/private']) {
    assert.equal((await call(path)).status, 403);
  }
  assert.equal((await call('/api/error-messages', {}, {})).status, 403);
  assert.equal(requests.length, 3);
});

test('magic links use the server challenge, replica refresh coalesces, logout wins stale rotations', async (t) => {
  const { call, auth, redis, sessions } = await setup(t);
  const result = await call('/auth/magiclink?redirect_to=' + encodeURIComponent(callback), {}, {
    ...pkce, email: raw.user.email,
  });

  assert.equal(result.status, 200);
  const exchange = await call(grant, { cookie: cookieOf(result) }, login);

  assert.equal(hash(auth[1].data.code_verifier), auth[0].data.code_challenge);
  const marker = JSON.parse(exchange.body).refresh_token;
  const sid = cookieOf(exchange).split('=')[1];
  const other = new Sessions(redis, sessions.auth);

  await Promise.all([sessions.get(sid, marker, true), other.get(sid, marker, true)]);
  assert.equal(auth.filter((req) => req.path.endsWith('=refresh_token')).length, 1);
  const stale = sessions.get(sid, marker, true);

  for (let n = 0; n < 20 && auth.length < 4; n++) await delay(2);
  assert.equal(auth.length, 4);
  await other.logout(sid, marker);
  await assert.rejects(stale, { status: 401 });
  await assert.rejects(other.get(sid, marker), { status: 401 });
});

test('mTLS configuration fails closed, private TLS identity differs from public Host', () => {
  assert.throws(() => privateTransport({}));
  assert.throws(() => privateTransport({ APPFLOWY_WEB_BFF_PRIVATE_URL: 'https://private:8444' }));
  assert.throws(() => privateTransport({ APPFLOWY_WEB_BFF_TLS_CERT_FILE: '/missing.crt' }));
  const gateway = new URL(gotrue);
  const headers = { 'x-real-ip': '192.0.2.44' };
  const tls = { peer: new URL('https://web-ingress:8444') };
  const privateRequest = connection(gateway, tls, headers);

  assert.equal(privateRequest.headers.host, gateway.host);
  assert.equal(privateRequest.hostname, 'web-ingress');
  assert.equal(privateRequest.servername, 'web-ingress');
  assert.equal(privateRequest.port, '8444');
  assert.throws(() => connection(gateway, tls, {}), { status: 403 });
});
