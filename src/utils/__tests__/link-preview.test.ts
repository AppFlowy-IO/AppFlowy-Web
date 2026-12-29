import {
  buildFallbackLinkPreviewData,
  clearLinkPreviewDataCache,
  fetchLinkPreviewData,
  getLinkPreviewProviders,
  registerLinkPreviewProvider,
} from '../link-preview';

const originalFetch = global.fetch;
const fetchPreview = jest.fn();

describe('link preview providers', () => {
  const cleanupCallbacks: Array<() => void> = [];

  beforeEach(() => { global.fetch = fetchPreview; });

  afterEach(() => {
    global.fetch = originalFetch;
    cleanupCallbacks.splice(0).forEach((cleanup) => cleanup());
    clearLinkPreviewDataCache();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    fetchPreview.mockReset();
  });

  it('builds a readable fallback for any URL', () => {
    expect(buildFallbackLinkPreviewData('https://example.com/docs/getting-started?tab=web')).toEqual({
      title: 'example.com/docs/getting-started',
      description: '',
    });
  });

  it('uses generic metadata when the universal provider succeeds', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Example title',
      description: 'Example description',
      image: { url: 'https://example.com/image.png' },
      logo: { url: 'https://example.com/logo.png' },
    }) });

    await expect(fetchLinkPreviewData('https://example.com/article')).resolves.toEqual({
      title: 'Example title',
      description: 'Example description',
      image: { url: 'https://example.com/image.png' },
      logo: { url: 'https://example.com/logo.png' },
    });

    expect(fetchPreview).toHaveBeenCalledWith('/api/link-preview?url=' + encodeURIComponent('https://example.com/article'), { signal: expect.any(AbortSignal) });
  });

  it('falls through to the deterministic URL fallback when providers fail', async () => {
    fetchPreview.mockRejectedValueOnce(new Error('metadata provider unavailable'));

    await expect(fetchLinkPreviewData('https://example.com/articles/123')).resolves.toEqual({
      title: 'example.com/articles/123',
      description: '',
    });
  });

  it('dedupes concurrent requests for the same normalized URL', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Cached title',
      description: 'Cached description',
    }) });

    const [first, second] = await Promise.all([
      fetchLinkPreviewData('https://example.com/cached'),
      fetchLinkPreviewData('https://example.com/cached'),
    ]);

    expect(first).toEqual({
      title: 'Cached title',
      description: 'Cached description',
    });
    expect(second).toEqual(first);
    expect(fetchPreview).toHaveBeenCalledTimes(1);
  });

  it('returns cached metadata for repeated requests', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Stored title',
      description: 'Stored description',
    }) });

    await expect(fetchLinkPreviewData('https://example.com/stored')).resolves.toEqual({
      title: 'Stored title',
      description: 'Stored description',
    });
    await expect(fetchLinkPreviewData('https://example.com/stored')).resolves.toEqual({
      title: 'Stored title',
      description: 'Stored description',
    });
    expect(fetchPreview).toHaveBeenCalledTimes(1);
  });

  it('expires cached metadata after the cache ttl', async () => {
    const nowSpy = jest.spyOn(Date, 'now');

    nowSpy.mockReturnValue(1_000);
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Initial title',
      description: 'Initial description',
    }) });

    await expect(fetchLinkPreviewData('https://example.com/ttl')).resolves.toEqual({
      title: 'Initial title',
      description: 'Initial description',
    });

    nowSpy.mockReturnValue(11 * 60 * 1_000);
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Refetched title',
      description: 'Refetched description',
    }) });

    await expect(fetchLinkPreviewData('https://example.com/ttl')).resolves.toEqual({
      title: 'Refetched title',
      description: 'Refetched description',
    });
    expect(fetchPreview).toHaveBeenCalledTimes(2);

    nowSpy.mockRestore();
  });

  it('evicts the least recently used metadata when the cache reaches its size limit', async () => {
    let fetchCount = 0;
    const cleanup = registerLinkPreviewProvider({
      id: 'bounded-cache-provider',
      canHandle: ({ parsedUrl }) => parsedUrl?.hostname === 'cache.example',
      async fetch({ parsedUrl }) {
        fetchCount += 1;
        return {
          title: parsedUrl?.pathname || 'cache',
          description: 'cache entry',
        };
      },
    });

    cleanupCallbacks.push(cleanup);

    for (let index = 0; index < 201; index += 1) {
      await fetchLinkPreviewData(`https://cache.example/${index}`);
    }

    expect(fetchCount).toBe(201);
    await expect(fetchLinkPreviewData('https://cache.example/0')).resolves.toEqual({
      title: '/0',
      description: 'cache entry',
    });
    expect(fetchCount).toBe(202);
  });

  it('invalidates cached metadata when providers are registered', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Generic title',
      description: 'Generic description',
    }) });

    await expect(fetchLinkPreviewData('https://example.com/provider-cache')).resolves.toEqual({
      title: 'Generic title',
      description: 'Generic description',
    });
    fetchPreview.mockClear();

    const cleanup = registerLinkPreviewProvider({
      id: 'example-provider',
      canHandle: ({ parsedUrl }) => parsedUrl?.hostname === 'example.com',
      async fetch() {
        return {
          title: 'Provider title',
          description: 'Provider description',
        };
      },
    });

    cleanupCallbacks.push(cleanup);

    await expect(fetchLinkPreviewData('https://example.com/provider-cache')).resolves.toEqual({
      title: 'Provider title',
      description: 'Provider description',
    });
    expect(fetchPreview).not.toHaveBeenCalled();
  });

  it('uses provider order deterministically within the same priority group', async () => {
    let resolveSlowProvider: ((data: { description: string; title: string }) => void) | undefined;
    const slowProviderPromise = new Promise<{ description: string; title: string }>((resolve) => {
      resolveSlowProvider = resolve;
    });

    const cleanupFast = registerLinkPreviewProvider({
      id: 'fast-provider',
      priority: 25,
      canHandle: ({ parsedUrl }) => parsedUrl?.hostname === 'priority.example',
      async fetch() {
        return {
          title: 'Fast title',
          description: 'Fast description',
        };
      },
    });
    const cleanupSlow = registerLinkPreviewProvider({
      id: 'slow-provider',
      priority: 25,
      canHandle: ({ parsedUrl }) => parsedUrl?.hostname === 'priority.example',
      fetch: () => slowProviderPromise,
    });

    cleanupCallbacks.push(cleanupSlow, cleanupFast);

    const request = fetchLinkPreviewData('https://priority.example/file');
    let settled = false;

    void request.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    resolveSlowProvider?.({
      title: 'Slow title',
      description: 'Slow description',
    });

    await expect(request).resolves.toEqual({
      title: 'Slow title',
      description: 'Slow description',
    });
  });

  it('can be extended with a custom provider without changing the preview component', async () => {
    const cleanup = registerLinkPreviewProvider({
      id: 'figma',
      canHandle: ({ parsedUrl }) => parsedUrl?.hostname === 'www.figma.com',
      async fetch() {
        return {
          title: 'Figma file',
          description: 'A design preview from a custom provider',
          image: { url: 'https://figma.example/preview.png' },
        };
      },
    });

    cleanupCallbacks.push(cleanup);

    await expect(fetchLinkPreviewData('https://www.figma.com/file/abc/AppFlowy')).resolves.toEqual({
      title: 'Figma file',
      description: 'A design preview from a custom provider',
      image: { url: 'https://figma.example/preview.png' },
    });
    expect(fetchPreview).not.toHaveBeenCalled();
  });

  it('prefers universal metadata for GitHub URLs so page preview images are preserved', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: true, json: async () => ({
      title: 'Issue title from metadata',
      description: 'Issue description from metadata',
      image: { url: 'https://opengraph.githubassets.com/hash/AppFlowy-IO/AppFlowy-Web/issues/53' },
    }) });

    await expect(fetchLinkPreviewData('https://github.com/AppFlowy-IO/AppFlowy-Web/issues/53')).resolves.toEqual({
      title: 'Issue title from metadata',
      description: 'Issue description from metadata',
      image: { url: 'https://opengraph.githubassets.com/hash/AppFlowy-IO/AppFlowy-Web/issues/53' },
    });
    expect(fetchPreview).toHaveBeenCalledTimes(1);
    expect(fetchPreview).toHaveBeenCalledWith('/api/link-preview?url=' + encodeURIComponent('https://github.com/AppFlowy-IO/AppFlowy-Web/issues/53'), { signal: expect.any(AbortSignal) });
  });

  it('keeps default providers available after custom providers', () => {
    const cleanup = registerLinkPreviewProvider({
      id: 'custom-noop',
      canHandle: () => false,
      async fetch() {
        return undefined;
      },
    });

    cleanupCallbacks.push(cleanup);

    expect(getLinkPreviewProviders().map((provider) => provider.id)).toEqual([
      'custom-noop',
      'appflowy-unfurl',
      'url-fallback',
    ]);
  });

  it('supports priority placement for custom providers', () => {
    const cleanup = registerLinkPreviewProvider({
      id: 'late-custom',
      priority: 150,
      canHandle: () => false,
      async fetch() {
        return undefined;
      },
    });

    cleanupCallbacks.push(cleanup);

    expect(getLinkPreviewProviders().map((provider) => provider.id)).toEqual([
      'appflowy-unfurl',
      'late-custom',
      'url-fallback',
    ]);
  });

  it.each([
    [400, 'https://files.example.com:8443/book'],
    [502, 'https://files.example.com/book'],
  ] as const)('falls back locally when the preview handler returns %i', async (status, target) => {
    fetchPreview.mockResolvedValueOnce({ ok: false, status });
    await expect(fetchLinkPreviewData(target)).resolves.toEqual({ title: 'files.example.com/book', description: '' });
    expect(fetchPreview.mock.calls.map(([url]) => url)).toEqual(['/api/link-preview?url=' + encodeURIComponent(target)]);
  });

  it('keeps a signed bookmark within the deployment when unfurling fails', async () => {
    fetchPreview.mockResolvedValueOnce({ ok: false });
    const target = 'https://files.example.com/shared/doc?signature=fixture';

    await expect(fetchLinkPreviewData(target + '#private')).resolves.toEqual({
      title: 'files.example.com/shared/doc', description: '',
    });
    expect(fetchPreview.mock.calls.map(([url]) => url)).toEqual(['/api/link-preview?url=' + encodeURIComponent(target)]);
  });
});
