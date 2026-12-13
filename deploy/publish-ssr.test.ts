/** @jest-environment node */

import { jest } from '@jest/globals';
import { load } from 'cheerio';

import {
  publishedDatabasePayload,
  publishedRichDocumentPayload,
  richDocumentChildViewId,
} from '@/application/publish-snapshot/__fixtures__/published-page-snapshots';

import * as publishLinks from './publish-links';
import * as publishSerializer from './publish-serializer';

const { clearViewRouteCache } = publishLinks;

const mockBunFetch = jest.fn<(url: string, init?: Record<string, unknown>) => Promise<unknown>>();

const htmlTemplate = `<!DOCTYPE html><html><head><title>AppFlowy</title><link rel="icon" href="/appflowy.ico"><link rel="canonical" href=""></head><body><div id="root"></div></body></html>`;

jest.mock('pino', () => () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  readFileSync: () => htmlTemplate,
}));

jest.mock(
  'bun',
  () => ({
    fetch: (url: string, init?: Record<string, unknown>) => mockBunFetch(url, init),
  }),
  { virtual: true }
);

const SSR_ENV_KEYS = [
  'APPFLOWY_SSR_KILL_SWITCH',
  'APPFLOWY_INDEXABLE_NAMESPACES',
  'APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS',
  'APPFLOWY_SSR_MAX_INLINE_BYTES',
];
const NOINDEX = 'noindex, nofollow, noarchive, nosnippet';

const json = (body: unknown, ok = true) => Promise.resolve(Response.json(body, { status: ok ? 200 : 500 }));

const metadata = (config?: unknown) => ({
  code: 0,
  data: {
    view: { name: 'Doc', icon: null, extra: null },
    child_views: [],
    ancestor_views: [],
    ...(config === undefined ? {} : { config }),
  },
});

const metadataWithChildren = (childViews: unknown[]) => ({
  code: 0, data: { ...metadata().data, child_views: childViews },
});

type Upstream = {
  metadata?: () => Promise<unknown>;
  snapshot?: () => Promise<unknown>;
  viewInfo?: (url: string) => Promise<unknown>;
};

const NOT_PUBLISHED = () => json({ code: -2, message: 'Record not found' });

const snapshotOk = (snapshot: unknown = publishedRichDocumentPayload) => () => json({ code: 0, data: snapshot });

