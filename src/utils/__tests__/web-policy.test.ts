/** @jest-environment node */

import { generateKeyPairSync, sign } from 'node:crypto';

import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { selectWebSession } from '../web-policy';

// Same wire vector as the native verifier. Its public key never signs a real deployment.
const origin = 'https://cloud.example.org';
const web = 'https://app.example.test';
const other = 'https://private.example.org:8443';
const now = 1797300000;
const policy = {
  version: 1, origin, mode: 'enforce', native_signing: true, web_session_enabled: true,
  revision: 17, issued_at: now, expires_at: now + 300, key_id: 'test-2026',
};
const signature = 'dIPaPrHavbDbNs843j7VphOADg0WDJhUdR6Ft2regulw_8JH8PzcKDYrgOy1a0M9u_9A0wxT0Q8pg7JIpF-dDA';
const pair = generateKeyPairSync('ed25519');
const pins = {
  'test-2026': 'bKt_yPTNUxVaHk5xFAAgcN_f0XX8yNMZGyPlNpuikp8',
  next: pair.publicKey.export({ format: 'jwk' }).x!,
};
const keys = JSON.stringify({ [origin]: pins, [other]: pins });
const legacy = { version: '0.18.1' };
const signed = { ...legacy, official_client_policy: policy, policy_signature: signature };
let request: jest.SpiedFunction<typeof fetch>;

function reply(data: unknown) {
  request.mockResolvedValueOnce(Response.json({ code: 0, data }));
}

function publish(overrides: Partial<typeof policy>) {
  const value = { ...policy, key_id: 'next', ...overrides };
  const message = [
    'appflowy-client-policy-v1', value.origin, value.mode, value.native_signing, value.web_session_enabled,
    value.revision, value.issued_at, value.expires_at, value.key_id,
  ].join('\n');

  reply({
    ...legacy,
    official_client_policy: value,
    policy_signature: sign(null, Buffer.from(message), pair.privateKey).toString('base64url'),
  });
}

function discover(cloud = origin, required = false) {
  return selectWebSession(keys, cloud, web, required);
}

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
  request = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Dexie.delete('appflowy-web-policy');
});

it('selects same-origin sessions with the shared Ed25519 vector before sending credentials', async () => {
  reply(signed);
  await expect(discover(origin + '/')).resolves.toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(origin + '/api/server-info', {
    headers: { 'x-platform': 'web' },
    credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: expect.anything(),
  });
});

it('pins the normalized API origin even when Web is hosted separately', async () => {
  reply(signed);
  await expect(discover('https://CLOUD.EXAMPLE.ORG:443/cloud///')).resolves.toBe(true);
  expect(request).toHaveBeenCalledWith(origin + '/cloud/api/server-info', expect.objectContaining({
    headers: { 'x-platform': 'web' },
    credentials: 'omit',
  }));
});

it('retains the explicit Web session floor and discovers through its public bootstrap endpoint', async () => {
  publish({ mode: 'off', native_signing: false, web_session_enabled: false });
  await expect(discover(origin, true)).resolves.toBe(true);
  expect(request).toHaveBeenCalledWith(web + '/_af/api/server-info', expect.objectContaining({
    headers: { 'x-platform': 'web' },
    credentials: 'omit',
  }));
});

it('keeps unprovisioned deployments unchanged without sending any discovery request', async () => {
  await expect(discover('http://localhost:8000')).resolves.toBe(false);
  await expect(discover('https://unknown.example', true)).resolves.toBe(true);
  expect(request).not.toHaveBeenCalled();
});

it('preserves a reverse proxy prefix and accepts a real old server response only before the first signature', async () => {
  reply(legacy);
  await expect(discover(origin + '/cloud/')).resolves.toBe(false);
  expect(request).toHaveBeenCalledWith(origin + '/cloud/api/server-info', expect.anything());
  reply(signed);
  await expect(discover()).resolves.toBe(true);
  reply(legacy);
  await expect(discover()).rejects.toThrow();
  reply(legacy);
  await expect(discover(other)).resolves.toBe(false);
});

it('allows key rotation and newer signed rollback but rejects old or contradictory decisions across reloads', async () => {
  reply(signed);
  await expect(discover()).resolves.toBe(true);
  publish({ issued_at: now + 1, expires_at: now + 301 });
  await expect(discover()).resolves.toBe(true);
  publish({ mode: 'protect', web_session_enabled: false });
  await expect(discover()).rejects.toThrow();
  publish({ revision: 18, mode: 'protect', web_session_enabled: false });
  await expect(discover()).resolves.toBe(false);
  reply(signed);
  await expect(discover()).rejects.toThrow();
  publish({ revision: 1, origin: other, mode: 'protect' });
  await expect(discover(other)).resolves.toBe(true);
});

it('records native-only enforcement before blocking Web, even with a forced session', async () => {
  publish({ web_session_enabled: false });
  await expect(discover(origin, true)).rejects.toThrow();
  publish({ web_session_enabled: true, revision: 16 });
  await expect(discover()).rejects.toThrow();
  reply(legacy);
  await expect(discover()).rejects.toThrow();
});

it.each([
  {}, null, { version: '' }, { version: '01.2.3' }, { ...legacy, official_client_policy: null }, { ...legacy, policy_signature: null },
  { ...legacy, official_client_policy: policy }, { ...legacy, policy_signature: signature },
  { ...signed, policy_signature: signature + '=' }, { ...signed, policy_signature: 'A'.repeat(86) },
  { ...signed, official_client_policy: { ...policy, mode: 'protect' } },
  { ...signed, official_client_policy: { ...policy, key_id: 'unknown' } },
  { ...signed, official_client_policy: { ...policy, extra: 'unsolicited' } },
  { ...signed, official_client_policy: { ...policy, native_signing: 'true' } },
])('rejects incomplete, tampered or malformed response %p', async (data) => {
  reply(data);
  await expect(discover()).rejects.toThrow();
});

it.each([
  { origin: other }, { mode: 'invalid' }, { version: 2 }, { native_signing: false }, { mode: 'off' },
  { revision: 0 }, { revision: 1.5 }, { revision: Number.MAX_SAFE_INTEGER + 1 },
  { issued_at: now - 300, expires_at: now }, { issued_at: now + 31, expires_at: now + 331 },
  { expires_at: now + 301 },
])('refuses even signed unsafe policy %p', async (overrides) => {
  publish(overrides);
  await expect(discover()).rejects.toThrow();
});

it('never treats outages, redirects, oversized replies or error envelopes as an old server', async () => {
  for (const response of [
    new Response(null, { status: 304 }), new Response(null, { status: 404 }),
    Response.json({ code: 1, data: legacy }), new Response('x'.repeat(129 * 1024)),
    Object.defineProperty(Response.json({ code: 0, data: legacy }), 'redirected', { value: true }),
  ]) {
    request.mockResolvedValueOnce(response);
    await expect(discover()).rejects.toThrow();
  }

  await expect(discover()).rejects.toThrow('offline');
});

it('refuses malformed trust anchors before discovery', async () => {
  for (const value of [
    '{', '{}', JSON.stringify({ [origin + '/']: pins }), JSON.stringify({ 'http://test': pins }),
    JSON.stringify({ [origin]: { bad: 'not-a-key' } }), JSON.stringify({ [origin]: { 'bad id': pins.next } }),
    JSON.stringify({ [origin]: { old: '9CuBHPRFWVKp_QlOKHBDN08P2IyJv2NqDTs_BFve1r4' } }),
  ]) {
    await expect(selectWebSession(value, origin, web, false)).rejects.toThrow();
  }

  await expect(discover('https://name@cloud.example.org')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
