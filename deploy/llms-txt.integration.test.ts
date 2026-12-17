/** @jest-environment node */

// Checks both llms.txt files against the live sites they link to. It needs the
// network, so `pnpm test` skips it: run `pnpm test:llms-txt:links`. CI runs it
// when the files change and every week (.github/workflows/llms_txt_links.yaml),
// because a linked page can move without any change in this repository.

import { APP_PATHS, matchesAppPath } from './app-paths';
import { renderLlmsTxt } from './llms-txt';
import { listLlmsTxtUrls } from './llms-txt-urls';

const SELF_HOSTED_ORIGIN = 'https://wiki.example.org';
const REQUEST_TIMEOUT_MS = 20_000;
// docs.appflowy.io's home page and its own llms.txt, which the index does not list.
const DOCS_ENTRY_PATHS = new Set(['/', '/llms.txt']);
// The target of a list item's link: "- [Name](https://...)".
const LIST_LINK = /^- \[[^\]]+\]\((https:\/\/[^\s)]+)\)/gm;

jest.setTimeout(120_000);

const official = renderLlmsTxt('appflowy.com') ?? '';
const selfHosted = renderLlmsTxt(new URL(SELF_HOSTED_ORIGIN).host) ?? '';

const fetchPage = (url: string) =>
  fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { 'User-Agent': 'AppFlowy-Web llms.txt link check' },
  });

const describeFailure = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isAppPath = (pathname: string) => APP_PATHS.some((appPath) => matchesAppPath(pathname, appPath));

// The self-hosted file's links on its own (example) domain lead nowhere real;
// llms-txt.test.ts checks those against the app's routes instead.
const publicUrls = [...new Set([...listLlmsTxtUrls(official), ...listLlmsTxtUrls(selfHosted)])].filter(
  (url) => new URL(url).origin !== SELF_HOSTED_ORIGIN
);

describe('llms.txt links on the live sites', () => {
  it('finds links to check', () => {
    expect(publicUrls.length).toBeGreaterThan(10);
  });

  it('gets 200 from every linked page', async () => {
    const failures = (
      await Promise.all(
        publicUrls.map(async (url) => {
          try {
            const response = await fetchPage(url);

            return response.status === 200 ? null : `${url} answered ${response.status}`;
          } catch (error) {
            return `${url} failed: ${describeFailure(error)}`;
          }
        })
      )
    ).filter((failure) => failure !== null);

    expect(failures).toEqual([]);
  });

  // appflowy.com answers 200 for any path, because AppFlowy Web takes every
  // path the marketing site does not have. A status code cannot find a dead
  // marketing link, so each must be a page the marketing site lists itself.
  it("lists only appflowy.com pages that are in the site's sitemap or are app pages", async () => {
    const sitemap = await (await fetchPage('https://appflowy.com/sitemap.xml')).text();
    const listed = new Set(
      [...sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(([, loc]) => new URL(loc).pathname.replace(/\/$/, ''))
    );

    expect(listed.size).toBeGreaterThan(0);

    const unlisted = publicUrls
      .map((url) => new URL(url))
      .filter((url) => url.hostname === 'appflowy.com')
      .filter((url) => !listed.has(url.pathname.replace(/\/$/, '')) && !isAppPath(url.pathname))
      .map((url) => url.href);

    expect(unlisted).toEqual([]);
  });

  // docs.appflowy.io also answers 200 for a page that does not exist, with a
  // "# Page Not Found" Markdown body, so each documentation link must be in
  // the docs site's own index instead.
  it("lists only documentation pages that are in the docs site's own llms.txt", async () => {
    const index = await (await fetchPage('https://docs.appflowy.io/llms.txt')).text();
    const indexed = new Set([...index.matchAll(/\]\((https:\/\/docs\.appflowy\.io\/[^\s)]+)\)/g)].map(([, url]) => url));

    expect(indexed.size).toBeGreaterThan(0);

    // Every documentation URL but the site's home and its index must be in the
    // index exactly as written: "page.md/" redirects to a 200 as well.
    const unlisted = publicUrls
      .map((url) => new URL(url))
      .filter((url) => url.hostname === 'docs.appflowy.io' && !DOCS_ENTRY_PATHS.has(url.pathname))
      .filter((url) => !indexed.has(url.href))
      .map((url) => url.href);

    expect(unlisted).toEqual([]);
  });

  // The links in an llms.txt's lists should lead to text an agent can read
  // without parsing HTML (https://llmstxt.org). Prose may still name a site's
  // home page for people, as the files do for docs.appflowy.io.
  it('links to the Markdown version of each documentation page', async () => {
    const listLinks = [...official.matchAll(LIST_LINK), ...selfHosted.matchAll(LIST_LINK)].map(([, url]) => url);
    const docs = [...new Set(listLinks)].filter((url) => new URL(url).hostname === 'docs.appflowy.io');

    expect(docs.length).toBeGreaterThan(0);

    const notMarkdown = (
      await Promise.all(
        docs.map(async (url) => {
          const response = await fetchPage(url);
          const contentType = response.headers.get('content-type') ?? '';

          return /^text\/(markdown|plain)\b/.test(contentType) ? null : `${url} is ${contentType || 'untyped'}`;
        })
      )
    ).filter((failure) => failure !== null);

    expect(notMarkdown).toEqual([]);
  });

  // The official summary repeats the homepage's own description. When
  // marketing rewrites it, this fails so the summary can be updated too.
  it("summarises appflowy.com with the homepage's own description", async () => {
    const homepage = await (await fetchPage('https://appflowy.com/')).text();
    const description = homepage.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1] ?? '';
    const decoded = description
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    const summary = official.split('\n').find((line) => line.startsWith('> '))?.slice(2);

    expect(decoded).not.toBe('');
    expect(summary).toBe(decoded);
  });
});
