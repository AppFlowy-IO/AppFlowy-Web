import { isWritableDestination } from '@/application/database-row-destination';
import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import type { MeetingChatSource } from '@/application/services/js-services/http/meeting-chat-api';
import { getView, listWorkspaceDatabases } from '@/application/services/js-services/http/view-api';
import { getMentionableUsers } from '@/application/services/js-services/http/workspace-api';
import { MentionPersonRole, ViewLayout } from '@/application/types';
import { isSpaceView } from '@/application/view-utils';

import { suggestTaskParent, type MeetingTaskHome } from './meeting-task-parent';
import { isTaskCitation } from './meeting-task-review';
import { personalTaskMatch, rankTaskWiki, taskWikiQuery, type TaskTopic, type WikiSuggestion, type WikiTarget } from './meeting-task-wiki';

export type TaskTarget = { id: string; name: string };
export type TaskMember = TaskTarget & { email?: string };
export type TaskOptions = {
  parents: TaskTarget[];
  databases: WikiTarget[];
  members: TaskMember[];
  privatePath?: TaskTarget[];
};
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
  meetingBlockId?: string;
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
export async function loadTaskOptions(
  workspaceId: string, signal: AbortSignal, withMembers = true, home?: MeetingTaskHome & { sourceId: string }
): Promise<TaskOptions> {
  const [root, databases, members] = await Promise.all([
    getView(workspaceId, workspaceId, 1),
    listWorkspaceDatabases(workspaceId),
    withMembers ? loadTaskMembers(workspaceId, signal) : [],
  ]);

  if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
  return {
    privatePath: home && suggestTaskParent(workspaceId, home.sourceId, home, root, databases),
    parents: root.children
      .filter((v) => isSpaceView(v) && isWritableDestination(v))
      .map((v) => ({ id: v.view_id, name: v.name })),
    databases: databases.flatMap(({ database_id, views }) => {
      if (views.some((v) => v.database_kind === 'meeting')) return [];
      const tabs = views.filter((v) => !v.is_container && !v.dashboard_owner && v.layout === ViewLayout.Grid);
      const grid = tabs[0];

      if (!grid) return [];
      const container = views.find((v) => v.is_container && grid.parent_view_id === v.view_id);

      // Wiki membership belongs to actual tabs. A database UUID or container is not a wiki page.
      return [{
        id: database_id,
        name: container?.name || grid.name || database_id,
        tabs: tabs.map((view) => ({ id: view.view_id, name: view.name })),
        parentId: (container ?? grid).parent_view_id ?? undefined,
      }];
    }),
    members,
  };
}

/** The inline suggestion doesn't need a directory of people until the reviewer edits assignments. */
export async function loadTaskMembers(workspaceId: string, signal: AbortSignal): Promise<TaskMember[]> {
  const people = await getMentionableUsers(workspaceId, signal);

  return people
    .filter((p) => p.role === MentionPersonRole.Member && !!p.person_id)
    .map((p) => ({ id: p.person_id, name: p.name || p.email, email: p.email }));
}

// Read a bounded list, never a direct document open (which can enqueue digest work).
// Personal references cannot become workspace evidence or enter a model request.
async function linkedTaskTarget(
  workspaceId: string, topic: TaskTopic, options: WikiTarget[], signal: AbortSignal
) {
  if (signal.aborted || !options.length) return;
  const url = '/api/workspace/' + encodeURIComponent(workspaceId) + '/wiki/personal';

  try {
    const wiki = await executeAPIRequest<unknown>(
      () => getAxios()?.get(url, { params: { limit: 50 }, signal, timeout: 1800, skipResponseCache: true }),
      privateRequest
    );

    if (!signal.aborted) return personalTaskMatch(topic, options, wiki);
  } catch {
    // Optional context must never prevent manual selection.
  }
}

/** Use the narrowest evidence that resolves the destination. Never publish a suggestion. */
export async function lookupTaskWiki(
  workspaceId: string, topic: TaskTopic, databases: WikiTarget[], signal: AbortSignal
): Promise<(WikiSuggestion & { preflighted?: boolean }) | 'choose' | undefined> {
  const query = taskWikiQuery(topic, databases);

  if (signal.aborted || !query.page_ids.length) return;
  const url = '/api/workspace/' + encodeURIComponent(workspaceId) + '/wiki/workspace/lookup';
  const wiki = await executeAPIRequest<unknown>(
    () => getAxios()?.post(url, query, { signal, timeout: 1800, skipResponseCache: true }),
    privateRequest
  );

  // An inconclusive read may mean a conflict or an unavailable destination.
  // It must never be overwritten by a weaker name-only fallback.
  if (signal.aborted) return;
  const ranked = rankTaskWiki(topic, databases, wiki);

  if (!ranked) return 'choose';
  if ('personal' in ranked) return await linkedTaskTarget(workspaceId, topic, ranked.personal, signal) ?? 'choose';
  if (!('tied' in ranked)) return ranked;
  const databaseIds = ranked.tied.map((match) => match.databaseId);

  try {
    const eligible = await executeAPIRequest<unknown>(
      () => getAxios()?.post(path(workspaceId) + '/preflight', { databaseIds }, {
        signal, timeout: 5500, skipResponseCache: true,
      }),
      privateRequest
    );

    if (Array.isArray(eligible) && eligible.length === 1 && !signal.aborted) {
      const winner = ranked.tied.find((match) => match.databaseId === eligible[0]);

      if (winner) return { ...winner, preflighted: true };
    } else if (Array.isArray(eligible) && eligible.length > 1 && eligible.length <= databaseIds.length &&
      eligible.every((id) => databaseIds.includes(id)) && new Set(eligible).size === eligible.length) {
      const options = databases.filter((db) => eligible.includes(db.id));
      const linked = await linkedTaskTarget(workspaceId, topic, options, signal);

      if (linked) return { ...linked, preflighted: true };
    }
  } catch {
    // A timeout or an older server cannot break a tie.
  }

  return 'choose';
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
    const citation = sources.find((s) => s.block_id === sourceBlockId && isTaskCitation(s) &&
      (meetingBlockId === undefined || s.meeting_section === 'transcript'));

    if (!citation) throw new Error('Missing meeting task citation');
    return {
      index, title, assigneeId: assigneeId || undefined, dueDate: dueDate || undefined,
      sourceBlockId, revision: citation.revision,
    };
  });
  const scope = meetingBlockId === undefined ? { context: 'page' } : { meetingBlockId };
  const payload = { sourceId, ...scope, requestId, destination, tasks: reviewed };
  const result = await executeAPIRequest<PublishReceipt>(
    () => getAxios()?.post(path(workspaceId), payload, { signal, timeout: 90_000 }),
    privateRequest
  );

  if (!result?.viewId) throw new Error('Incomplete meeting task receipt');
  if (destination.kind === 'document') return result;
  if (
    !result.databaseId || (destination.kind === 'existing' && result.databaseId !== destination.databaseId) ||
    !Array.isArray(result.rowIds) ||
    result.rowIds.length !== tasks.length || result.rowIds.some((id) => !id) ||
    new Set(result.rowIds).size !== tasks.length
  ) {
    throw new Error('Incomplete meeting task receipt');
  }

  return result;
}
