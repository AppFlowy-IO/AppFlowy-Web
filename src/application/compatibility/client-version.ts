import { normalizeVersion } from './evaluate';
import policy from './web-server-compatibility.json';

// Embedded in the bundle: a stale browser tab must keep reporting the version it loaded.
export const WEB_CLIENT_VERSION =
  typeof __APPFLOWY_WEB_VERSION__ === 'string' ? __APPFLOWY_WEB_VERSION__ : policy.source_build_version;

/**
 * Report the bundled release as `major.minor.patch`, including its pre-release when present.
 * A nonstandard build label uses its leading version (`0.20.11_test` reports `0.20.11`)
 * or `fallback` when it has none.
 */
export function reportedClientVersion(buildVersion: string, fallback: string): string {
  const version = normalizeVersion(buildVersion)?.version;

  if (version) return version;

  return /^[vV]?((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))/.exec(buildVersion.trim())?.[1] ?? fallback;
}

/**
 * Version sent with linked-view creation, realtime handshakes and collab writes.
 * Earlier builds sent `0.10.0` on the socket and `web` with collab writes.
 */
export const WEB_CLIENT_REPORTED_VERSION = reportedClientVersion(WEB_CLIENT_VERSION, policy.source_build_version);
