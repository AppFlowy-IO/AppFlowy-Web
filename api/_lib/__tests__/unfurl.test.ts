/** @jest-environment node */
import { lookup } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { request } from 'node:https';
import { PassThrough, Readable } from 'node:stream';

import { handleLinkPreview } from '../link-preview-response';
import { unfurl } from '../unfurl';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
jest.mock('node:https', () => ({ request: jest.fn() }));

const mockLookup = lookup as jest.Mock;
const mockRequest = request as jest.Mock;

function upstream(body: string | Readable, statusCode = 200, headers = {}) {
  const stream = typeof body === 'string' ? Readable.from([Buffer.from(body)]) : body;

  return Object.assign(stream, { statusCode, headers: { 'content-type': 'text/html', ...headers } });
}

function respondWith(response: ReturnType<typeof upstream>) {
  mockRequest.mockImplementationOnce((_url, _options, callback) =>
    Object.assign(new EventEmitter(), { end: () => callback(response) }));
}

beforeEach(() => {
  jest.resetAllMocks();
  mockLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
});

it('reads preview metadata against the checked public address with no second DNS lookup', async () => {
  respondWith(upstream('<head><meta property="og:title" content="Sign in"><meta property="og:site_name" content="Example"></head>', 404));
  await expect(unfurl('https://example.com/private')).resolves.toMatchObject({
    title: 'Sign in', siteName: 'Example', logo: { url: 'https://example.com/favicon.ico' },
  });
  expect(mockLookup).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0][1]).toMatchObject({ hostname: '8.8.8.8', servername: 'example.com' });
});

it('uses the host for a non-successful response without metadata', async () => {
  respondWith(upstream('', 403));
  await expect(unfurl('https://example.com/blocked')).resolves.toMatchObject({
    title: 'example.com', description: '',
  });
});

it('checks the complete address set before contacting each redirect destination', async () => {
  const redirect = upstream('', 302, { location: 'https://cdn.example.com/book' });

  respondWith(redirect);
  mockLookup.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }])
    .mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]);
  await expect(unfurl('https://example.com/book')).rejects.toThrow('Blocked public address');
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(redirect.destroyed).toBe(true);
});

it('resolves image paths relative to the final URL', async () => {
  respondWith(upstream('', 302, { location: 'https://cdn.example.com/start' }));
  respondWith(upstream('<head><title>Final</title><meta property="og:image" content="/cover.png"></head>'));
  await expect(unfurl('https://example.com/start')).resolves.toMatchObject({
    title: 'Final', image: { url: 'https://cdn.example.com/cover.png' },
  });
  expect(mockLookup).toHaveBeenCalledTimes(2);
});

it('retains the dark GitHub favicon', async () => {
  respondWith(upstream('<head><title>GitHub repo</title></head>'));
  await expect(unfurl('https://github.com/AppFlowy-IO/AppFlowy')).resolves.toMatchObject({
    title: 'GitHub repo', logoDark: { url: 'https://github.githubassets.com/favicons/favicon-dark.png' },
  });
});

it.each(['deadline', 'disconnect'])('releases an unfinished body on %s after headers arrived', async (reason) => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const stream = new PassThrough();
  const controller = new AbortController();

  try {
    respondWith(upstream(stream));
    const request = unfurl('https://example.com/article', controller.signal);
    const done = expect(request).rejects.toThrow();

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(stream.destroyed).toBe(false);
    if (reason === 'deadline') jest.advanceTimersByTime(8000);
    else controller.abort();
    await done;
    expect(stream.destroyed).toBe(true);
  } finally {
    jest.useRealTimers();
    stream.destroy();
  }
});

it('declines a nonstandard port before DNS and returns a failure for unsupported content encoding', async () => {
  const preview = (target: string) => handleLinkPreview(new Request(
    'https://app.example/api/link-preview?url=' + encodeURIComponent(target)
  ));

  expect((await preview('https://files.example.com:8443/book')).status).toBe(400);
  expect(mockLookup).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalled();

  const body = upstream('fixture', 200, { 'content-encoding': 'gzip' });

  respondWith(body);
  expect((await preview('https://files.example.com/book')).status).toBe(502);
  expect(body.destroyed).toBe(true);
});

it('rejects invalid preview URLs before transport and keeps responses private', async () => {
  const result = await handleLinkPreview(new Request('https://app.example/api/link-preview'));

  expect(result.status).toBe(400);
  expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  expect(mockRequest).not.toHaveBeenCalled();
});

// Flutter imdb_parser_test.dart; deterministic transport keeps CI independent of IMDb.
it('extracts the IMDb title, site, description and image', async () => {
  respondWith(upstream('<head><meta property="og:title" content="Guardians of the Galaxy Vol. 2"><meta property="og:site_name" content="IMDb"><meta property="og:description" content="The Guardians continue their adventures."><meta property="og:image" content="https://images.example.com/guardians.jpg"></head>'));
  await expect(unfurl('https://www.imdb.com/title/tt3896198/')).resolves.toMatchObject({ title: 'Guardians of the Galaxy Vol. 2', siteName: 'IMDb', description: 'The Guardians continue their adventures.', image: { url: 'https://images.example.com/guardians.jpg' } });
});
