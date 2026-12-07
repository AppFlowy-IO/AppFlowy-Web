import { refreshToken } from '@/application/services/js-services/http/gotrue';
import { getTokenParsed, isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { StreamType } from '@/components/chat/types/request';

export interface PrivateEvidenceSource {
  citation_id: string;
  source_kind: string;
  view_id: string;
  block_id?: string | null;
  database_row_id?: string | null;
}

export interface PrivateEvidenceAnswer {
  text: string;
  sources: PrivateEvidenceSource[];
}

export interface PrivateEvidenceOptions {
  saveTurnId?: string;
  modelName?: string;
}

export interface ChatParentEvidence {
  page_context_id: string;
  context_chat_id: string;
  verifyStarter?: true;
}

function isSource(value: unknown): value is PrivateEvidenceSource {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<PrivateEvidenceSource> & { source?: string };

  return (
    entry.source === 'appflowy' &&
    typeof entry.citation_id === 'string' &&
    typeof entry.source_kind === 'string' &&
    typeof entry.view_id === 'string' &&
    (entry.block_id === undefined || entry.block_id === null || typeof entry.block_id === 'string') &&
    (entry.database_row_id === undefined || entry.database_row_id === null || typeof entry.database_row_id === 'string')
  );
}

// An evidence turn is small and complete only after its final citation metadata. Never expose
// a half-decoded answer or an NDJSON error following otherwise valid text.
export async function fetchPrivateEvidence(
  url: string,
  query: string,
  scope: string[] | ChatParentEvidence,
  session: TokenSessionWitness,
  signal: AbortSignal,
  options: PrivateEvidenceOptions = {}
): Promise<PrivateEvidenceAnswer> {
  const body = JSON.stringify({
    private_evidence: Array.isArray(scope)
      ? { query, source_ids: scope }
      : { query, page_context_id: scope.page_context_id, context_chat_id: scope.context_chat_id },
    verify_starter_question: Array.isArray(scope) ? undefined : scope.verifyStarter,
    save_private_turn: options.saveTurnId,
  });
  const response = await privateFetch(url, session, signal, 'POST', body, options.modelName || 'Auto');

  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    throw new Error('Private evidence is unavailable');
  }

  const data = await readPrivateResponse(response, session, signal);
  const answer: PrivateEvidenceAnswer = { text: '', sources: [] };

  for (const line of data.split('\n')) {
    if (!line.trim()) continue;
    const event: Record<string, unknown> = JSON.parse(line);
    const text = event[StreamType.TEXT];
    const sources = event[StreamType.META_DATA];

    if (event.code !== undefined || event.error !== undefined) throw new Error('Private evidence is unavailable');
    if (typeof text === 'string') answer.text += text;
    if (Array.isArray(sources)) answer.sources.push(...sources.filter(isSource));
  }

  const aliases = new Set(answer.sources.map((source) => source.citation_id));

  for (const match of answer.text.matchAll(/\[([A-Z]+\d+)\]/g)) {
    // A server may end the stream between the answer and its metadata.
    if (!aliases.has(match[1])) throw new Error('Private evidence citation is incomplete');
  }

  if (!answer.text) throw new Error('Private evidence is unavailable');
  return answer;
}

async function privateFetch(
  url: string, session: TokenSessionWitness, signal: AbortSignal, method: string, body?: string, modelName?: string
) {
  let token = getTokenParsed();

  if (!token || !isTokenSessionCurrent(session)) throw new Error('The private question session changed');
  if (Date.now() >= token.expires_at * 1000) {
    await refreshToken(token.refresh_token);
    token = getTokenParsed();
  }

  if (signal.aborted || !token || !isTokenSessionCurrent(session)) throw new Error('The private question session changed');
  return fetch(url, {
    method, signal, body, cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      'x-platform': 'web-app',
      ...(modelName && { 'ai-model': modelName }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
  });
}

async function readPrivateResponse(response: Response, session: TokenSessionWitness, signal: AbortSignal) {
  if (!response.body) throw new Error('Private evidence is unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let data = '';

  try {
    for (;;) {
      const { value, done } = await reader.read();

      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256 * 1024 || signal.aborted || !isTokenSessionCurrent(session)) {
        await reader.cancel();
        throw new Error('Private evidence could not be read');
      }

      data += decoder.decode(value, { stream: true });
    }

    data += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  if (signal.aborted || !isTokenSessionCurrent(session)) throw new Error('The private question session changed');
  return data;
}

export interface PrivateTurnPage {
  items: { turn_id: string; created_at: string }[];
  next?: string | null;
}

export interface SavedPrivateTurn {
  question: string;
  answer: PrivateEvidenceAnswer;
}

export async function privateHistoryRequest<T>(
  url: string,
  session: TokenSessionWitness,
  signal: AbortSignal,
  method = 'GET'
): Promise<T> {
  const response = await privateFetch(url, session, signal, method);

  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Private turn is unavailable');
  }

  const envelope = JSON.parse(await readPrivateResponse(response, session, signal));

  if (envelope.code !== 0) throw new Error('Private turn is unavailable');
  return envelope.data;
}
