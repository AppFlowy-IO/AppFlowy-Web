import fs from 'node:fs';
import path from 'node:path';

import { renderLlmsTxt } from './_lib/llms-txt';

import type { IncomingMessage, ServerResponse } from 'node:http';

// vercel.json rewrites /llms.txt to this function and ships the two files of
// deploy/ with it (`includeFiles`), under the function's working directory.
const readSiteFile = (fileName: string) => fs.readFileSync(path.join(process.cwd(), 'deploy', fileName), 'utf8');

const firstValue = (header: string | string[] | undefined) => (Array.isArray(header) ? header[0] : header);

/** Serves the llms.txt of the site the request was sent to: see ./_lib/llms-txt. */
export default function handler(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }

  let content: string | null = null;

  try {
    // Vercel's proxy sets x-forwarded-host to the address the visitor used.
    content = renderLlmsTxt(firstValue(req.headers['x-forwarded-host']) ?? req.headers.host, readSiteFile);
  } catch {
    content = null;
  }

  if (content === null) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  res.statusCode = 200;
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.end(req.method === 'HEAD' ? undefined : content);
}
