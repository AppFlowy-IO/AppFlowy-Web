import { handleLinkPreview } from './_lib/link-preview-response';

import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const controller = new AbortController();
  const abort = () => controller.abort();

  res.on('close', abort);
  try {
    const request = new Request(new URL(req.url ?? '/', 'http://localhost'), {
      method: req.method, signal: controller.signal,
    });
    const response = await handleLinkPreview(request);

    if (res.destroyed) return;
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(await response.text());
  } finally {
    res.off('close', abort);
  }
}
