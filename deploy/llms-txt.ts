/**
 * llms.txt (https://llmstxt.org): a Markdown file at the site root that tells
 * AI agents what the site is and where its key pages are.
 *
 * Every deployment serves one, and its links carry that deployment's own
 * domain, taken from the request host. A self-hosted workspace therefore
 * describes itself, not appflowy.com.
 */

import fs from 'fs';
import path from 'path';

import { defaultSite } from './config';

// The file of any deployment. `{{origin}}` stands for the site's own origin.
const SITE_FILE = path.join(__dirname, 'llms.txt');

// The official domain also hosts the marketing site, so its file lists those
// pages (pricing, comparisons, blog). They exist on no other domain.
const OFFICIAL_SITE_FILE = path.join(__dirname, 'llms.official.txt');

const ORIGIN_PLACEHOLDER = /\{\{origin\}\}/g;

// A host name or IPv4 address with an optional port. The host is written into
// the file, so a Host header holding anything else (a path, credentials,
// Markdown) is refused instead of echoed.
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/;

/**
 * Builds the llms.txt of the site the request was sent to.
 *
 * @param host - The request's Host header, with or without a port.
 * @returns The file's text, or null when the host cannot be used in a link.
 * @throws When the file cannot be read.
 */
export const renderLlmsTxt = (host: string | null): string | null => {
  const site = host?.trim().toLowerCase() ?? '';

  if (!HOST_PATTERN.test(site)) {
    return null;
  }

  const isOfficialSite = site.replace(/:\d+$/, '') === new URL(defaultSite).hostname;
  const template = fs.readFileSync(isOfficialSite ? OFFICIAL_SITE_FILE : SITE_FILE, 'utf8');

  // https, like the canonical links in html.ts: the server is not told which
  // scheme the visitor used.
  return template.replace(ORIGIN_PLACEHOLDER, `https://${site}`);
};
