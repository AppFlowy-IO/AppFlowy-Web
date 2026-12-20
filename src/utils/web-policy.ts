import Dexie from 'dexie';
import validVersion from 'semver/functions/valid';

import { WEB_POLICY_DATABASE } from './web-session';

const MAX_RESPONSE = 128 * 1024;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
// The historical server-info identity cannot authorize a change of authentication mode.
const LEGACY_PUBLIC_KEY = '9CuBHPRFWVKp_QlOKHBDN08P2IyJv2NqDTs_BFve1r4';

type Policy = {
  version: 1;
  origin: string;
  mode: 'off' | 'protect' | 'enforce';
  native_signing: boolean;
  web_session_enabled: boolean;
  revision: number;
  issued_at: number;
  expires_at: number;
  key_id: string;
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Web sign-in policy unavailable');
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function decode(value: unknown, size: number) {
  check(typeof value === 'string' && value.length === Math.ceil(size * 4 / 3));
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));

  check(binary.length === size && btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === value);

  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function pinnedKeys(raw: string, origin: string) {
  const config: unknown = JSON.parse(raw);

  check(record(config) && Object.keys(config).length > 0);
  const keys = new Map<string, ReturnType<typeof decode>>();

  for (const [address, pins] of Object.entries(config)) {
    check(address.startsWith('https://') && new URL(address).origin === address);
    check(record(pins) && Object.keys(pins).length > 0 && Object.keys(pins).length <= 8);

    for (const [id, encoded] of Object.entries(pins)) {
      check(KEY_ID.test(id) && encoded !== LEGACY_PUBLIC_KEY);
      const key = decode(encoded, 32);

      check(key[0] > 1 || key.subarray(1).some((n) => n !== 0));
      if (address === origin) keys.set(id, key);
    }
  }

  return keys;
}

async function discover(endpoint: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    // Never attach a session marker, login callback URL, bearer or cookies.
    const response = await fetch(endpoint, {
      headers: { 'x-platform': 'web' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });

    check(response.status === 200 && !response.redirected && response.body);
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let text = '';

    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const { value } = part;

      size += value.byteLength;
      check(size <= MAX_RESPONSE);
      text += decoder.decode(value, { stream: true });
    }

    const result: unknown = JSON.parse(text + decoder.decode());

    check(record(result) && result.code === 0 && record(result.data) && typeof result.data.version === 'string');

    return result.data;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

function validate(value: unknown, origin: string): asserts value is Policy {
  check(record(value) && Object.keys(value).length === 9);
  check(value.version === 1 && value.origin === origin);
  check(value.mode === 'off' || value.mode === 'protect' || value.mode === 'enforce');
  check(typeof value.native_signing === 'boolean' && typeof value.web_session_enabled === 'boolean');
  check(value.mode !== 'off' || (!value.native_signing && !value.web_session_enabled));
  check(value.mode !== 'enforce' || value.native_signing);
  check(positive(value.revision) && typeof value.key_id === 'string' && KEY_ID.test(value.key_id));
  check(positive(value.issued_at) && positive(value.expires_at) && value.expires_at - value.issued_at === 300);
  const now = Math.floor(Date.now() / 1000);

  check(value.issued_at <= now + 30 && value.expires_at > now);
}

async function verifiedPolicy(data: Record<string, unknown>, origin: string, keys: ReturnType<typeof pinnedKeys>) {
  if (!('official_client_policy' in data) && !('policy_signature' in data)) {
    // Only an actual pre-policy Cloud server-info response can take this path.
    check(typeof data.version === 'string' && /^\d/.test(data.version) && validVersion(data.version));

    return;
  }

  const policy = data.official_client_policy;

  validate(policy, origin);
  const raw = keys.get(policy.key_id);

  check(raw);
  const key = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
  const signed = [
    'appflowy-client-policy-v1', origin, policy.mode, policy.native_signing, policy.web_session_enabled,
    policy.revision, policy.issued_at, policy.expires_at, policy.key_id,
  ].join('\n');

  check(await crypto.subtle.verify('Ed25519', key, decode(data.policy_signature, 64), new TextEncoder().encode(signed)));

  return policy;
}

// Read and advance in one IndexedDB transaction so a slower tab cannot overwrite
// a stronger revision. Expiry and key rotation can change without a policy change.
async function remember(origin: string, policy?: Policy) {
  const db = new Dexie(WEB_POLICY_DATABASE);

  db.version(1).stores({ decisions: 'origin' });
  const decisions = db.table<{ origin: string; revision: number; settings: string }, string>('decisions');

  try {
    await db.transaction('rw', decisions, async () => {
      const previous = await decisions.get(origin);

      if (!policy) {
        check(previous === undefined);

        return;
      }

      const settings = [policy.mode, policy.native_signing, policy.web_session_enabled].join('/');

      if (previous !== undefined) {
        check(positive(previous.revision) && policy.revision >= previous.revision);
        if (policy.revision === previous.revision) {
          check(previous.settings === settings);

          return;
        }
      }

      await decisions.put({ origin, revision: policy.revision, settings });
    });
  } finally {
    db.close();
  }
}

/** Decide once before starting Web. Runtime routing always stays on the configured hosts. */
export async function selectWebSession(raw: string, cloud: string, web: string, required: boolean): Promise<boolean> {
  const url = new URL(cloud, web);
  const keys = pinnedKeys(raw, url.origin);

  if (!keys.size) return required;
  check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash);
  const root = required ? web + '/_af' : url.href.replace(/\/+$/, '');

  check(root.startsWith('https://'));
  const data = await discover(root + '/api/server-info');
  const policy = await verifiedPolicy(data, url.origin, keys);

  await remember(url.origin, policy);
  check(policy?.mode !== 'enforce' || policy.web_session_enabled);
  const enabled = required || policy?.web_session_enabled === true;

  check(!enabled || web.startsWith('https://'));

  return enabled;
}
