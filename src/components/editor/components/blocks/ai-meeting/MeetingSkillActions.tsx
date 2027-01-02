import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingChatAnswer, MeetingSkill } from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import type { YjsEditor } from '@/application/slate-yjs';
import type { MentionSearchContext } from '@/application/types';
import { Button } from '@/components/ui/button';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';

import { draftLines, reviewMeetingEdit } from './meeting-skill-drafts';
import { isTaskCitation } from './meeting-task-review';
import { type CreatedFollowUp, MeetingDatabaseTasks } from './MeetingDatabaseTasks';
import { MeetingChatPendingContext } from './useMeetingChat';

interface Props {
  skill: MeetingSkill;
  reply: MeetingChatAnswer;
  editor?: YjsEditor;
  meetingBlockId?: string;
  workspaceId?: string;
  sourceId?: string;
  requestId?: string;
  question?: string;
  meetingTitle?: string;
  meetingContext?: MentionSearchContext;
  readOnly: boolean;
  authorize: () => Promise<boolean>;
  reveal?: (tab: 'summary' | 'notes') => void;
}

export function MeetingSkillActions({
  skill, reply, editor, meetingBlockId, readOnly, authorize, reveal, workspaceId, sourceId, requestId, question,
  meetingTitle, meetingContext,
}: Props) {
  const { t } = useTranslation();
  const chatPending = useContext(MeetingChatPendingContext);
  const [session] = useState(captureTokenSession);
  // Each turn is keyed by request ID. Keep its form and any pending or retryable
  // save mounted when another question becomes the newest turn.
  const [initialQuestion] = useState(question);
  const [draft, setDraft] = useState('');
  const [created, setCreated] = useState<CreatedFollowUp>();
  const apply = useRef<ReturnType<typeof reviewMeetingEdit>>();
  const [status, setStatus] = useState<'review' | 'checking' | 'saved' | 'failed'>();
  const blocked = useRef(readOnly);
  const review = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== 'review') return;
    // TextareaAutosize measures in the next frame. Include the action row when
    // scrolling the draft into a long chat, after that measurement.
    const frame = requestAnimationFrame(() => review.current?.scrollIntoView?.({ block: 'nearest' }));

    return () => cancelAnimationFrame(frame);
  }, [status]);

  useLayoutEffect(() => {
    blocked.current = readOnly;
    if (readOnly) setStatus(undefined);
    return () => {
      blocked.current = true;
      apply.current = undefined;
    };
  }, [readOnly]);

  if (readOnly || !reply.sources.length || !reply.complete || skill === 'recap' || skill === 'custom') return null;
  const tasks = skill === 'tasks';
  const canSave = tasks && !!workspaceId && !!sourceId && !!requestId &&
    reply.sources.some(isTaskCitation);
  const action = t(tasks ? 'document.aiMeeting.skills.addTasks' : 'document.aiMeeting.skills.replace');

  if (created && workspaceId) {
    return (
      <div role='status' className='flex flex-wrap items-center gap-2 text-sm text-text-secondary'>
        {t(created.document ? 'document.aiMeeting.databaseTasks.documentSuccess' : 'document.aiMeeting.databaseTasks.success')}
        <Button size='sm' variant='outline' asChild>
          <a href={`/app/${encodeURIComponent(workspaceId)}/${encodeURIComponent(created.viewId)}`} target='_blank' rel='noopener noreferrer'>
            {t(created.document ? 'document.aiMeeting.databaseTasks.openDocument' : 'document.aiMeeting.databaseTasks.open')}
          </a>
        </Button>
      </div>
    );
  }

  if (status === 'saved') {
    return <p role='status' className='text-sm text-text-secondary'>{t(tasks ? 'document.aiMeeting.skills.added' : 'document.aiMeeting.skills.updated')}</p>;
  }

  async function confirm() {
    const edit = apply.current;

    if (!edit || blocked.current || chatPending) return;
    setStatus('checking');
    try {
      const allowed = await authorize();

      // A changed role or a dismissed chat cancels this confirmation, even if reopened.
      if (apply.current !== edit || blocked.current) return;
      // A suspended chat cancels the source check. Keep the edit for a new confirmation.
      if (!allowed) {
        setStatus('review');
        return;
      }

      apply.current = undefined;
      if (isTokenSessionCurrent(session) && edit(draft)) {
        setStatus('saved');
        reveal?.(tasks ? 'notes' : 'summary');
        return;
      }
    } catch {
      // The source or editor may have disappeared while checking permissions.
    }

    if (!blocked.current) setStatus('failed');
  }

  if (status === 'review' || status === 'checking') {
    return (
      <div ref={review} className='space-y-2 rounded-400 border border-border-primary p-3'>
        <p className='text-sm text-text-secondary'>
          {t(canSave ? 'document.aiMeeting.databaseTasks.saveWarning' :
            tasks ? 'document.aiMeeting.skills.taskWarning' : 'document.aiMeeting.skills.summaryWarning')}
        </p>
        <TextareaAutosize
          className='w-full'
          autoFocus
          minRows={4}
          maxRows={8}
          maxLength={12000}
          aria-label={action}
          disabled={status === 'checking'}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
        <div className='flex flex-wrap justify-end gap-2'>
          {canSave && status === 'review' && (
            <MeetingDatabaseTasks
              workspaceId={workspaceId}
              sourceId={sourceId}
              meetingBlockId={meetingBlockId}
              requestId={requestId}
              reply={reply}
              draft={draft}
              authorize={authorize}
              onCreated={setCreated}
            />
          )}
          <Button type='button' variant='outline' size='sm' disabled={status === 'checking'}
            onClick={() => { apply.current = undefined; setStatus(undefined); }}>
            {t('button.cancel')}
          </Button>
          <Button type='button' size='sm' disabled={!draft.trim() || chatPending || status === 'checking'} onClick={() => void confirm()}>
            {action}
          </Button>
        </div>
      </div>
    );
  }

  const reviewDraft = (edited?: string) => {
    if (!editor || !meetingBlockId) return;
    apply.current = reviewMeetingEdit(editor, meetingBlockId, skill);
    setDraft(edited ?? draftLines(skill, reply.answer).join('\n'));
    setStatus(apply.current ? 'review' : 'failed');
  };

  // A page has no implicit meeting edit target. A reviewed task may still be
  // published to an explicit destination, including from a recovered exchange.
  const page = meetingBlockId === undefined;

  if (page && (!canSave || !reply.tasks?.length)) return null;

  // Only structured tasks with a verified mapping can skip manual citation selection.
  if (canSave && initialQuestion && !status && reply.tasks?.length && reply.tasks.every((task) =>
    reply.sources.some((source) => isTaskCitation(source) && source.block_id === task.source_block_id)
  )) {
    return (
      <MeetingDatabaseTasks
        workspaceId={workspaceId}
        sourceId={sourceId}
        meetingBlockId={meetingBlockId}
        requestId={requestId}
        reply={reply}
        draft={reply.answer}
        authorize={authorize}
        onCreated={setCreated}
        inline={{ question: initialQuestion, title: meetingTitle ?? '', meetingContext, reviewDraft: page ? undefined : reviewDraft }}
      />
    );
  }

  if (page) {
    return canSave ? (
      <MeetingDatabaseTasks
        workspaceId={workspaceId}
        sourceId={sourceId}
        requestId={requestId}
        reply={reply}
        draft={reply.answer}
        authorize={authorize}
        onCreated={setCreated}
      />
    ) : null;
  }

  return (
    <div>
      <Button type='button' variant='outline' size='sm' onClick={() => reviewDraft()}>
        {t(tasks ? 'document.aiMeeting.skills.reviewTasks' : 'document.aiMeeting.skills.reviewSummary')}
      </Button>
      {status === 'failed' && <p role='alert' className='text-sm text-text-error'>{t('document.aiMeeting.skills.applyError')}</p>}
    </div>
  );
}
