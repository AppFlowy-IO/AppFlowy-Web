/** @jest-environment node */

import fs from 'fs';
import path from 'path';

import { OFFICIAL_ORIGIN, OFFICIAL_SITE_FILE_NAME, SITE_ADDRESS_PATTERN, SITE_FILE_NAME } from '../api/llms-txt';

import { APP_PATHS, matchesAppPath } from './app-paths';
import { defaultSite } from './config';
import { renderLlmsTxt } from './llms-txt';
import { listLlmsTxtUrls } from './llms-txt-urls';

const ROOT = path.join(__dirname, '..');
const readRepoFile = (...segments: string[]) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

type HostCases = { served: { host: string; origin: string; file: string }[]; refused: string[] };

// The same table is sent to both Docker images by .github/scripts/check_llms_txt.mjs.
const hostCases = JSON.parse(readRepoFile('deploy', 'llms-txt-hosts.json')) as HostCases;

describe('llms.txt request hosts', () => {
  it.each(hostCases.served)('serves $file with $origin for request host $host', ({ host, origin, file }) => {
    expect([SITE_FILE_NAME, OFFICIAL_SITE_FILE_NAME]).toContain(file);
    expect(renderLlmsTxt(host)).toBe(readRepoFile('deploy', file).replace(/\{\{origin\}\}/g, origin));
  });

  it.each([null, '', ' ', ...hostCases.refused])('refuses request host %p', (host) => {
    expect(renderLlmsTxt(host)).toBeNull();
  });

  it('covers both files and every way an address is rewritten', () => {
    const origins = new Map(hostCases.served.map(({ host, origin }) => [host, origin]));

    expect(new Set(hostCases.served.map(({ file }) => file))).toEqual(new Set([SITE_FILE_NAME, OFFICIAL_SITE_FILE_NAME]));
    expect(origins.get('wiki.example.org:8443')).toBe('https://wiki.example.org:8443');
    expect(origins.get('wiki.example.org:443')).toBe('https://wiki.example.org');
    expect(origins.get('wiki.example.org:80')).toBe('https://wiki.example.org');
    expect(origins.get('wiki.example.org.:8443')).toBe('https://wiki.example.org:8443');
    expect(origins.get('Wiki.Example.ORG')).toBe('https://wiki.example.org');
  });

  // An accepted address must make links a URL parser reads back unchanged:
  // "wiki.0x1a" would not, because parsers take it for an IPv4 address.
  it.each(hostCases.served)('builds an origin that URL parsers accept for request host $host', ({ origin }) => {
    expect(new URL(origin).origin).toBe(origin);
    expect(new URL(`${origin}/app`).href).toBe(`${origin}/app`);
  });

  it('treats the default site as the official one, on its default port only', () => {
    const files = new Map(hostCases.served.map(({ host, file }) => [host, file]));

    expect(OFFICIAL_ORIGIN).toBe(defaultSite);
    expect(files.get('appflowy.com')).toBe(OFFICIAL_SITE_FILE_NAME);
    expect(files.get('AppFlowy.COM:443')).toBe(OFFICIAL_SITE_FILE_NAME);
    // The official file's links are fixed: on another port they would lead elsewhere.
    expect(files.get('appflowy.com:8443')).toBe(SITE_FILE_NAME);
    expect(renderLlmsTxt('appflowy.com:8443')).toContain('- [Web app](https://appflowy.com:8443/app)');
  });
});

