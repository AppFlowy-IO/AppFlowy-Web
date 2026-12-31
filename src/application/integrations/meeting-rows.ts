import { v5 as uuidv5 } from 'uuid';

import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';

export interface MeetingNoteRow {
  database_id: string;
  view_id: string;
  view_name: string;
  row_id: string;
  title: string;
  created_at: number;
  last_modified: number;
  created_by: string | null;
  last_edited_by: string | null;
  attendee_ids: string[];
  external_attendees: string[];
  can_write: boolean;
}

export interface MeetingNotePage {
  items: MeetingNoteRow[];
  next_cursor: string | null;
  has_more: boolean;
}

export const meetingPageSize = 100;

// Only the aggregate's synced links select sources. Never put row content, user IDs or
// access grants in the request. The private HTTP cache revalidates each cursor separately.
export async function listMeetingNoteRows(
  workspaceId: string,
  session: TokenSessionWitness,
  signal: AbortSignal,
  cursor?: string
) {
  const path = `/api/workspace/${encodeURIComponent(workspaceId)}/aggregate-databases/meeting_notes/rows`;
  const page = await executeAPIRequest<MeetingNotePage>(
    () =>
      getAxios()?.get(path, {
        params: { limit: meetingPageSize, cursor },
        authSessionWitness: session,
        sessionResponseCache: true,
        skipTransportRetry: true,
        timeout: 30_000,
        signal,
      }),
    { suppressResponseDataLogging: true }
  );

  if (signal.aborted || !isTokenSessionCurrent(session)) throw new DOMException('Request superseded', 'AbortError');
  if (
    !Array.isArray(page?.items) ||
    page.items.length > meetingPageSize ||
    page.has_more !== Boolean(page.next_cursor) ||
    (page.has_more && (typeof page.next_cursor !== 'string' || page.next_cursor === cursor || !page.items.length))
  )
    throw new Error('Invalid Meeting Notes page');
  return page;
}

interface MoveMeetingResult {
  row_id: string;
  document_id: string;
  database_id: string;
  view_id: string;
  added_field_ids: string[];
  omitted_field_ids: string[];
}

// Move the existing row and its document in one Cloud transaction. A move must
// never fall back to creating a copy and deleting the source on older servers.
export async function moveMeetingRow(
  workspaceId: string,
  source: { databaseId: string; rowId: string },
  destination: { databaseId: string; id: string },
  session: TokenSessionWitness,
  signal: AbortSignal
) {
  const database = encodeURIComponent(source.databaseId);
  const row = encodeURIComponent(source.rowId);
  const path = `/api/workspace/${encodeURIComponent(workspaceId)}/v2/database/${database}/row/${row}/move`;
  const result = await executeAPIRequest<MoveMeetingResult>(
    () =>
      getAxios()?.post(
        path,
        {
          destination_database_id: destination.databaseId,
          destination_view_id: destination.id,
          missing_properties: 'add',
        },
        { authSessionWitness: session, skipTransportRetry: true, timeout: 30_000, signal }
      ),
    { suppressResponseDataLogging: true }
  );

  if (signal.aborted || !isTokenSessionCurrent(session)) throw new DOMException('Request superseded', 'AbortError');
  if (
    result?.row_id !== source.rowId ||
    result.document_id !== uuidv5('document_id', source.rowId) ||
    result.database_id !== destination.databaseId ||
    result.view_id !== destination.id ||
    !Array.isArray(result.omitted_field_ids)
  )
    throw new Error('Invalid meeting move response');
  return result;
}
