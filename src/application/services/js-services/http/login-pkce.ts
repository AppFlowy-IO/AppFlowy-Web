import { digest } from 'lib0/hash/sha256';

const STORAGE_PREFIX = 'appflowy.login.pkce.';
const MAX_AGE_MS = 60 * 60 * 1000;

function randomHex(length: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Email links may open in another tab. Other providers return to the initiating tab.
export function beginLoginPKCE(callback: string, email = false) {
  const url = new URL(callback);

  if (url.origin !== window.location.origin || url.pathname !== '/auth/callback') {
    throw new Error('Invalid login callback');
  }

  const verifier = randomHex(32);
  const hash = digest(Uint8Array.from(verifier, (char) => char.charCodeAt(0)));
  const challenge = btoa(String.fromCharCode(...hash))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const id = `${Date.now()}.${randomHex(16)}`;
  const storage = email ? localStorage : sessionStorage;

  for (const key of Object.keys(storage)) {
    if (key.startsWith(STORAGE_PREFIX) && !isCurrentAttempt(key.slice(STORAGE_PREFIX.length))) storage.removeItem(key);
  }

  storage.setItem(STORAGE_PREFIX + id, verifier);
  url.searchParams.set('loginAttempt', id);
  return { callback: url.toString(), code_challenge: challenge, code_challenge_method: 's256' };
}

function isCurrentAttempt(id: string): boolean {
  const issuedAt = Number(id.split('.')[0]);

  return /^\d{13}\.[0-9a-f]{32}$/.test(id) && issuedAt <= Date.now() && Date.now() - issuedAt < MAX_AGE_MS;
}

export function takeLoginVerifier(url: URL): string {
  const id = url.searchParams.get('loginAttempt');

  if (id && isCurrentAttempt(id) && url.origin === window.location.origin && url.pathname === '/auth/callback') {
    const key = STORAGE_PREFIX + id;

    for (const storage of [sessionStorage, localStorage]) {
      const verifier = storage.getItem(key);

      if (verifier) {
        storage.removeItem(key);
        return verifier;
      }
    }
  }

  throw new Error('This sign-in request has expired. Start sign-in again in this browser.');
}
