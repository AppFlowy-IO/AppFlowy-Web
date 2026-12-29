import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

import ipaddr from 'ipaddr.js';

import type { IncomingMessage } from 'node:http';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

export function parsePublicUrl(value: string): URL {
  const url = new URL(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');

  if (
    !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
    hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.internal') ||
    (isIP(hostname) && !isPublicAddress(hostname))
  ) throw new Error('Blocked public URL');
  return url;
}

async function requestPublicUrl(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
  signal.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await new Promise<{ address: string; family: number }[]>((resolve, reject) => {
      const abort = () => reject(signal.reason);

      signal.addEventListener('abort', abort, { once: true });
      void lookup(hostname, { all: true, verbatim: true }).then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', abort));
    });

  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw new Error('Blocked public address');
  signal.throwIfAborted();
  const address = addresses[0];

  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, {
      signal,
      // Connect to the checked IP directly; retain the original host for TLS
      // verification and virtual hosting. This also avoids a second DNS lookup
      // in runtimes that do not support Node's custom lookup callback.
      hostname: address.address,
      servername: isIP(hostname) ? undefined : hostname,
      family: address.family,
      headers: {
        Host: url.host,
        ...headers,
        'Accept-Encoding': 'identity',
      },
      agent: false,
    }, resolve);

    req.on('error', reject);
    req.end();
  });
}

export async function fetchPublicUrl(rawUrl: string, headers: Record<string, string>, signal: AbortSignal) {
  let url = parsePublicUrl(rawUrl);

  for (let redirect = 0; redirect <= 5; redirect++) {
    const response = await requestPublicUrl(url, headers, signal);

    if (!REDIRECT_STATUSES.has(response.statusCode ?? 0)) return { response, url };
    const location = response.headers.location;

    response.destroy();
    if (!location) throw new Error('Missing redirect');
    // Validate every hop, including its resolved address in requestPublicUrl.
    url = parsePublicUrl(new URL(location, url).href);
  }

  throw new Error('Too many redirects');
}
