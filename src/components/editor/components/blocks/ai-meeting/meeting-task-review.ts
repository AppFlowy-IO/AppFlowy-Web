import type { MeetingChatAnswer, MeetingChatSource } from '@/application/services/js-services/http/meeting-chat-api';

import { draftLines } from './meeting-skill-drafts';

import type { ReviewedTask, TaskMember } from './meeting-task-publish';

export const MAX_DATABASE_TASKS = 20;
const MAX_ASSIGNEES = 10;

// Cloud rejects all Unicode control characters, including pasted spreadsheet tabs.
export function hasTaskControlCharacters(value: string) {
  return /\p{Cc}/u.test(value);
}

export function validTaskLabel(value: string, limit: number) {
  const label = value.trim();

  return !!label && label.length <= limit && !hasTaskControlCharacters(value);
}

export type TaskLine = ReviewedTask & { included: boolean; speaker?: string; chooseSource?: boolean };

export function isTaskCitation(source: MeetingChatSource) {
  return !!source.block_id && !!source.revision && (source.meeting_section === 'transcript' ||
    (source.checked === false && (source.meeting_section === 'page' || source.meeting_section === 'notes')));
}

function calendarDay(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const day = new Date(value + 'T00:00:00Z');

  if (Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === value) return value;
}

// Legacy replies contain a list and a set of citations with no reliable line → citation
// mapping. Never infer an owner or silently pair those lists by position.
export function taskLines(reply: MeetingChatAnswer, draft: string): TaskLine[] {
  const lines = draftLines('tasks', draft);
  const unchanged = draftLines('tasks', reply.answer).join('\n') === lines.join('\n');
  const citations = reply.sources.filter(isTaskCitation);

  if (unchanged && reply.tasks?.length) {
    const cited = new Map(citations.map((source) => [source.block_id, source]));

    return reply.tasks.map((task, index) => {
      // An open checkbox is evidence of a task, never of a speaker commitment.
      const mapped = cited.get(task.source_block_id);

      return {
        index, included: true, title: task.title.trim(), dueDate: calendarDay(task.due_date),
        sourceBlockId: mapped ? task.source_block_id : '', chooseSource: !mapped,
        speaker: mapped?.meeting_section === 'transcript' ? task.speaker : undefined,
      };
    });
  }

  // An edit removes the structured mapping. Only a single-source reply
  // identifies the source unambiguously.
  const sourceBlockId = reply.sources.length === 1 && citations.length === 1 ? citations[0].block_id : '';

  return lines.map((title, index) => ({ index, title, included: true, sourceBlockId, chooseSource: !sourceBlockId }));
}

// A name is a hint, never an identity. Even a unique match needs a deliberate click.
export function suggestedMember(speaker: string | undefined, members: TaskMember[]) {
  if (!speaker?.trim()) return;
  const matches = members.filter(({ name }) => name.trim() === speaker.trim());

  return matches.length === 1 ? matches[0] : undefined;
}

export function reviewedTasks(lines: TaskLine[], kind: 'database' | 'document' = 'database'): ReviewedTask[] | undefined {
  const selected = lines.filter((line) => line.included);

  if (!selected.length || selected.length > MAX_DATABASE_TASKS) return;
  const assignees = new Set(selected.map((task) => task.assigneeId).filter(Boolean));

  if ((kind === 'database' && assignees.size > MAX_ASSIGNEES) || selected.some(({ title, sourceBlockId, dueDate }) =>
    !validTaskLabel(title, 512) || !sourceBlockId || (dueDate && !calendarDay(dueDate))
  )) return;

  return selected.map(({ index, title, assigneeId, dueDate, sourceBlockId }) => ({
    index, title: title.trim(), dueDate: dueDate || undefined, sourceBlockId,
    // Switching destinations can leave a selection in the database editor. Documents are plain checklists.
    ...(kind === 'database' && assigneeId ? { assigneeId } : {}),
  }));
}