// The nginx-only image and Vercel cannot import the renderer's rules, and the
// SSR image's nginx must hand the Bun server the address untouched. These
// tests read the configs; the Docker job of web_ci.yaml runs the images.
describe('llms.txt on each host', () => {
  const nginx = readRepoFile('docker', 'nginx.conf');
  const nginxSsr = readRepoFile('docker', 'nginx-ssr.conf');

  /** The body of an nginx `map <source> <variable> { ... }` block. */
  const nginxMap = (source: string, variable: string) => {
    const start = nginx.indexOf(`map ${source} ${variable} {\n`);

    return start < 0 ? undefined : nginx.slice(start, nginx.indexOf('\n    }', start));
  };

  /** The body of an nginx `location = /llms.txt { ... }` block. */
  const llmsTxtLocation = (config: string) => {
    const start = config.indexOf('location = /llms.txt {');

    return start < 0 ? undefined : config.slice(start, config.indexOf('\n        }', start));
  };

  it('accepts the same addresses in the nginx-only image as in the renderer', () => {
    // The address nginx checks is the one it writes into the file.
    const accepted = nginxMap('$host$llms_txt_port', '$llms_txt_site_ok');
    const location = llmsTxtLocation(nginx);

    expect(accepted).toContain(`"~${SITE_ADDRESS_PATTERN.source}" 1;`);
    expect(accepted).toContain('default 0;');
    expect(location).toMatch(/if \(\$llms_txt_site_ok = 0\) \{\s+return 404;\s+\}/);
    // $host can come from a full URL in the request line, which is refused.
    expect(nginxMap('$request', '$llms_txt_path_request')).toContain('"~^[A-Z]+ /" 1;');
    expect(location).toMatch(/if \(\$llms_txt_path_request = 0\) \{\s+return 404;\s+\}/);
    expect(location).toContain("sub_filter '{{origin}}' 'https://$host$llms_txt_port';");
    expect(location).toContain('sub_filter_once off;');
  });

  it('leaves the default ports out of the links in the nginx-only image', () => {
    const port = nginxMap('$http_host', '$llms_txt_port');

    expect(port).toContain('default "";');
    expect(port).toContain('"~^[^:]*:(?:80|443)$" "";');
    expect(port).toContain('"~^[^:]*(:.*)$" $1;');
  });

  it('serves both files from the nginx-only image, the official one for the official host only', () => {
    // Keyed on the address with its port: only https://appflowy.com is the official site.
    const file = nginxMap('$host$llms_txt_port', '$llms_txt_file');
    const [, source, directory] = /COPY --from=builder (.+) (\S+)\n/.exec(
      readRepoFile('docker', 'Dockerfile').split('# llms.txt templates')[1] ?? ''
    ) ?? [];

    expect(file).toContain(`default /${SITE_FILE_NAME};`);
    expect(file).toContain(`${new URL(OFFICIAL_ORIGIN).host} /${OFFICIAL_SITE_FILE_NAME};`);
    expect(source.split(' ').sort()).toEqual([`/app/deploy/${OFFICIAL_SITE_FILE_NAME}`, `/app/deploy/${SITE_FILE_NAME}`]);
    // Outside the web root: served as they are, the files would keep their placeholder.
    expect(directory).toBe('/usr/share/nginx/llms/');
    expect(llmsTxtLocation(nginx)).toContain('root /usr/share/nginx/llms;');
    expect(llmsTxtLocation(nginx)).toContain('try_files $llms_txt_file =404;');
  });

  // `Host $host` would drop the port, and the links of a site on port 8443
  // would then lead to port 443.
  it("passes the request's address with its port to the Bun server in the SSR image", () => {
    const location = llmsTxtLocation(nginxSsr);

    expect(location).toContain('proxy_pass http://bun_ssr;');
    expect(location).toContain('proxy_set_header Host $http_host;');
    expect(location).not.toContain('proxy_set_header Host $host;');
    expect(readRepoFile('docker', 'Dockerfile.ssr')).toMatch(/^COPY api\/llms-txt\.ts \/app\/api\/$/m);
  });

  it('sends /llms.txt to its function on Vercel, with both files', () => {
    const vercel = JSON.parse(readRepoFile('vercel.json')) as {
      rewrites: { source: string; destination: string }[];
      functions: Record<string, { includeFiles: string }>;
    };
    const rule = vercel.rewrites.findIndex(({ source }) => source === '/llms.txt');
    const shell = vercel.rewrites.findIndex(({ destination }) => destination === '/');
    const included = new RegExp(
      `^${vercel.functions['api/llms-txt.ts'].includeFiles.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*')}$`
    );

    expect(vercel.rewrites[rule]?.destination).toBe('/api/llms-txt');
    // The first matching rewrite wins, and the shell's rule matches every path.
    expect(rule).toBeGreaterThanOrEqual(0);
    expect(rule).toBeLessThan(shell);
    expect(fs.existsSync(path.join(ROOT, 'api', 'llms-txt.ts'))).toBe(true);
    // Vercel keeps a relative import as written, and Node cannot resolve one
    // without an extension, so the function must load with no project import.
    expect(readRepoFile('api', 'llms-txt.ts')).not.toMatch(/from '\.{1,2}\//);
    expect(`deploy/${SITE_FILE_NAME}`).toMatch(included);
    expect(`deploy/${OFFICIAL_SITE_FILE_NAME}`).toMatch(included);
  });
});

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
    // A link's target is followed as written, so its last character counts:
    // trimming it would check "/pricing" while agents are sent to "/pricing.".
    ['a link whose target ends in a dot', '- [Pricing](https://a.example/pricing.)', ['https://a.example/pricing.']],
    ['a link whose target ends in a slash', '- [Docs](https://a.example/readme.md/): Start', ['https://a.example/readme.md/']],
    ['a link followed by a sentence', 'Read [the docs](https://a.example/docs). Then https://b.example.', ['https://a.example/docs', 'https://b.example']],
    ['a link to a page of the site itself', '- [Home](/app) and [mail](mailto:a@b.example)', []],
  ])('lists the URLs of %s', (_case, content, urls) => {
    expect(listLlmsTxtUrls(content)).toEqual(urls);
  });
});
