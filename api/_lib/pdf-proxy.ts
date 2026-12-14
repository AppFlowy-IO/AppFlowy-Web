import { fetchPublicUrl } from './public-http';

import type { IncomingMessage } from 'node:http';

export { parsePublicUrl as parsePublicPDFUrl, isPublicAddress } from './public-http';

export const MAX_PDF_BYTES = 512 * 1024 * 1024;

export function parsePDFRange(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const match = /^bytes=(\d+)-(\d+)$/.exec(value);
  const start = Number(match?.[1]);
  const end = Number(match?.[2]);

  if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || end >= MAX_PDF_BYTES)
    throw new Error('Invalid PDF range');
  return `bytes=${start}-${end}`;
}

export async function fetchPublicPDF(rawUrl: string, range: string | undefined, signal: AbortSignal): Promise<IncomingMessage> {
  const headers: Record<string, string> = { Accept: 'application/pdf,application/octet-stream;q=0.9' };

  if (range) headers.Range = range;
  const { response } = await fetchPublicUrl(rawUrl, headers, signal);

  return response;
}

/** Check PDF bytes before serving them from the application origin. */
export async function* pdfChunks(response: IncomingMessage, range?: string): AsyncGenerator<Buffer> {
  const contentType = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
  const length = Number(response.headers['content-length']);

  if (response.statusCode !== 200 && response.statusCode !== 206) throw new Error('PDF fetch failed');
  if (contentType && !['application/pdf', 'application/octet-stream', 'binary/octet-stream'].includes(contentType))
    throw new Error('Not a PDF');
  const encoding = response.headers['content-encoding'];

  if (length > MAX_PDF_BYTES || (encoding && encoding !== 'identity')) throw new Error('Unsupported PDF response');
  if (response.statusCode === 206) {
    const returned = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range'] ?? '');
    const requested = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');

    if (!returned || !requested || returned[1] !== requested[1] || Number(returned[2]) > Number(requested[2]) ||
      Number(returned[3]) > MAX_PDF_BYTES || Number(returned[2]) < Number(returned[1]))
      throw new Error('Invalid PDF range response');
  }

  const needsSignature = response.statusCode === 200 || range?.startsWith('bytes=0-');
  let prefix = Buffer.alloc(0);
  let verified = !needsSignature;
  let total = 0;

  for await (const value of response) {
    const chunk = Buffer.from(value);

    total += chunk.length;
    if (total > MAX_PDF_BYTES) throw new Error('PDF too large');
    if (!verified) {
      prefix = Buffer.concat([prefix, chunk]);
      if (prefix.length < 5) continue;
      if (!prefix.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Not a PDF');
      verified = true;
      yield prefix;
      prefix = Buffer.alloc(0);
    } else yield chunk;
  }

  if (!verified) throw new Error('Empty PDF');
}
