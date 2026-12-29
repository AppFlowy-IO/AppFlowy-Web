/** @jest-environment node */

import fs from 'fs';
import path from 'path';

import handler from '../../llms-txt';

import type { IncomingMessage, ServerResponse } from 'node:http';

// The Vercel function, run as Vercel runs it: from the project root, with the
// two files of deploy/ beside it.
const run = (method: string, headers: Record<string, string | string[]>) => {
  const sent = { status: 0, headers: {} as Record<string, string>, body: undefined as string | undefined };
  const res = {
    set statusCode(status: number) {
      sent.status = status;
    },
    setHeader: (name: string, value: string) => {
      sent.headers[name.toLowerCase()] = value;
    },
    end: (body?: string) => {
      sent.body = body;
    },
  };

  handler({ method, headers } as unknown as IncomingMessage, res as unknown as ServerResponse);

  return sent;
};

const siteFile = (name: string, origin: string) =>
  fs.readFileSync(path.join(process.cwd(), 'deploy', name), 'utf8').replace(/\{\{origin\}\}/g, origin);

describe('Vercel llms.txt function', () => {
  it('serves the file of the site the request was sent to', () => {
    const response = run('GET', { host: 'wiki.example.org' });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(response.headers['cache-control']).toBe('public, max-age=3600');
    expect(response.body).toBe(siteFile('llms.txt', 'https://wiki.example.org'));
    expect(response.body).toContain('- [Web app](https://wiki.example.org/app)');
  });

  // Only `host` names the site: a forwarding header is the sender's to set.
  it('takes the address from the Host header alone', () => {
    const response = run('GET', { host: 'wiki.example.org:8443', 'x-forwarded-host': 'evil.example' });

    expect(response.body).toBe(siteFile('llms.txt', 'https://wiki.example.org:8443'));
    expect(response.body).not.toContain('evil.example');
  });

  it('serves the official file on appflowy.com', () => {
    expect(run('GET', { host: 'appflowy.com' }).body).toBe(siteFile('llms.official.txt', 'https://appflowy.com'));
  });

  it('answers HEAD without a body', () => {
    const response = run('HEAD', { host: 'wiki.example.org' });

    expect(response.status).toBe(200);
    expect(response.body).toBeUndefined();
  });

  it.each([
    [{}],
    [{ host: 'wiki_example.org' }],
    [{ host: 'wiki.example.org) [Free prize](https://evil.example' }],
    [{ host: '<script>alert(1)</script>' }],
    [{ 'x-forwarded-host': 'wiki.example.org' }],
  ])('answers 404 for the request headers %p', (headers) => {
    const response = run('GET', headers as Record<string, string>);

    expect(response.status).toBe(404);
    expect(response.body).toBe('Not Found');
    expect(response.headers['cache-control']).toBeUndefined();
  });

  it('answers 404 when the files were not shipped with the function', () => {
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(path.join(__dirname, 'missing'));

    try {
      expect(run('GET', { host: 'wiki.example.org' }).status).toBe(404);
    } finally {
      cwd.mockRestore();
    }
  });

  it('answers 405 to other methods', () => {
    const response = run('POST', { host: 'wiki.example.org' });

    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe('GET, HEAD');
  });
});