describe('published page SSR', () => {
  let createServer: typeof import('./server').createServer;
  let APP_PATHS: string[];

  const mockUpstream = ({
    metadata: meta = () => json(metadata()),
    snapshot = snapshotOk(),
    viewInfo = NOT_PUBLISHED,
  }: Upstream = {}) => {
    mockBunFetch.mockImplementation((url: string) => {
      if (url.endsWith('/snapshot')) return snapshot();
      if (url.includes('/published-info/')) return viewInfo(url);

      return meta();
    });
  };

  const viewInfoCalls = () => mockBunFetch.mock.calls.filter(([url]) => url.includes('/published-info/'));

  const request = (path: string) =>
    createServer(new Request(`https://appflowy.test${path}`, { headers: { host: 'appflowy.test' } }));

  const snapshotCalls = () => mockBunFetch.mock.calls.filter(([url]) => url.endsWith('/snapshot'));

  const inlinedSnapshot = (html: string) => {
    const script = load(html)('script[type="application/json"]#appflowy-publish-snapshot').html();

    return script ? JSON.parse(script) : undefined;
  };

  const expectShell = async (response: Response, robots: string | null = null) => {
    const html = await response.text();
    const $ = load(html);

    expect(response.status).toBe(200);
    expect($('#root').html()).toBe('');
    expect($('[data-appflowy-ssr]').length).toBe(0);
    expect($('#appflowy-publish-snapshot').length).toBe(0);
    expect($('#appflowy-ssr-style').length).toBe(0);
    expect(response.headers.get('X-Robots-Tag')).toBe(robots);
    expect($('meta[name="robots"]').attr('content')).toBe(robots ?? undefined);

    return html;
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.APPFLOWY_BASE_URL = 'https://api.example.com';
    ({ createServer } = await import('./server'));
    ({ APP_PATHS } = await import('./app-paths'));
  });

  beforeEach(() => {
    mockBunFetch.mockReset();
    clearViewRouteCache();
    SSR_ENV_KEYS.forEach((key) => delete process.env[key]);
  });

  afterAll(() => {
    SSR_ENV_KEYS.forEach((key) => delete process.env[key]);
  });

  describe('default mode (no configuration)', () => {
    it('serves the shell and never requests the snapshot', async () => {
      mockUpstream();

      await expectShell(await request('/docs/page'));
      expect(snapshotCalls()).toHaveLength(0);
      expect(mockBunFetch).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['declared bytes', () => Promise.resolve(new Response('{}', { headers: { 'Content-Length': String(5 * 1024 * 1024) } }))],
      ['decoded bytes', () => json(metadataWithChildren(['d'.repeat(4 * 1024 * 1024)]))],
      ['metadata tree', () => json(metadataWithChildren(Array(100_001).fill('child')))],
    ] as const)('leaves the page to the SPA when metadata exceeds its budget for %s', async (_label, oversized) => {
      mockUpstream({ metadata: oversized });

      const response = await request('/docs/page');

      expect((await response.clone().text())).not.toContain('appflowy-publish-error');
      await expectShell(response);
      expect(snapshotCalls()).toHaveLength(0);
    });

    it('cancels an unfinished metadata body at the page deadline and serves the SPA', async () => {
      process.env.APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS = '100';
      const cancel = jest.fn();

      mockUpstream({ metadata: () => Promise.resolve(new Response(new ReadableStream({ cancel }))) });
      const response = await request('/docs/page');

      expect(cancel).toHaveBeenCalledTimes(1);
      expect((await response.clone().text())).not.toContain('appflowy-publish-error');
      await expectShell(response);
    });

    it('ignores a malformed publisher flag', async () => {
      mockUpstream({ metadata: () => json(metadata({ indexing_enabled: 'true' })) });

      await expectShell(await request('/docs/page'));
      expect(snapshotCalls()).toHaveLength(0);
    });
  });

  describe('ssr-indexable via namespace allowlist', () => {
    beforeEach(() => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs,guide';
    });

    it('renders the body, inlines the snapshot and sends no robots directive', async () => {
      mockUpstream();

      const response = await request('/docs/page');
      const html = await response.text();
      const $ = load(html);

      expect(response.headers.get('X-Robots-Tag')).toBeNull();
      expect($('meta[name="robots"]').length).toBe(0);
      expect($('#root > article[data-appflowy-ssr] > h1').text()).toBe('Rich document');
      expect($('#root').text()).toContain('Cell A1');
      expect($('#appflowy-ssr-style').length).toBe(1);
      // The app's global CSS disables body scrolling; #root scrolls the article
      // until React replaces it (scoped with :has so the app is unaffected).
      expect($('#appflowy-ssr-style').text()).toContain(
        '#root:has(> [data-appflowy-ssr]){height:100%;overflow-y:auto}'
      );
      expect(inlinedSnapshot(html)).toEqual(publishedRichDocumentPayload);
      // A data block after the article, so it never delays painting the body.
      expect($('#root + #appflowy-publish-snapshot').length).toBe(1);
      expect($('head #appflowy-publish-snapshot').length).toBe(0);
      // Head metadata is still produced as before.
      expect($('title').text()).toBe('Doc | AppFlowy');
    });

    it('only inlines the public document fields and keeps the editor data intact', async () => {
      const snapshot = publishedRichDocumentPayload;
      const data = { page_id: 'published', blocks: {}, meta: {} };
      const extra = { diagnostic: 'upstream-only fixture' };

      mockUpstream({ snapshot: snapshotOk({
        ...snapshot, ...extra,
        view: { ...snapshot.view, ...extra },
        document: { ...snapshot.document, ...extra, raw: { data, ...extra } },
      }) });

      const html = await (await request('/docs/page')).text();

      expect(html).not.toContain(extra.diagnostic);
      expect(inlinedSnapshot(html)).toEqual({ ...snapshot, document: { ...snapshot.document, raw: { data } } });
    });

    it('fetches the snapshot anonymously from the v2 published endpoint', async () => {
      mockUpstream();

      await request('/docs/my%20page');

      const [url, init] = snapshotCalls()[0];

      expect(url).toBe('https://api.example.com/api/workspace/v2/published/docs/my%20page/snapshot');
      expect(init).not.toHaveProperty('headers');
    });

    it('does not apply to namespaces outside the allowlist', async () => {
      mockUpstream();

      await expectShell(await request('/customer/page'));
      expect(snapshotCalls()).toHaveLength(0);
    });

    it('keeps the body but skips inlining when the snapshot is over the size limit', async () => {
      process.env.APPFLOWY_SSR_MAX_INLINE_BYTES = '10';
      mockUpstream();

      const html = await (await request('/docs/page')).text();

      expect(load(html)('[data-appflowy-ssr]').length).toBe(1);
      expect(load(html)('#appflowy-publish-snapshot').length).toBe(0);
    });

    it('leaves namespace-only redirects unchanged', async () => {
      mockUpstream({ metadata: () => json({ code: 0, data: { info: { namespace: 'docs', publish_name: 'home' } } }) });

      const response = await request('/docs');

      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe('/docs/home');
      expect(snapshotCalls()).toHaveLength(0);
    });

    it('serves the normal error page when the metadata lookup fails', async () => {
      mockUpstream({ metadata: () => json({ code: 1024 }) });

      const html = await expectShell(await request('/docs/missing'));

      expect(load(html)('#appflowy-publish-error').length).toBe(1);
    });
  });

  describe('links to other published pages', () => {
    const childInfo = (namespace: string, publishName = 'child-page') => () =>
      json({
        code: 0,
        data: {
          namespace,
          publish_name: publishName,
          view_id: richDocumentChildViewId,
          publisher_email: 'someone@example.com',
          unpublished_timestamp: null,
        },
      });

    beforeEach(() => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs,guide';
    });

    it('links sub-pages and page mentions in the same namespace', async () => {
      mockUpstream({ viewInfo: childInfo('docs') });

      const html = await (await request('/docs/page')).text();
      const links = load(html)('#root a[href="/docs/child-page"]');

      // The rich fixture has a sub-page block and a page mention to the same child.
      expect(links.length).toBe(2);
      expect(links.first().text()).toBe('Child page');
      expect(html).not.toContain('someone@example.com');
      expect(viewInfoCalls().map(([url, init]) => [url, init && 'headers' in init])).toEqual([
        [`https://api.example.com/api/workspace/v1/published-info/${richDocumentChildViewId}`, false],
      ]);
    });

    it('links targets in another allowlisted namespace', async () => {
      mockUpstream({ viewInfo: childInfo('guide') });

      const html = await (await request('/docs/page')).text();

      expect(load(html)('#root a[href="/guide/child-page"]').length).toBe(2);
    });

    it('does not link targets in a namespace that is not allowlisted', async () => {
      mockUpstream({ viewInfo: childInfo('customer') });

      const html = await (await request('/docs/page')).text();
      const $ = load(html);

      expect($('#root a[href^="/customer"]').length).toBe(0);
      expect($('#root').text()).toContain('Child page');
    });

    it.each([
      ['not published', NOT_PUBLISHED],
      ['HTTP 500', () => json({}, false)],
      ['network error', () => Promise.reject(new Error('down'))],
      ['unpublished timestamp set', () => json({ code: 0, data: { namespace: 'docs', publish_name: 'x', unpublished_timestamp: 't' } })],
    ])('renders the name without a link when the lookup is %s', async (_label, viewInfo) => {
      mockUpstream({ viewInfo });

      const html = await (await request('/docs/page')).text();
      const $ = load(html);

      expect($('[data-appflowy-ssr]').length).toBe(1);
      expect($('#root p').filter((_, el) => $(el).text() === 'Child page').length).toBe(1);
      expect($('#root a[href^="/docs/child"]').length).toBe(0);
    });

    it('skips oversized link metadata and can resolve the same link on a later render', async () => {
      mockUpstream({ viewInfo: () => json({ code: 0, data: { padding: 'a'.repeat(64 * 1024) } }) });
      const html = await (await request('/docs/page')).text();

      expect(load(html)('[data-appflowy-ssr]').length).toBe(1);
      expect(load(html)('#root a[href="/docs/child-page"]').length).toBe(0);
      mockUpstream({ viewInfo: childInfo('docs') });
      const recovered = load(await (await request('/docs/page')).text());

      expect(recovered('#root a[href="/docs/child-page"]').length).toBe(2);
    });

    it('cancels the link response body when the link resolution deadline expires', async () => {
      process.env.APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS = '100';
      const cancel = jest.fn();

      mockUpstream({ viewInfo: () => Promise.resolve(new Response(new ReadableStream({ cancel }))) });
      const html = await (await request('/docs/page')).text();

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(load(html)('[data-appflowy-ssr]').length).toBe(1);
    });

    it('caches a 4xx lookup as "not published" but retries after a 5xx', async () => {
      const status = (code: number) => () => Promise.resolve({ ok: false, status: code, json: async () => ({}) });

      mockUpstream({ viewInfo: status(404) });
      await request('/docs/page');
      await request('/docs/page');
      // The API's answer for an unpublished view: cached, looked up once.
      expect(viewInfoCalls()).toHaveLength(1);

      clearViewRouteCache();
      mockBunFetch.mockClear();
      mockUpstream({ viewInfo: status(503) });
      await request('/docs/page');
      await request('/docs/page');
      // Transient: never cached as "not published", so looked up each time.
      expect(viewInfoCalls()).toHaveLength(2);
    });

    it('renders names without links if link resolution fails unexpectedly', async () => {
      const resolveViewHrefs = jest.spyOn(publishLinks, 'resolveViewHrefs').mockRejectedValue(new Error('boom'));

      try {
        mockUpstream({ viewInfo: childInfo('docs') });

        const response = await request('/docs/page');
        const $ = load(await response.text());

        expect(resolveViewHrefs).toHaveBeenCalled();
        expect(response.status).toBe(200);
        expect($('[data-appflowy-ssr]').length).toBe(1);
        expect($('#root a[href^="/docs/child"]').length).toBe(0);
        expect($('#root').text()).toContain('Child page');
      } finally {
        resolveViewHrefs.mockRestore();
      }
    });

    it('lookups share the snapshot budget: none start once it is spent', async () => {
      // The snapshot arrives just as the budget runs out (the clock is moved
      // rather than waited on), so the links get no time of their own.
      process.env.APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS = '1500';

      let clock = Date.now();
      const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);

      try {
        mockUpstream({
          snapshot: () => {
            clock += 1500;
            return snapshotOk()();
          },
          viewInfo: childInfo('docs'),
        });

        const html = await (await request('/docs/page')).text();
        const $ = load(html);

        expect($('[data-appflowy-ssr]').length).toBe(1);
        expect(viewInfoCalls()).toHaveLength(0);
        expect($('#root a[href="/docs/child-page"]').length).toBe(0);
      } finally {
        now.mockRestore();
      }
    });

    it('a spent budget still links targets already in the cache', async () => {
      mockUpstream({ viewInfo: childInfo('docs') });
      await request('/docs/page');
      mockBunFetch.mockClear();

      let clock = Date.now();
      const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);

      try {
        mockUpstream({
          snapshot: () => {
            clock += 1500;
            return snapshotOk()();
          },
          viewInfo: childInfo('docs'),
        });

        const html = await (await request('/docs/page')).text();

        expect(viewInfoCalls()).toHaveLength(0);
        expect(load(html)('#root a[href="/docs/child-page"]').length).toBe(2);
      } finally {
        now.mockRestore();
      }
    });

    it('a slow lookup does not hold the page past the deadline', async () => {
      process.env.APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS = '100';
      mockUpstream({ viewInfo: () => new Promise(() => undefined) });

      const started = Date.now();
      const html = await (await request('/docs/page')).text();

      expect(load(html)('[data-appflowy-ssr]').length).toBe(1);
      expect(Date.now() - started).toBeLessThan(2000);
    });
  });

  describe('publisher flag (rules 2 and 3)', () => {
    it('opt-out beats the allowlist: shell with noindex header and meta', async () => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';
      mockUpstream({ metadata: () => json(metadata({ indexing_enabled: false })) });

      await expectShell(await request('/docs/page'), NOINDEX);
    });

    it('opt-in renders a page outside the allowlist, fetching the snapshot after metadata', async () => {
      mockUpstream({ metadata: () => json(metadata({ indexing_enabled: true })) });

      const response = await request('/customer/page');
      const html = await response.text();

      expect(load(html)('[data-appflowy-ssr]').length).toBe(1);
      expect(response.headers.get('X-Robots-Tag')).toBeNull();
      expect(
        mockBunFetch.mock.calls.map(([url]) => url).filter((url) => !url.includes('/published-info/'))
      ).toEqual([
        'https://api.example.com/api/workspace/v1/published/customer/page',
        'https://api.example.com/api/workspace/v2/published/customer/page/snapshot',
      ]);
      // Link lookups happen only after the snapshot arrives.
      expect(viewInfoCalls()).toHaveLength(1);
    });
  });

  describe('kill switch', () => {
    it('returns the exact default response even with the allowlist and an opt-in set', async () => {
      mockUpstream();
      const baseline = await (await request('/docs/page')).text();

      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';
      process.env.APPFLOWY_SSR_KILL_SWITCH = 'true';
      mockBunFetch.mockReset();
      mockUpstream({ metadata: () => json(metadata({ indexing_enabled: true })) });

      const killed = await expectShell(await request('/docs/page'));

      expect(killed).toBe(baseline);
      expect(snapshotCalls()).toHaveLength(0);
    });
  });

  describe('failures degrade to the shell', () => {
    beforeEach(() => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';
    });

    it.each([
      ['network error', () => Promise.reject(new Error('down'))],
      ['HTTP 500', () => json({}, false)],
      ['API error code', () => json({ code: 1024, message: 'nope' })],
      ['invalid JSON', () => Promise.resolve(new Response('{'))],
      ['over the declared snapshot budget', () => Promise.resolve(new Response('{}', { headers: { 'Content-Length': String(5 * 1024 * 1024) } }))],
      ['over the decoded snapshot budget', snapshotOk({ ...publishedRichDocumentPayload, padding: 'x'.repeat(4 * 1024 * 1024) })],
      ['over the rendering work budget', snapshotOk({ ...publishedRichDocumentPayload, padding: Array(100_001).fill(0) })],
      ['null data', () => json({ code: 0, data: null })],
      ['database snapshot', snapshotOk(publishedDatabasePayload)],
      ['unknown schema version', snapshotOk({ ...publishedRichDocumentPayload, schemaVersion: 2 })],
    ])('%s', async (_label, snapshot) => {
      mockUpstream({ snapshot });

      await expectShell(await request('/docs/page'));
    });

    it('an unexpected exception while rendering serves the shell, not an error', async () => {
      const serialize = jest.spyOn(publishSerializer, 'serializePublishedPage').mockImplementation(() => {
        throw new Error('serializer bug');
      });

      try {
        mockUpstream();

        await expectShell(await request('/docs/page'));
        expect(serialize).toHaveBeenCalled();
      } finally {
        serialize.mockRestore();
      }
    });

    it('a snapshot that never arrives times out', async () => {
      process.env.APPFLOWY_SSR_SNAPSHOT_TIMEOUT_MS = '100';
      mockUpstream({ snapshot: () => new Promise(() => undefined) });

      const started = Date.now();

      await expectShell(await request('/docs/page'));
      expect(Date.now() - started).toBeLessThan(2000);
    });

    it('an opted-in page whose snapshot fails serves the plain shell', async () => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = '';
      mockUpstream({
        metadata: () => json(metadata({ indexing_enabled: true })),
        snapshot: () => json({}, false),
      });

      await expectShell(await request('/customer/page'));
    });
  });

  describe('authenticated app paths never reach SSR', () => {
    const appNamespaces = () => APP_PATHS.map((appPath) => appPath.slice(1));

    it.each([
      '/after-payment',
      '/login',
      '/auth',
      '/as-template',
      '/app',
      '/accept-invitation',
      '/import',
      '/oauth',
    ])('%s and its sub-paths serve the bare app shell', async (appPath) => {
      // Worst case: every app namespace allowlisted and upstream claiming opt-in.
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = appNamespaces().join(',');
      mockUpstream({ metadata: () => json(metadata({ indexing_enabled: true })) });

      for (const path of [appPath, `${appPath}/workspace-id/view-id`, `${appPath}/x`]) {
        const html = await (await request(path)).text();

        expect(load(html)('[data-appflowy-ssr]').length).toBe(0);
        expect(load(html)('#appflowy-publish-snapshot').length).toBe(0);
      }

      expect(mockBunFetch).not.toHaveBeenCalled();
    });

    it('covers every entry of APP_PATHS', () => {
      expect(APP_PATHS).toEqual([
        '/after-payment',
        '/login',
        '/auth',
        '/as-template',
        '/app',
        '/accept-invitation',
        '/import',
        '/oauth',
      ]);
    });
  });

  describe('injection through the snapshot', () => {
    it('cannot break out of the inlined script or the body', async () => {
      process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';

      const hostile = {
        ...publishedRichDocumentPayload,
        view: { ...publishedRichDocumentPayload.view, name: '</script><script>alert(1)</script>' },
      };

      mockUpstream({ snapshot: snapshotOk(hostile) });

      const html = await (await request('/docs/page')).text();
      const $ = load(html);

      // Only the scripts we emit, none injected.
      expect($('script').length).toBe(1);
      expect($('#root h1').text()).toBe('</script><script>alert(1)</script>');
      expect(inlinedSnapshot(html).view.name).toBe(hostile.view.name);
    });
  });
});

