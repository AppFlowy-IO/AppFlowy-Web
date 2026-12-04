/** @jest-environment node */

import { APP_PATHS, matchesAppPath } from './app-paths';
import { renderLlmsTxt } from './llms-txt';
import { listLlmsTxtUrls } from './llms-txt-urls';

// Reads the two real files beside the server: llms.txt (any deployment) and
// llms.official.txt (appflowy.com). Their links are checked against the live
// sites by llms-txt.integration.test.ts (`pnpm test:llms-txt:links`).
describe('llms.txt content', () => {
  const site = 'https://wiki.example.org';
  const selfHosted = renderLlmsTxt('wiki.example.org') ?? '';
  const official = renderLlmsTxt('appflowy.com') ?? '';

  it('gives a self-hosted deployment links on its own domain, with no placeholder left', () => {
    expect(selfHosted).toContain(`> This site (${site}) runs AppFlowy`);
    expect(selfHosted).toContain(`- [Web app](${site}/app)`);
    expect(selfHosted).toContain(`- [Sign in](${site}/login)`);
    expect(selfHosted).not.toContain('{{');
  });

  // Pricing, comparisons and the blog are pages of the marketing site, which
  // only appflowy.com hosts: a link to them on another domain would be dead.
  it('lists the marketing pages for the official site only', () => {
    expect(official).toContain('- [Pricing](https://appflowy.com/pricing)');
    expect(official).toContain('- [Notion vs AppFlowy](https://appflowy.com/compare/notion-vs-appflowy)');
    expect(official).not.toContain('{{');

    expect(selfHosted).not.toMatch(/\/pricing|\/compare\/|\/blog/);
  });

  // A deployment serves only the app on its own domain (its root redirects to
  // /app, see server.ts), so any other path there would reach the publish
  // route and answer a "page not found" shell.
  it('links a self-hosted deployment only to app pages on its own domain', () => {
    const ownPaths = listLlmsTxtUrls(selfHosted)
      .filter((url) => new URL(url).origin === site)
      .map((url) => new URL(url).pathname);

    expect(ownPaths.length).toBeGreaterThan(0);

    for (const pathname of ownPaths) {
      expect(pathname === '/' || APP_PATHS.some((appPath) => matchesAppPath(pathname, appPath))).toBe(true);
    }
  });

  // Agents reading a self-hosted site's file must be sent to that workspace,
  // never to the one on appflowy.com, and only to AppFlowy's public sites.
  it('sends a self-hosted deployment elsewhere only to public AppFlowy pages', () => {
    const elsewhere = listLlmsTxtUrls(selfHosted)
      .map((url) => new URL(url))
      .filter((url) => url.origin !== site);

    expect(elsewhere.length).toBeGreaterThan(0);

    for (const url of elsewhere) {
      expect(['appflowy.com', 'docs.appflowy.io', 'github.com']).toContain(url.hostname);
      expect(url.protocol).toBe('https:');

      if (url.hostname === 'appflowy.com') {
        expect(APP_PATHS.some((appPath) => matchesAppPath(url.pathname, appPath))).toBe(false);
      }
    }
  });

  // Lighthouse's llms-txt audit, with its own expressions:
  // https://github.com/GoogleChrome/lighthouse/blob/main/core/audits/agentic/llms-txt.js
  it.each([
    ['a self-hosted deployment', selfHosted],
    ['the official site', official],
  ])("passes Lighthouse's llms.txt audit for %s", (_site, content) => {
    expect(content).toMatch(/^[^\S\r\n]*#[^\S\r\n]+.+/m);
    expect(content).toMatch(/\[[^[\]\r\n]+\]\([^)\r\n]+\)/);
    expect(content.length).toBeGreaterThanOrEqual(50);
  });

  // The shape agents expect (https://llmstxt.org): one H1 title, a blockquote
  // summary, then H2 sections that hold link lists. Absolute links still
  // resolve when the file is pasted into a prompt or read from a copy.
  it.each([
    ['a self-hosted deployment', selfHosted],
    ['the official site', official],
  ])('keeps the llms.txt layout for %s', (_site, content) => {
    const lines = content.split('\n');
    const firstSection = lines.findIndex((line) => line.startsWith('## '));
    const sectionLines = lines.slice(firstSection).filter((line) => line.trim() !== '' && !line.startsWith('## '));

    expect(lines[0]).toBe('# AppFlowy');
    expect(lines.filter((line) => /^#\s/.test(line))).toHaveLength(1);
    expect(lines.slice(1).find((line) => line.trim() !== '')).toMatch(/^> \S/);
    expect(firstSection).toBeGreaterThan(0);
    expect(sectionLines.length).toBeGreaterThan(0);

    for (const line of sectionLines) {
      expect(line).toMatch(/^- \[[^\]]+\]\(https:\/\/[^\s)]+\)(: \S.*)?$/);
    }
  });

  it.each([
    ['a link with trailing prose punctuation', 'See https://docs.appflowy.io, then go.', ['https://docs.appflowy.io']],
    ['a Markdown link and a bare URL', '- [A](https://a.example/x)\nat https://b.example/y.', ['https://a.example/x', 'https://b.example/y']],
    ['a URL pattern in inline code', 'Pages live at `https://site.example/<namespace>/<page>`.', []],
    ['the same URL twice', 'https://a.example and https://a.example', ['https://a.example']],
  ])('lists the URLs of %s', (_case, content, urls) => {
    expect(listLlmsTxtUrls(content)).toEqual(urls);
  });
});
