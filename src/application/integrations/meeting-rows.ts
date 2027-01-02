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
