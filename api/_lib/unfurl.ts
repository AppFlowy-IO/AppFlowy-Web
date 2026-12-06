// Server-side link unfurler.
//
// Mirrors the desktop DefaultParser
// (AppFlowy-Premium/frontend/appflowy_flutter/lib/plugins/document/presentation/
//  editor_plugins/link_preview/link_parsers/default_parser.dart)
// so web link mentions reach parity with the desktop app: a browser cannot
// scrape cross-origin pages (CORS), so the same fetch + metadata extraction
// runs here instead. Prefer Open Graph, fall back to <title>, then host.
//
// Dependency-free on purpose: only the <head> meta/link tags are needed, so we
// parse them directly rather than pulling an HTML parser into the function.

import { fetchPublicUrl } from './public-http';

import type { IncomingMessage } from 'node:http';

const MAX_HTML_BYTES = 50 * 1024; // the <head> carries all the metadata we read
const REQUEST_TIMEOUT_MS = 8000;
const DESCRIPTION_MAX_LENGTH = 240;
const USER_AGENT = 'Mozilla/5.0 (compatible; AppFlowyBot/1.0; +https://appflowy.io)';

export interface UnfurlImage {
  url: string;
}

export interface UnfurlResult {
  title: string;
  description: string;
  siteName?: string;
  image?: UnfurlImage;
  logo?: UnfurlImage;
  // A favicon variant for dark themes. Some sites (notably GitHub) ship a
  // near-black monochrome favicon that is invisible on a dark background; the
  // client picks this when in dark mode. Mirrors the desktop parser's
  // darkFaviconUrl.
  logoDark?: UnfurlImage;
}

const GITHUB_DARK_FAVICON = 'https://github.githubassets.com/favicons/favicon-dark.png';

function isGithubHost(host: string): boolean {
  return host === 'github.com' || host.endsWith('.github.com');
}

export async function unfurl(rawUrl: string, signal?: AbortSignal): Promise<UnfurlResult> {
  const controller = new AbortController();
  let response: IncomingMessage | undefined;
  const abort = () => {
    controller.abort();
    response?.destroy();
  };

  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);

  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const fetched = await fetchPublicUrl(rawUrl, {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    }, controller.signal);

    response = fetched.response;
    controller.signal.throwIfAborted();
    const url = fetched.url;
    const host = url.hostname.replace(/^www\./, '');
    const contentType = response.headers['content-type']?.toLowerCase() ?? '';

    if (!isHtml(contentType)) return nonHtmlResult(url, host, contentType);
    if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
      throw new Error('Unsupported link preview encoding');
    }

    // A sign-in wall or soft 404 can still have useful HTML metadata.
    return extractMetadata(await readHead(response), url, host);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    response?.destroy();
  }
}

function isHtml(contentType: string): boolean {
  return contentType === '' || contentType.includes('text/html') || contentType.includes('application/xhtml');
}

// Read only up to </head> (or 50KB) to keep the function fast and cheap.
async function readHead(response: IncomingMessage): Promise<string> {
  const decoder = new TextDecoder();
  let html = '';
  let remaining = MAX_HTML_BYTES;

  for await (const chunk of response) {
    const bytes = Buffer.from(chunk).subarray(0, remaining);

    remaining -= bytes.length;
    html += decoder.decode(bytes, { stream: true });
    const headEnd = html.toLowerCase().indexOf('</head>');

    if (headEnd !== -1) return html.slice(0, headEnd + '</head>'.length);
    if (!remaining) break;
  }

  return html + decoder.decode();
}

function extractMetadata(head: string, url: URL, host: string): UnfurlResult {
  const metas = matchTags(head, 'meta');
  const links = matchTags(head, 'link');

  const og = (property: string) => metas.find((attrs) => attrs.property === property)?.content;
  const named = (name: string) => metas.find((attrs) => attrs.name === name)?.content;

  const title = clean(og('og:title')) || clean(extractTitleTag(head)) || clean(named('title')) || host;
  const description = clean(og('og:description')) || clean(named('description'));
  const siteName = clean(og('og:site_name'));
  const image = resolveOptional(url, og('og:image'));
  const favicon = extractFavicon(links, url) ?? new URL('/favicon.ico', url).href;

  return {
    title,
    description: truncate(description),
    ...(siteName ? { siteName } : {}),
    ...(image ? { image: { url: image } } : {}),
    logo: { url: favicon },
    ...(isGithubHost(host) ? { logoDark: { url: GITHUB_DARK_FAVICON } } : {}),
  };
}

function extractFavicon(links: Array<Record<string, string>>, url: URL): string | undefined {
  const rels = ['icon', 'shortcut icon', 'apple-touch-icon', 'apple-touch-icon-precomposed'];

  for (const rel of rels) {
    const href = links.find((attrs) => (attrs.rel ?? '').toLowerCase() === rel)?.href;

    if (href) return resolveOptional(url, href);
  }

  const anyIcon = links.find((attrs) => (attrs.rel ?? '').toLowerCase().includes('icon'))?.href;

  return anyIcon ? resolveOptional(url, anyIcon) : undefined;
}

function matchTags(html: string, tag: 'meta' | 'link'): Array<Record<string, string>> {
  const regex = new RegExp(`<${tag}\\b[^>]*>`, 'gi');

  return (html.match(regex) ?? []).map(parseAttributes);
}

const ATTR_REGEX = /([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let match: RegExpExecArray | null;

  ATTR_REGEX.lastIndex = 0;
  while ((match = ATTR_REGEX.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }

  return attrs;
}

function extractTitleTag(html: string): string | undefined {
  return /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
}

function nonHtmlResult(url: URL, host: string, contentType: string): UnfurlResult {
  const filename = url.pathname.split('/').filter(Boolean).pop() || host;

  return {
    title: decodeURIComponentSafe(filename),
    description: contentType ? `Type: ${contentType}` : '',
    logo: { url: new URL('/favicon.ico', url).href },
  };
}

function resolveOptional(base: URL, href?: string): string | undefined {
  if (!href) return undefined;

  const decoded = decodeEntities(href).trim();

  if (!decoded) return undefined;

  try {
    return new URL(decoded, base).toString();
  } catch {
    return decoded;
  }
}

function clean(value?: string): string {
  return decodeEntities(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value: string): string {
  if (value.length <= DESCRIPTION_MAX_LENGTH) return value;
  return `${value.slice(0, DESCRIPTION_MAX_LENGTH - 1).trimEnd()}…`;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = isHex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);

      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }

    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}
