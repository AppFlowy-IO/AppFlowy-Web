import { v5 as uuidv5 } from 'uuid';

import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { getBlock, getChildrenArray, getPageId } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey, type YSharedRoot } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import type { CalendarEvent } from './google-calendar';

export type MeetingPage = { viewId: string; documentId: string; rowId?: string; blockId?: string };
export type MeetingNote = {
  meeting_id: string;
  title: string;
  started_at_ms: number;
  filing_label: string;
  target: { view_id: string; document_id: string; block_id: string; row_id?: string };
};

export type MeetingNotePage = { items: MeetingNote[]; next_cursor?: string };
export type MeetingOrder = 'newest' | 'oldest';

const scope = (workspace: string) => '/api/meeting/' + encodeURIComponent(workspace) + '/v2';
const privateResponse = { suppressResponseDataLogging: true };
const timeout = 15_000;

export async function listMeetingNotes(
  workspace: string,
  signal: AbortSignal,
  query: string,
  order: MeetingOrder,
  cursor?: string
) {
  const params = { query, order, cursor, limit: 20 };
  const page = await executeAPIRequest<MeetingNotePage>(
    () => getAxios()?.get(scope(workspace) + '/notes', { params, signal, timeout, skipResponseCache: true }),
    privateResponse
  );

  if (!Array.isArray(page?.items) || (page.next_cursor && page.next_cursor === cursor)) {
    throw new Error('Invalid meeting notes response');
  }

  return page;
}

// The reference may move or become inaccessible while the list is open.
export async function getMeetingPage(workspace: string, id: string, signal: AbortSignal): Promise<MeetingPage> {
  const note = await executeAPIRequest<MeetingNote>(
    () =>
      getAxios()?.get(scope(workspace) + '/notes/' + encodeURIComponent(id), {
        signal,
        timeout,
        skipResponseCache: true,
      }),
    privateResponse
  );

  if (note?.meeting_id !== id) throw new Error('Unexpected meeting reference');
  return pageForNote(note);
}

function pageForNote(note: MeetingNote): MeetingPage {
  const { view_id: viewId, document_id: documentId, row_id: rowId, block_id: blockId } = note.target;

  if (!viewId || !documentId || !blockId) throw new Error('Incomplete meeting reference');
  return { viewId, documentId, rowId, blockId };
}

export async function resolveOccurrence(event: CalendarEvent, signal: AbortSignal, meetingId?: string) {
  const occurrence = { connection_id: event.connectionId, calendar_id: 'primary', event_id: event.id };
  const result = await executeAPIRequest<{ note: MeetingNote | null }>(
    () =>
      getAxios()?.post(
        scope(event.workspaceId) + '/occurrence',
        { occurrence, meeting_id: meetingId },
        { signal, timeout }
      ),
    privateResponse
  );

  if (result?.note === null) return;
  return pageForNote(result.note);
}

// Both creation paths generate the block ID on commit. Publish only a reachable
// top-level meeting from that document, never a placeholder or an arbitrary child.
export async function publishMeeting(
  operations: Pick<AppOperationsContextType, 'loadView' | 'loadRowDocument'>,
  workspace: string,
  page: MeetingPage,
  signal: AbortSignal
) {
  const account = captureTokenSession();
  const server = getCloudBaseURL();
  const doc = page.rowId
    ? await operations.loadRowDocument?.(page.documentId, { requireServerFetch: true })
    : await operations.loadView(page.documentId, false, false, { signal });

  throwIfAborted(signal);
  if (!isTokenSessionCurrent(account) || server !== getCloudBaseURL()) throw new Error('Meeting account changed');
  if (!doc) throw new Error('Meeting document unavailable');
  const root = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const parent = getBlock(getPageId(root), root);
  const meetings = getChildrenArray(parent.get(YjsEditorKey.block_children), root)
    .toArray()
    .filter((id) => getBlock(id, root)?.get(YjsEditorKey.block_type) === BlockType.AIMeetingBlock);

  if (meetings.length !== 1) throw new Error('Meeting block unavailable');
  const blockId = meetings[0];
  const meetingId = uuidv5(blockId, page.documentId);
  const target = { view_id: page.viewId, document_id: page.documentId, row_id: page.rowId, block_id: blockId };

  return executeAPIRequest<MeetingNote>(
    () => getAxios()?.put(scope(workspace) + '/notes/' + meetingId, { target }, { signal, timeout }),
    privateResponse
  );
}
