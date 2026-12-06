import { parsePublicUrl } from './public-http';
import { unfurl } from './unfurl';

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function handleLinkPreview(request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'private, no-store' };

  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405, { ...headers, Allow: 'GET' });
  }

  let target: URL;

  try {
    target = parsePublicUrl(new URL(request.url).searchParams.get('url') ?? '');
  } catch {
    return json({ error: 'Invalid or blocked URL' }, 400, headers);
  }

  try {
    return json(await unfurl(target.href, request.signal), 200, headers);
  } catch {
    return json({ error: 'Failed to fetch link preview' }, 502, headers);
  }
}
