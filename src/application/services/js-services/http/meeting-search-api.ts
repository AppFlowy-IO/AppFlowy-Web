import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { throwIfAborted } from '@/application/utils/shared-request';

import { executeAPIRequest, getAxios } from './core';

export type MeetingMatches = ReadonlyMap<string, ReadonlySet<string>>;

interface MeetingSearchPage {
  items: Array<{ database_id: string; row_id: string }>;
  next_offset?: number | null;
}

const pageSize = 100;
const searchWindow = 1000;

// The server resolves the member's linked databases and checks each match.
// Never send a workspace-wide search as a fallback or retain private previews.
export async function searchMeetingRows(
  workspaceId: string,
  query: string,
  session: TokenSessionWitness,
  signal: AbortSignal,
  streamId: string
): Promise<MeetingMatches> {
  const http = getAxios();
  const path = `/api/search/${encodeURIComponent(workspaceId)}/meetings`;
  const matches = new Map<string, Set<string>>();
  const check = () => {
    throwIfAborted(signal);
    if (!session.userId || !isTokenSessionCurrent(session) || getAxios() !== http)
      throw new Error('Meeting search session changed');
  };

  let offset = 0;

  // Collect the bounded keyword window before the Grid applies its own ordering.
  for (let page = 0; page < searchWindow / pageSize; page++) {
    check();
    const limit = Math.min(pageSize, searchWindow - offset);
    const result = await executeAPIRequest<MeetingSearchPage>(
      () => http?.post(path, { query, limit, offset }, {
        authSessionWitness: session,
        signal,
        timeout: 15_000,
        headers: { 'x-request-time': Date.now().toString(), 'x-request-stream-id': streamId },
      }),
      { suppressResponseDataLogging: true }
    );

    check();
    if (!Array.isArray(result?.items) || result.items.length > limit) throw new Error('Invalid meeting search page');
    for (const { database_id, row_id } of result.items) {
      if (typeof database_id !== 'string' || !database_id || typeof row_id !== 'string' || !row_id)
        throw new Error('Invalid meeting search match');
      const rows = matches.get(database_id) ?? new Set<string>();

      rows.add(row_id);
      matches.set(database_id, rows);
    }

    const next = result.next_offset;

    if (next === undefined || next === null) return matches;
    if (!Number.isInteger(next) || next <= offset || next >= searchWindow)
      throw new Error('Invalid meeting search continuation');
    offset = next;
  }

  throw new Error('Meeting search did not finish');
}