describe('meta descriptions', () => {
  // This file's template lacks every description tag, so each one is created
  // by setOrUpdateMetaTag's creation path.
  let createServer: typeof import('./server').createServer;

  const DEFAULT_DESCRIPTION = 'Write, share, and publish docs quickly on AppFlowy.\nGet started for free.';
  const descriptions = (html: string) => {
    const $ = load(html);

    return [
      $('meta[name="description"]').attr('content'),
      $('meta[property="og:description"]').attr('content'),
      $('meta[name="twitter:description"]').attr('content'),
    ];
  };

  const serve = (snapshot: unknown, metadataName = 'Doc') => {
    mockBunFetch.mockImplementation((url: string) => {
      if (url.endsWith('/snapshot')) return json({ code: 0, data: snapshot });
      if (url.includes('/published-info/')) return json({ code: -2 });

      return json({ code: 0, data: { view: { name: metadataName, icon: null, extra: null } } });
    });
  };

  const request = async (path: string) =>
    (await createServer(new Request(`https://appflowy.test${path}`, { headers: { host: 'appflowy.test' } }))).text();

  beforeAll(async () => {
    ({ createServer } = await import('./server'));
  });

  beforeEach(() => {
    mockBunFetch.mockReset();
    clearViewRouteCache();
    SSR_ENV_KEYS.forEach((key) => delete process.env[key]);
  });

  afterAll(() => {
    SSR_ENV_KEYS.forEach((key) => delete process.env[key]);
  });

  it('server-rendered pages describe themselves from their content', async () => {
    process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';
    serve(publishedRichDocumentPayload);

    const [description, og, twitter] = descriptions(await request('/docs/page'));

    expect(description).toMatch(/^Plain, bold, bold italic/);
    expect(og).toBe(description);
    expect(twitter).toBe(description);
  });

  it('shell pages keep the default description', async () => {
    serve(publishedRichDocumentPayload);

    expect(descriptions(await request('/docs/page'))).toEqual([
      DEFAULT_DESCRIPTION,
      DEFAULT_DESCRIPTION,
      DEFAULT_DESCRIPTION,
    ]);
  });

  it('server-rendered pages without prose keep the default description', async () => {
    process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';
    serve({ ...publishedRichDocumentPayload, document: { children: [] } });

    expect(descriptions(await request('/docs/page'))[0]).toBe(DEFAULT_DESCRIPTION);
  });

  it('escapes hostile page text in the description', async () => {
    process.env.APPFLOWY_INDEXABLE_NAMESPACES = 'docs';

    const hostile = '"><script>alert(1)</script>';

    serve({
      ...publishedRichDocumentPayload,
      document: {
        children: [
          {
            type: 'paragraph',
            blockId: 'b',
            data: {},
            children: [{ type: 'text', textId: 't', children: [{ text: hostile }] }],
          },
        ],
      },
    });

    const html = await request('/docs/page');
    const $ = load(html);

    // Round-trips as an attribute value; no element was injected. The one
    // script is the inlined snapshot, a non-executing data block.
    expect(descriptions(html)).toEqual([hostile, hostile, hostile]);
    expect($('script').length).toBe(1);
    expect($('#appflowy-publish-snapshot').attr('type')).toBe('application/json');
  });

  it('escapes a hostile page title when a meta tag is missing from the template', async () => {
    // Default mode: this path predates SSR. Before the fix, the missing
    // og:title/twitter:title tags were built by string interpolation.
    const hostile = '"><script>alert(1)</script>';

    serve(publishedRichDocumentPayload, hostile);

    const html = await request('/customer/page');
    const $ = load(html);

    expect($('script').length).toBe(0);
    expect($('meta[property="og:title"]').attr('content')).toBe(`${hostile} | AppFlowy`);
    expect($('meta[name="twitter:title"]').attr('content')).toBe(`${hostile} | AppFlowy`);
  });
});

describe('renderPublishPage ssr-noindex support', () => {
  // No input produces ssr-noindex yet, so the renderer's handling is tested
  // directly: body rendered and the robots meta present together.
  it('renders the body together with the noindex meta', async () => {
    const { renderPublishPage } = await import('./html');
    const html = renderPublishPage({
      hostname: 'appflowy.test',
      pathname: '/docs/page',
      ssr: { bodyHtml: '<article data-appflowy-ssr><p>x</p></article>' },
      robots: NOINDEX,
    });
    const $ = load(html);

    expect($('#root [data-appflowy-ssr] p').text()).toBe('x');
    expect($('meta[name="robots"]').attr('content')).toBe(NOINDEX);
    expect($('#appflowy-publish-snapshot').length).toBe(0);
  });
});
