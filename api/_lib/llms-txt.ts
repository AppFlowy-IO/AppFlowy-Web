/**
 * llms.txt (https://llmstxt.org): a Markdown file at the site root that tells
 * AI agents what the site is and where its key pages are.
 *
 * Every deployment serves one, and its links carry that deployment's own
 * address, taken from the request host. A self-hosted workspace therefore
 * describes itself, not appflowy.com.
 *
 * Shared by the Vercel function and the self-hosted Bun server. The nginx-only
 * image has no server code, so docker/nginx.conf fills in the same two files
 * by the same rules. deploy/llms-txt.test.ts keeps the three in step.
 */

// The file of any deployment. `{{origin}}` stands for the site's own origin.
export const SITE_FILE_NAME = 'llms.txt';

// The official domain also hosts the marketing site, so its file lists those
// pages (pricing, comparisons, blog). They exist on no other domain.
export const OFFICIAL_SITE_FILE_NAME = 'llms.official.txt';
export const OFFICIAL_HOSTNAME = 'appflowy.com';

const ORIGIN_PLACEHOLDER = /\{\{origin\}\}/g;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const IPV4_OCTET = '(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])';
const PORT = '(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])';

/**
 * A site's address as a Host header carries it, in lower case and without a
 * trailing dot: an IPv4 address or a host name of at most 253 characters
 * (group 1), then an optional port from 1 to 65535 (group 2). A host name's
 * last label is not a number, which would make it a malformed IPv4 address.
 *
 * The address is written into the file, so a Host header holding anything
 * else (a path, credentials, Markdown) is refused instead of echoed.
 * docker/nginx.conf holds this same expression.
 */
export const SITE_ADDRESS_PATTERN = new RegExp(
  `^(?=[^:]{1,253}(?::|$))(${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}|(?:${LABEL}\\.)*(?![0-9]+(?::|$))${LABEL})(?::(${PORT}))?$`
);

// The dot that ends a fully qualified host name, ahead of the port if there is one.
const TRAILING_DOT = /\.(:[^:]*)?$/;

// Links use https, like the canonical links in deploy/html.ts: no host is told
// reliably which scheme the visitor used. A host without a port, or with the
// default port of http or https, is therefore linked without one.
const DEFAULT_PORTS = new Set(['80', '443']);

/**
 * Builds the llms.txt of the site the request was sent to.
 *
 * @param host - The request's Host header, with or without a port.
 * @param readFile - Reads SITE_FILE_NAME or OFFICIAL_SITE_FILE_NAME; each host keeps the files in its own place.
 * @returns The file's text, or null when the host cannot be used in a link.
 * @throws When the file cannot be read.
 */
export function renderLlmsTxt(host: string | null | undefined, readFile: (fileName: string) => string): string | null {
  // "wiki.example.org." names the same host as "wiki.example.org".
  const site = (host ?? '').trim().toLowerCase().replace(TRAILING_DOT, '$1');
  const address = SITE_ADDRESS_PATTERN.exec(site);

  if (!address) {
    return null;
  }

  const [, hostname, port] = address;
  const origin = port && !DEFAULT_PORTS.has(port) ? `https://${hostname}:${port}` : `https://${hostname}`;
  const template = readFile(hostname === OFFICIAL_HOSTNAME ? OFFICIAL_SITE_FILE_NAME : SITE_FILE_NAME);

  return template.replace(ORIGIN_PLACEHOLDER, origin);
}
