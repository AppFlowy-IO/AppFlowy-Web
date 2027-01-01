import type { MeetingChatAnswer } from '@/application/services/js-services/http/meeting-chat-api';

import { draftLines } from './meeting-skill-drafts';

import type { ReviewedTask, TaskMember } from './meeting-task-publish';

const MAX_DATABASE_TASKS = 20;
const MAX_ASSIGNEES = 10;

export type TaskLine = ReviewedTask & { included: boolean; speaker?: string; chooseSource?: boolean };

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

  if (unchanged && reply.tasks?.length) {
    return reply.tasks.map((task, index) => ({
      index, included: true, title: task.title.trim(), sourceBlockId: task.source_block_id,
      speaker: task.speaker, dueDate: calendarDay(task.due_date),
    }));
  }

  const sourceBlockId = reply.sources.length === 1 ? reply.sources[0].block_id : '';

  return lines.map((title, index) => ({ index, title, included: true, sourceBlockId, chooseSource: !sourceBlockId }));
}

// A name is a hint, never an identity. Even a unique match needs a deliberate click.
export function suggestedMember(speaker: string | undefined, members: TaskMember[]) {
  if (!speaker?.trim()) return;
  const matches = members.filter(({ name }) => name.trim() === speaker.trim());

  return matches.length === 1 ? matches[0] : undefined;
}

export function reviewedTasks(lines: TaskLine[]): ReviewedTask[] | undefined {
  const selected = lines.filter((line) => line.included);

  if (!selected.length || selected.length > MAX_DATABASE_TASKS) return;
  const assignees = new Set(selected.map((task) => task.assigneeId).filter(Boolean));

  if (assignees.size > MAX_ASSIGNEES || selected.some(({ title, sourceBlockId, dueDate }) =>
    !title.trim() || title.trim().length > 512 || /[\r\n]/.test(title) || !sourceBlockId || (dueDate && !calendarDay(dueDate))
  )) return;

  return selected.map(({ index, title, assigneeId, dueDate, sourceBlockId }) => ({
    index, title: title.trim(), assigneeId: assigneeId || undefined, dueDate: dueDate || undefined, sourceBlockId,
  }));
}
