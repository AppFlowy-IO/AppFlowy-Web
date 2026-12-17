import { randomUUID } from 'node:crypto';

import { baseURL } from './config';
import { logger } from './logger';
import { routes } from './routes';
import { describeSsrConfig } from './ssr-config';

export type RequestContext = {
  req: Request;
  url: URL;
  hostname: string | null;
  logger: typeof logger;
};

const LOGGED_ENDPOINTS = new Set(['/api/link-preview', '/api/pdf-proxy', '/api/youtube-audio']);

export function requestRouteLabel(pathname: string): string {
  if (LOGGED_ENDPOINTS.has(pathname)) return pathname;
  if (/^\/form\//i.test(pathname)) return '/form/:token';
  if (pathname === '/') return '/';
  return 'web';
}

export const createServer = async (req: Request) => {
  let reqUrl: URL;

  try {
    reqUrl = new URL(req.url);
  } catch {
    // Bun builds the URL from the Host header, and one that names no possible
    // host, such as 999.999.999.999, cannot be parsed: the client's mistake.
    return new Response('Bad Request', { status: 400 });
  }

  const hostname = req.headers.get('host');

  if (reqUrl.pathname === '/health') {
    return new Response('healthy\n', {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const incomingId = req.headers.get('x-request-id');
  const requestId = incomingId && /^[a-f0-9-]{32,36}$/i.test(incomingId) ? incomingId : randomUUID();
  const route = requestRouteLabel(reqUrl.pathname);

  logger.info({ requestId, method: req.method, route }, 'Incoming request');

  if (reqUrl.pathname === '/') {
    return new Response(null, {
      status: 302,
      headers: {
        Location: '/app',
      },
    });
  }

  const context: RequestContext = {
    req,
    url: reqUrl,
    hostname,
    logger,
  };

  for (const route of routes) {
    const response = await route(context);

    if (response) {
      return response;
    }
  }

  return new Response('Not Found', { status: 404 });
};

declare const Bun: {
  serve: (options: { port: number; idleTimeout: number; fetch: typeof createServer; error: (err: Error) => Response }) => void;
};

export const start = () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    Bun.serve({
      port: 3000,
      // YouTube metadata and the first audio chunk can take longer than Bun's
      // default 10 seconds; the import handler has its own bounded timeouts.
      idleTimeout: 210,
      fetch: createServer,
      error: (err) => {
        logger.error(`Internal Server Error: ${err}`);
        return new Response('Internal Server Error', { status: 500 });
      },
    });
    logger.info('Server is running on port 3000');
    logger.info(`Base URL: ${baseURL}`);
    logger.info(describeSsrConfig(process.env));
  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
};

if (process.env.NODE_ENV !== 'test') {
  start();
}
