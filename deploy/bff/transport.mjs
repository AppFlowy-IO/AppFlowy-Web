import { readFileSync } from 'node:fs';
import { Agent } from 'node:https';
import { isIP } from 'node:net';
import { createSecureContext } from 'node:tls';

import { Rejected } from './session.mjs';

export function endpoint(value, allowPath = false) {
  const url = new URL(value);

  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      (!allowPath && url.pathname !== '/')) throw new Error('Invalid BFF endpoint');
  return url;
}

// TLS peer identity follows the private service name. Host and proof identity
// continue to use the public origin. There is no alternate destination on error.
export function privateTransport(env) {
  const { APPFLOWY_WEB_BFF_PRIVATE_URL: url, APPFLOWY_WEB_BFF_TLS_CA_FILE: ca,
    APPFLOWY_WEB_BFF_TLS_CERT_FILE: cert, APPFLOWY_WEB_BFF_TLS_KEY_FILE: key } = env;
  const settings = [url, ca, cert, key];

  if (!settings.every(Boolean)) throw new Error('Incomplete Web mTLS configuration');
  const peer = endpoint(url);
  const secureContext = createSecureContext({
    ca: readFileSync(ca), cert: readFileSync(cert), key: readFileSync(key), minVersion: 'TLSv1.2',
  });
  const agent = new Agent({ keepAlive: true, secureContext, rejectUnauthorized: true });

  return { peer, agent };
}

// Only the edge Nginx may reach this listener. It overwrites X-Real-IP from
// the validated remote address. Reject missing, ambiguous or malformed IPs.
export function connection(destination, { peer, agent }, headers) {
  const address = headers['x-real-ip'];

  if (!isIP(address)) throw new Rejected();
  return {
    hostname: peer.hostname, port: peer.port || 443, agent,
    headers: { host: destination.host, 'x-real-ip': address },
    servername: isIP(peer.hostname) ? '' : peer.hostname,
  };
}
