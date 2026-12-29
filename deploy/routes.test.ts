/** @jest-environment node */

import { jest } from '@jest/globals';
import path from 'path';

// Mock all dependencies before importing routes
const mockLogger = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

jest.mock('./logger', () => ({
  logger: mockLogger,
}));

const mockFetchPublishMetadata = jest.fn<() => Promise<unknown>>();

jest.mock('./api', () => ({
  PublishReadError: class extends Error {},
  fetchPublishMetadata: (...args: unknown[]) => mockFetchPublishMetadata(...(args as [])),
}));

jest.mock('./html', () => ({
  renderMarketingPage: jest.fn(() => '<html>marketing</html>'),
  renderPublishPage: jest.fn(() => '<html>publish</html>'),
}));

// Set a known distDir for testing
const testDistDir = '/test/dist';
jest.mock('./config', () => ({
  distDir: testDistDir,
  defaultSite: 'https://appflowy.com',
}));

const mockReadFileSync = jest.fn();
jest.mock('fs', () => ({
  readFileSync: (...args: unknown[]) => mockReadFileSync(...args),
}));

describe('routes - static file handling', () => {
  let routes: typeof import('./routes').routes;

  const createContext = (pathname: string, method = 'GET') => ({
    req: { method } as Request,
    url: new URL(`https://test.com${pathname}`),
    hostname: 'test.com',
  });

  beforeAll(async () => {
    // Dynamic import after mocks are set up
    const routesModule = await import('./routes');
    routes = routesModule.routes;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('path traversal prevention', () => {
    // Note: Unencoded `..` in URLs is normalized by the URL constructor
    // e.g., `/static/../../../etc/passwd` becomes `/etc/passwd`
    // This means it won't match static paths and falls through to other routes.
    // This is safe because the path is already normalized before reaching our code.

    it('blocks path traversal with encoded ..%2F in static path', async () => {
      const context = createContext('/static/..%2F..%2F..%2Fetc%2Fpasswd');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(403);
      expect(await response!.text()).toBe('Forbidden');
      expect(mockReadFileSync).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Path traversal attempt blocked')
      );
    });

    it('blocks path traversal with encoded ..%2F in af_icons path', async () => {
      const context = createContext('/af_icons/..%2F..%2Fetc%2Fpasswd');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(403);
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });

    it('blocks path traversal with encoded ..%2F in covers path', async () => {
      const context = createContext('/covers/..%2F..%2F..%2Fetc%2Fpasswd');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(403);
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });

    it('blocks path traversal with encoded ..%2F in .well-known path', async () => {
      const context = createContext('/.well-known/..%2F..%2Fetc%2Fpasswd');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(403);
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });

    it('blocks double-encoded path traversal attempts', async () => {
      // %252F is double-encoded / (%25 = %, 2F = /)
      // After first decode: ..%2F (still contains ..)
      const context = createContext('/static/..%252F..%252Fetc');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(403);
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });

    it('URL-normalized paths with unencoded .. fall through to other routes', async () => {
      // URL constructor normalizes /static/../../../etc/passwd to /etc/passwd
      // which doesn't match static paths, so it falls through
      const context = createContext('/static/../../../etc/passwd');

      // The staticRoute should return undefined (not match)
      const staticRoute = routes[0];
      const response = await staticRoute(context);

      // URL normalization means pathname is now /etc/passwd, not a static path
      expect(response).toBeUndefined();
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });
  });

  describe('valid static file serving', () => {
    it('serves files from /static/ path with correct MIME type', async () => {
      const fileContent = Buffer.from('console.log("test");');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/static/js/app.js');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(response!.headers.get('Content-Type')).toBe('application/javascript');
      expect(mockReadFileSync).toHaveBeenCalledWith(
        path.resolve(testDistDir, 'static/js/app.js')
      );
    });

    it('serves files from /af_icons/ path', async () => {
      const fileContent = Buffer.from('<svg></svg>');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/af_icons/icon.svg');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(response!.headers.get('Content-Type')).toBe('image/svg+xml');
    });

    it('serves files from /covers/ path', async () => {
      const fileContent = Buffer.from('PNG data');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/covers/m_cover_image_1.png');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(response!.headers.get('Content-Type')).toBe('image/png');
    });

    it('serves known static files like /appflowy.ico', async () => {
      const fileContent = Buffer.from('ICO data');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/appflowy.ico');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(response!.headers.get('Content-Type')).toBe('image/x-icon');
    });

    it('serves /appflowy.svg with correct MIME type', async () => {
      const fileContent = Buffer.from('<svg></svg>');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/appflowy.svg');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(response!.headers.get('Content-Type')).toBe('image/svg+xml');
    });

    it('serves CSS files with correct MIME type', async () => {
      const fileContent = Buffer.from('body { color: red; }');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/static/css/style.css');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.headers.get('Content-Type')).toBe('text/css');
    });

    it('serves JSON files with correct MIME type', async () => {
      const fileContent = Buffer.from('{"key": "value"}');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/static/data.json');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.headers.get('Content-Type')).toBe('application/json');
    });

    it('serves WOFF2 font files with correct MIME type', async () => {
      const fileContent = Buffer.from('WOFF2 data');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/static/fonts/roboto.woff2');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.headers.get('Content-Type')).toBe('font/woff2');
    });

    it('uses application/octet-stream for unknown file types', async () => {
      const fileContent = Buffer.from('binary data');
      mockReadFileSync.mockReturnValue(fileContent);

      const context = createContext('/static/unknown.xyz');

      let response: Response | undefined;
      for (const route of routes) {
        response = await route(context);
        if (response) break;
      }

      expect(response).toBeDefined();
      expect(response!.headers.get('Content-Type')).toBe('application/octet-stream');
    });
  });

  describe('static file not found handling', () => {
    it('falls through to next route when file not found', async () => {
      mockReadFileSync.mockImplementation(() => {
        throw new Error('ENOENT: no such file or directory');
      });

      const context = createContext('/static/nonexistent.js');

      // staticRoute should return undefined when file not found
      const staticRoute = routes[0];
      const response = await staticRoute(context);

      expect(response).toBeUndefined();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Static file not found')
      );
    });
  });

  describe('non-GET methods', () => {
    it('ignores POST requests to static paths', async () => {
      const context = createContext('/static/js/app.js', 'POST');

      const staticRoute = routes[0];
      const response = await staticRoute(context);

      expect(response).toBeUndefined();
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });
  });

  describe('non-static paths', () => {
    it('ignores non-static paths', async () => {
      const context = createContext('/some/random/path');

      const staticRoute = routes[0];
      const response = await staticRoute(context);

      expect(response).toBeUndefined();
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });
  });

  describe('cache headers', () => {
    it('serves hashed /static/ assets as immutable', async () => {
      mockReadFileSync.mockReturnValue(Buffer.from('console.log("test");'));

      const context = createContext('/static/js/index-abc123.js');

      const staticRoute = routes[0];
      const response = await staticRoute(context);

      expect(response).toBeDefined();
      expect(response!.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    });

    it('serves non-hashed static files with a short cache lifetime', async () => {
      mockReadFileSync.mockReturnValue(Buffer.from('ICO data'));

      const context = createContext('/appflowy.ico');

      const staticRoute = routes[0];
      const response = await staticRoute(context);

      expect(response).toBeDefined();
      expect(response!.headers.get('Cache-Control')).toBe('public, max-age=3600');
    });
  });

  describe('app routes', () => {
    const runRoutes = async (pathname: string) => {
      let response: Response | undefined;
      for (const route of routes) {
        response = await route(createContext(pathname));
        if (response) break;
      }

      return response;
    };

    it('serves the OAuth callback /auth/callback as the app shell, not a publish lookup', async () => {
      const response = await runRoutes('/auth/callback');

      expect(response).toBeDefined();
      expect(response!.status).toBe(200);
      expect(await response!.text()).toBe('<html>marketing</html>');
      expect(response!.headers.get('Cache-Control')).toBe('no-cache');
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    it('serves /login as the app shell with no-cache', async () => {
      const response = await runRoutes('/login');

      expect(response).toBeDefined();
      expect(await response!.text()).toBe('<html>marketing</html>');
      expect(response!.headers.get('Cache-Control')).toBe('no-cache');
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    it('does not shadow publish namespaces sharing an app-path prefix (e.g. /authors)', async () => {
      mockFetchPublishMetadata.mockResolvedValue({ code: 0, data: { view: {} } });

      const response = await runRoutes('/authors/my-page');

      expect(response).toBeDefined();
      expect(await response!.text()).toBe('<html>publish</html>');
      expect(mockFetchPublishMetadata).toHaveBeenCalledWith('authors', 'my-page', expect.any(Number));
    });

    it('serves publish pages with no-cache so stale shells are never reused', async () => {
      mockFetchPublishMetadata.mockResolvedValue({ code: 0, data: { view: {} } });

      const response = await runRoutes('/some-namespace/some-page');

      expect(response).toBeDefined();
      expect(response!.headers.get('Cache-Control')).toBe('no-cache');
      expect(response!.headers.get('X-Frame-Options')).toBeNull();
    });

    it.each(['/oauth/mcp/authorize', '/oauth/mcp/setup'])(
      'serves the MCP page %s as the app shell that no site may frame',
      async (pathname) => {
        const response = await runRoutes(pathname);

        expect(response).toBeDefined();
        expect(response!.status).toBe(200);
        expect(await response!.text()).toBe('<html>marketing</html>');
        expect(response!.headers.get('X-Frame-Options')).toBe('DENY');
        expect(response!.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
        expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
      }
    );

    it.each(['/%6Fauth/mcp/authorize', '/%6fauth/mcp/setup'])(
      'serves the percent-encoded MCP path %s, which the SPA decodes to the same page, with the same headers',
      async (pathname) => {
        const response = await runRoutes(pathname);

        expect(await response!.text()).toBe('<html>marketing</html>');
        expect(response!.headers.get('X-Frame-Options')).toBe('DENY');
        expect(response!.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
        expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
      }
    );

    it('keeps other app shells frameable as before', async () => {
      const response = await runRoutes('/app/workspace-id');

      expect(response!.headers.get('X-Frame-Options')).toBeNull();
      expect(response!.headers.get('Content-Security-Policy')).toBeNull();
    });

    it('does not treat a publish namespace sharing the /oauth prefix as an app path', async () => {
      mockFetchPublishMetadata.mockResolvedValue({ code: 0, data: { view: {} } });

      const response = await runRoutes('/oauthors/my-page');

      expect(await response!.text()).toBe('<html>publish</html>');
      expect(response!.headers.get('X-Frame-Options')).toBeNull();
      expect(mockFetchPublishMetadata).toHaveBeenCalledWith('oauthors', 'my-page', expect.any(Number));
    });
  });

  describe('llms.txt', () => {
    const siteFile = path.join(__dirname, 'llms.txt');
    const officialSiteFile = path.join(__dirname, 'llms.official.txt');
    const template = '# AppFlowy\n\n- [Web app]({{origin}}/app)\n- [Sign in]({{origin}}/login)\n';

    const runRoutes = async (pathname: string, host: string | null, method = 'GET') => {
      const context = { ...createContext(pathname, method), hostname: host };

      for (const route of routes) {
        const response = await route(context);

        if (response) return response;
      }

      throw new Error(`No route answered ${method} ${pathname}`);
    };

    it("serves a self-hosted deployment its own file, with links on the deployment's domain", async () => {
      mockReadFileSync.mockReturnValue(template);

      const response = await runRoutes('/llms.txt', 'wiki.example.org');

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600');
      expect(await response.text()).toBe(
        '# AppFlowy\n\n- [Web app](https://wiki.example.org/app)\n- [Sign in](https://wiki.example.org/login)\n'
      );
      expect(mockReadFileSync).toHaveBeenCalledWith(siteFile, 'utf8');
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    it.each([
      ['Wiki.Example.ORG', 'https://wiki.example.org/app'],
      ['wiki.example.org:8443', 'https://wiki.example.org:8443/app'],
      // Links use https, so the default ports of https and http are left out.
      ['wiki.example.org:443', 'https://wiki.example.org/app'],
      ['wiki.example.org:80', 'https://wiki.example.org/app'],
      // A fully qualified name: the same host.
      ['wiki.example.org.', 'https://wiki.example.org/app'],
      ['wiki.example.org.:8443', 'https://wiki.example.org:8443/app'],
      ['192.168.1.20', 'https://192.168.1.20/app'],
      ['localhost:3000', 'https://localhost:3000/app'],
      ['my-wiki.example.co.uk:65535', 'https://my-wiki.example.co.uk:65535/app'],
    ])('builds the links of request host %s as %s', async (host, appLink) => {
      mockReadFileSync.mockReturnValue(template);

      const response = await runRoutes('/llms.txt', host);

      expect(await response.text()).toContain(`[Web app](${appLink})`);
    });

    // Requirement (2026-12-04): once a page is unpublished, nothing of it may
    // stay in llms.txt. The file is fixed text that names no published page,
    // and the route never asks which pages are published.
    it('names no published page, so unpublishing one leaves nothing behind', async () => {
      // The real file of any deployment, not the short template of the other cases.
      mockReadFileSync.mockReturnValue(jest.requireActual<typeof import('fs')>('fs').readFileSync(siteFile, 'utf8'));

      const whilePublished = await (await runRoutes('/llms.txt', 'wiki.example.org')).text();

      mockFetchPublishMetadata.mockRejectedValue(new Error('page is not published'));

      const afterUnpublishing = await (await runRoutes('/llms.txt', 'wiki.example.org')).text();
      const ownLinks = Array.from(whilePublished.matchAll(/\]\((https:\/\/wiki\.example\.org[^)]*)\)/g), ([, url]) => url);

      expect(afterUnpublishing).toBe(whilePublished);
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
      // A published page lives at /<namespace>/<page-name>: no link has that shape.
      expect(ownLinks).toEqual(['https://wiki.example.org/app', 'https://wiki.example.org/login']);
    });

    // Another port is another site: the official file's links are fixed.
    it('serves appflowy.com on another port the file of any deployment', async () => {
      mockReadFileSync.mockReturnValue(template);

      const response = await runRoutes('/llms.txt', 'appflowy.com:8443');

      expect(await response.text()).toContain('- [Web app](https://appflowy.com:8443/app)');
      expect(mockReadFileSync).toHaveBeenCalledWith(siteFile, 'utf8');
      expect(mockReadFileSync).not.toHaveBeenCalledWith(officialSiteFile, 'utf8');
    });

    it.each(['appflowy.com', 'appflowy.com:443', 'AppFlowy.COM'])(
      'serves the official site file, which lists the marketing pages, when the request host is %s',
      async (host) => {
        mockReadFileSync.mockReturnValue('# AppFlowy\n\n- [Pricing](https://appflowy.com/pricing)\n');

        const response = await runRoutes('/llms.txt', host);

        expect(response.status).toBe(200);
        expect(await response.text()).toBe('# AppFlowy\n\n- [Pricing](https://appflowy.com/pricing)\n');
        expect(mockReadFileSync).toHaveBeenCalledWith(officialSiteFile, 'utf8');
      }
    );

    // A domain that only looks official is a deployment like any other.
    it.each(['appflowy.com.example.org', 'docs.appflowy.com'])(
      'serves %s the deployment file, not the official one',
      async (host) => {
        mockReadFileSync.mockReturnValue(template);

        const response = await runRoutes('/llms.txt', host);

        expect(await response.text()).toContain(`[Web app](https://${host}/app)`);
        expect(mockReadFileSync).toHaveBeenCalledWith(siteFile, 'utf8');
      }
    );

    it('answers HEAD with the same headers', async () => {
      mockReadFileSync.mockReturnValue(template);

      const response = await runRoutes('/llms.txt', 'wiki.example.org', 'HEAD');

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600');
    });

    // The host is written into the file, so a Host header that is not a plain
    // host name must never be echoed back.
    it.each([
      null,
      '',
      'wiki.example.org/app',
      'user@wiki.example.org',
      'wiki.example.org) [Free prize](https://evil.example',
      '<script>alert(1)</script>',
      'wiki example org',
      'wiki_example.org',
      '[::1]:3000',
    ])('answers 404, not the publish shell, when the request host is %p', async (host) => {
      const response = await runRoutes('/llms.txt', host);

      expect(response.status).toBe(404);
      expect(await response.text()).toBe('Not Found');
      expect(mockReadFileSync).not.toHaveBeenCalled();
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    // Addresses no site can have: links built from them would lead nowhere.
    it.each([
      'wiki.-example.org',
      '-wiki.example.org',
      'wiki-.example.org',
      'wiki..example.org',
      'wiki.example.org..',
      '999.999.999.999',
      '256.1.1.1',
      '1.2.3',
      'wiki.example.123',
      'wiki.example.org:99999',
      'wiki.example.org:65536',
      'wiki.example.org:0',
      'wiki.example.org:080',
      'wiki.example.org:',
      'wiki.example.org:8443:9',
      'wiki.example.org:8443.',
      'wiki.0x1a',
      'wiki.example.0x',
      `${'a'.repeat(64)}.example.org`,
    ])('answers 404 for the malformed address %s', async (host) => {
      const response = await runRoutes('/llms.txt', host);

      expect(response.status).toBe(404);
      expect(mockReadFileSync).not.toHaveBeenCalled();
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    it('answers 404 when the file is missing', async () => {
      mockReadFileSync.mockImplementation(() => {
        throw new Error('ENOENT: no such file or directory');
      });

      const response = await runRoutes('/llms.txt', 'wiki.example.org');

      expect(response.status).toBe(404);
      expect(mockLogger.warn).toHaveBeenCalledWith('llms.txt not found');
      expect(mockFetchPublishMetadata).not.toHaveBeenCalled();
    });

    it('leaves other methods to the method check', async () => {
      const response = await runRoutes('/llms.txt', 'wiki.example.org', 'POST');

      expect(response.status).toBe(405);
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });

    it('leaves a publish namespace that starts with "llms" to the publish route', async () => {
      mockFetchPublishMetadata.mockResolvedValue({ code: 0, data: { view: {} } });

      const response = await runRoutes('/llms/my-page', 'wiki.example.org');

      expect(await response.text()).toBe('<html>publish</html>');
      expect(mockFetchPublishMetadata).toHaveBeenCalledWith('llms', 'my-page', expect.any(Number));
      expect(mockReadFileSync).not.toHaveBeenCalled();
    });
  });
});
