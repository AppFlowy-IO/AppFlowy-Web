import { buildFallbackLinkPreviewData, clearLinkPreviewDataCache, fetchLinkPreviewData } from '../link-preview';

const originalFetch = global.fetch;
const fetchMock = jest.fn();
const url = 'https://example.com/article';
const rich = { title: 'Article', description: 'Description', image: { url: 'https://example.com/image.png' } };
const response = (data: unknown) => ({ ok: true, json: async () => data });

beforeEach(() => {
  global.fetch = fetchMock;
  clearLinkPreviewDataCache();
});
afterEach(() => {
  global.fetch = originalFetch;
  fetchMock.mockReset();
  clearLinkPreviewDataCache();
  jest.useRealTimers();
});

test('failed reload retains rich metadata for duplicates and remounted consumers', async () => {
  fetchMock.mockResolvedValueOnce(response(rich)).mockRejectedValueOnce(new Error('offline'));
  expect(await fetchLinkPreviewData(url)).toEqual(rich);
  expect(await fetchLinkPreviewData(url, undefined, true)).toEqual(rich);
  expect(await fetchLinkPreviewData(url)).toEqual(rich);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('an expired card revalidates and survives an offline refresh', async () => {
  jest.useFakeTimers();
  fetchMock.mockResolvedValueOnce(response(rich)).mockRejectedValueOnce(new Error('offline'));
  await fetchLinkPreviewData(url);
  jest.setSystemTime(Date.now() + 11 * 60_000);
  expect(await fetchLinkPreviewData(url, undefined, true)).toEqual(rich);
  expect(await fetchLinkPreviewData(url)).toEqual(rich);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('a provider title identical to the URL fallback can replace old metadata', async () => {
  const updated = { title: buildFallbackLinkPreviewData(url).title, description: '' };

  fetchMock.mockResolvedValueOnce(response(rich)).mockResolvedValueOnce(response(updated));
  await fetchLinkPreviewData(url);
  expect(await fetchLinkPreviewData(url, undefined, true)).toEqual(updated);
  expect(await fetchLinkPreviewData(url)).toEqual(updated);
});

test('successful reload replaces removed fields instead of merging stale images', async () => {
  fetchMock.mockResolvedValueOnce(response(rich)).mockResolvedValueOnce(response({ title: 'Updated', description: '' }));
  await fetchLinkPreviewData(url);
  expect(await fetchLinkPreviewData(url, undefined, true)).toEqual({ title: 'Updated', description: '' });
  expect(await fetchLinkPreviewData(url)).toEqual({ title: 'Updated', description: '' });
});

test('a late older request cannot overwrite the accepted reload or remove its in-flight entry', async () => {
  let finish!: (value: unknown) => void;

  fetchMock
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValueOnce(response(rich));
  const old = fetchLinkPreviewData(url);

  await fetchLinkPreviewData(url, undefined, true);
  finish(response({ title: 'Old', description: '' }));
  await old;
  expect(await fetchLinkPreviewData(url)).toEqual(rich);
});

test('unmount cancellation does not cancel another block using the same preview', async () => {
  let finish!: (value: unknown) => void;

  fetchMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const controller = new AbortController();
  const removed = fetchLinkPreviewData(url, controller.signal).catch((error: Error) => error.name);
  const duplicate = fetchLinkPreviewData(url);

  controller.abort();
  finish(response(rich));
  expect(await removed).toBe('AbortError');
  expect(await duplicate).toEqual(rich);
});

test('stalled response bodies have a complete deadline and late results cannot populate the cache', async () => {
  jest.useFakeTimers();
  let finish!: (value: unknown) => void;

  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const request = fetchLinkPreviewData(url);

  await jest.advanceTimersByTimeAsync(10_000);
  expect(await request).toEqual(buildFallbackLinkPreviewData(url));
  finish(rich);
  await Promise.resolve();
  expect(await fetchLinkPreviewData(url)).toEqual(buildFallbackLinkPreviewData(url));
});

test.each([404, 403, 429, 500, 502])('HTTP %s renders a usable URL fallback', async (status) => {
  fetchMock.mockResolvedValueOnce({ ok: false, status });
  expect(await fetchLinkPreviewData(url)).toEqual(buildFallbackLinkPreviewData(url));
});

test('malformed metadata and redirects ending without metadata retain the URL fallback', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => {
      throw new SyntaxError();
    },
  });
  expect(await fetchLinkPreviewData(url)).toEqual(buildFallbackLinkPreviewData(url));
});

// URL corpus ported from Flutter problematic_urls_test.dart; network failures are deterministic.
test.each([
  'https://rowflow.ai/',
  'https://okibi.ai/',
  'https://opennote.com/',
  'https://knowlify.com/',
  'https://www.useskope.com/',
  'https://stormy.ai/',
  'https://airweave.ai/',
  'https://candytrail.ai/',
  'https://uselark.ai/',
  'https://www.notte.cc/',
  'https://www.faviconextractor.com/',
  'https://www.parsewise.ai/',
  'https://sim.ai/',
  'https://www.clarm.com/',
  'https://www.cuckoo.so/',
  'https://vly.ai/',
  'https://www.galini.ai/',
  'https://www.onkernel.com/',
  'https://video.golpoai.com/',
  'https://morphik.ai/',
  'https://www.sixtyfour.ai/',
  'https://getden.io/',
  'https://nimbic-ai.com/',
  'https://0.email/',
  'https://www.klavis.ai/',
  'https://this-domain-definitely-does-not-exist-12345.xyz/',
  'https://www.google.com/robots.txt',
  'http://bit.ly/test',
])('provider DNS/timeout failure for %s preserves a usable fallback', async (target) => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  expect(await fetchLinkPreviewData(target)).toEqual(buildFallbackLinkPreviewData(target));
});
