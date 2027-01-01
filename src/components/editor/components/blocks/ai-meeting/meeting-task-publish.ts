import { isWritableDestination } from '@/application/database-row-destination';
import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import type { MeetingChatSource } from '@/application/services/js-services/http/meeting-chat-api';
import { getView, listWorkspaceDatabases } from '@/application/services/js-services/http/view-api';
import { getMentionableUsers } from '@/application/services/js-services/http/workspace-api';
import { MentionPersonRole, ViewLayout } from '@/application/types';
import { isSpaceView } from '@/application/view-utils';

export type TaskTarget = { id: string; name: string };
export type TaskMember = TaskTarget & { email?: string };
export type TaskOptions = { parents: TaskTarget[]; databases: TaskTarget[]; members: TaskMember[] };
export type TaskDestination =
  | { kind: 'new'; parentId: string; name: string }
  | { kind: 'document'; parentId: string; name: string }
  | { kind: 'existing'; databaseId: string };

export interface ReviewedTask {
  title: string;
  assigneeId?: string;
  dueDate?: string;
  sourceBlockId: string;
  index: number;
}

interface PublishInput {
  workspaceId: string;
  sourceId: string;
  meetingBlockId: string;
  requestId: string;
  destination: TaskDestination;
  tasks: ReviewedTask[];
  sources: MeetingChatSource[];
}

interface PublishReceipt {
  viewId: string;
  databaseId?: string;
  rowIds?: string[];
}

const path = (id: string) => '/api/workspace/' + encodeURIComponent(id) + '/v2/meeting-tasks';
const privateRequest = { suppressResponseDataLogging: true };

/** Fetch only the catalog here. Read the live schema of just the selected destination. */
export async function loadTaskOptions(workspaceId: string, signal: AbortSignal): Promise<TaskOptions> {
  const [root, databases, people] = await Promise.all([
    getView(workspaceId, workspaceId, 1),
    listWorkspaceDatabases(workspaceId),
    getMentionableUsers(workspaceId, signal),
  ]);

  if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
  return {
    parents: root.children
      .filter((v) => isSpaceView(v) && isWritableDestination(v))
      .map((v) => ({ id: v.view_id, name: v.name })),
    databases: databases.flatMap(({ database_id, views }) => {
      if (views.some((v) => v.database_kind === 'meeting')) return [];
      const grid = views.find((v) => !v.is_container && !v.dashboard_owner && v.layout === ViewLayout.Grid);

      if (!grid) return [];
      const container = views.find((v) => v.is_container && grid.parent_view_id === v.view_id);

      return [{ id: database_id, name: container?.name || grid.name || database_id }];
    }),
    members: people
      .filter((p) => p.role === MentionPersonRole.Member && !!p.person_id)
      .map((p) => ({ id: p.person_id, name: p.name || p.email, email: p.email })),
  };
}

export async function validateTaskTarget(workspaceId: string, databaseId: string, signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
  const valid = await executeAPIRequest<boolean>(
    () => getAxios()?.get(path(workspaceId) + '/' + encodeURIComponent(databaseId), {
      signal, timeout: 15_000, skipResponseCache: true,
    }),
    privateRequest
  );

  if (valid !== true) throw new Error('Unavailable meeting task destination');
}

/** Send only reviewed values and evidence identifiers. Never share chat text, quotes or transcripts. */
export async function publishMeetingTasks(input: PublishInput, signal: AbortSignal): Promise<PublishReceipt> {
  const { workspaceId, sourceId, meetingBlockId, requestId, destination, tasks, sources } = input;

  if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
  if (destination.kind === 'document' && tasks.some((task) => task.assigneeId)) {
    throw new Error('A checklist cannot assign people');
  }

  const reviewed = tasks.map(({ index, title, assigneeId, dueDate, sourceBlockId }) => {
    const citation = sources.find((s) => s.block_id === sourceBlockId);

    if (!citation?.revision || citation.meeting_section !== 'transcript') throw new Error('Missing meeting task citation');
    return {
      index, title, assigneeId: assigneeId || undefined, dueDate: dueDate || undefined,
      sourceBlockId, revision: citation.revision,
    };
  });
  const payload = { sourceId, meetingBlockId, requestId, destination, tasks: reviewed };
  const result = await executeAPIRequest<PublishReceipt>(
    () => getAxios()?.post(path(workspaceId), payload, { signal, timeout: 90_000 }),
    privateRequest
  );

  if (!result?.viewId) throw new Error('Incomplete meeting task receipt');
  if (destination.kind === 'document') return result;
  if (
    !result.databaseId || !Array.isArray(result.rowIds) ||
    result.rowIds.length !== tasks.length || result.rowIds.some((id) => !id) ||
    new Set(result.rowIds).size !== tasks.length
  ) {
    throw new Error('Incomplete meeting task receipt');
  }

  return result;
}
