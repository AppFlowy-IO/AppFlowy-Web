import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingChatAnswer } from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { TemplateChoiceField, TemplateSelect } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { formatTimestamp } from './ai-meeting.utils';
import { reviewedTasks, suggestedMember, type TaskLine, taskLines } from './meeting-task-review';
import { TaskDatabasePicker } from './TaskDatabasePicker';
import { TaskParentPicker } from './TaskParentPicker';

import type { TaskDestination, TaskOptions, TaskTarget } from './meeting-task-publish';

export interface CreatedFollowUp {
  viewId: string;
  document: boolean;
}

interface Props {
  workspaceId: string;
  sourceId: string;
  meetingBlockId: string;
  requestId: string;
  reply: MeetingChatAnswer;
  draft: string;
  authorize: () => Promise<boolean>;
  onCreated: (result: CreatedFollowUp) => void;
}

const NEW = 'new';
const DOCUMENT = 'document';
const key = 'document.aiMeeting.databaseTasks';

// Editing one title must not rebuild every other assignee menu in the review.
const TaskFields = memo(function TaskFields({ line, options, reply, updateLine, disabled, document }: {
  document: boolean;
  line: TaskLine;
  options: TaskOptions;
  reply: MeetingChatAnswer;
  updateLine: (index: number, patch: Partial<TaskLine>) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const update = (patch: Partial<TaskLine>) => updateLine(line.index, patch);
  const suggestion = !document && suggestedMember(line.speaker, options.members);
  const references = reply.sources.map((source, index) => ({
    value: source.block_id,
    label: [
      String(index + 1), t(`document.aiMeeting.tab.${source.meeting_section}` as const),
      source.speaker?.name || (line.sourceBlockId === source.block_id ? line.speaker : undefined),
      formatTimestamp(source.speaker?.start_seconds ?? undefined),
    ].filter(Boolean).join(' · '),
  })).filter((_, i) => reply.sources[i].meeting_section === 'transcript');
  const reference = references.find((item) => item.value === line.sourceBlockId);
  const title = t(`${key}.include`, { number: line.index + 1 });

  return (
    <fieldset disabled={disabled} aria-label={title} className='min-w-0 space-y-2 border-t border-border-primary py-3'>
      <div className='flex flex-wrap items-center justify-between gap-1'>
        <TemplateChoiceField checked={line.included} onChange={(included) => update({ included })} disabled={disabled}>
          {title}
        </TemplateChoiceField>
        {reference && <span className='break-words text-xs text-text-secondary'>{reference.label}</span>}
      </div>
      {!line.included ? <p className='break-words text-sm text-text-secondary'>{line.title}</p> : (
        <>
          <Input
            aria-label={t(`${key}.task`)}
            className='w-full max-sm:h-10 max-sm:text-base'
            aria-invalid={!line.title.trim() || line.title.trim().length > 512}
            maxLength={512}
            value={line.title}
            onChange={(event) => update({ title: event.target.value })}
          />
          <div className='grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2'>
            {!document && (
              <TemplateSelect
                testId={`task-assignee-${line.index}`}
                label={t(`${key}.assignee`)}
                disabled={disabled}
                value={line.assigneeId ?? ''}
                choices={[
                  { value: '', label: t(`${key}.unassigned`) },
                  ...options.members.map(({ id, name, email }) => ({
                    value: id, label: email && email !== name ? `${name} · ${email}` : name,
                  })),
                ]}
                wrapChoices
                onChange={(assigneeId) => update({ assigneeId })}
              />
            )}
            <Label className='flex-col items-stretch gap-1 font-normal text-text-secondary'>
              {t(`${key}.due`)}
              <Input type='date' className='w-full max-sm:h-10 max-sm:text-base' value={line.dueDate ?? ''}
                onChange={(event) => update({ dueDate: event.target.value })} />
            </Label>
          </div>
          {suggestion && !line.assigneeId && (
            <Button type='button' variant='ghost' size='sm' disabled={disabled} className='h-auto max-w-full whitespace-normal break-words'
              onClick={() => update({ assigneeId: suggestion.id })}>
              {t(`${key}.assign`, { name: suggestion.name })}
            </Button>
          )}
          {reply.sources.length > 1 && line.chooseSource && (
            <TemplateSelect
              label={t(`${key}.source`)}
              testId={`task-source-${line.index}`}
              value={line.sourceBlockId}
              disabled={disabled}
              choices={[{ value: '', label: t(`${key}.chooseSource`) }, ...references]}
              onChange={(sourceBlockId) => update({ sourceBlockId })}
            />
          )}
        </>
      )}
    </fieldset>
  );
});

function useValidatedTarget(workspaceId: string, databaseId: string) {
  const [result, setResult] = useState<{ id: string; valid: boolean }>();

  useEffect(() => {
    setResult(undefined);
    if (!databaseId) return;
    const abort = new AbortController();
    const finish = (valid: boolean) => {
      if (!abort.signal.aborted) setResult({ id: databaseId, valid });
    };

    void import('./meeting-task-publish')
      .then(({ validateTaskTarget }) => validateTaskTarget(workspaceId, databaseId, abort.signal))
      .then(() => finish(true), () => finish(false));

    return () => abort.abort();
  }, [workspaceId, databaseId]);

  return result?.id === databaseId ? result.valid : undefined;
}

function TaskForm({ scope, options, onBusy }: {
  scope: Props;
  options: TaskOptions;
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const { workspaceId, sourceId, meetingBlockId, requestId, authorize, onCreated, reply } = scope;
  const [session] = useState(captureTokenSession);
  const [lines, setLines] = useState(() => taskLines(reply, scope.draft));
  const updateLine = useCallback((index: number, patch: Partial<TaskLine>) => {
    setLines((current) => current.map((line) => line.index === index ? { ...line, ...patch } : line));
  }, []);
  const [target, setTarget] = useState('');
  const [path, setPath] = useState<TaskTarget[]>([]);
  const parentId = path[path.length - 1]?.id;
  const [databaseName, setDatabaseName] = useState<string>(() => t(`${key}.defaultName`));
  const [documentName, setDocumentName] = useState<string>(() => t(`${key}.defaultDocumentName`));
  const isDocument = target === DOCUMENT;
  const createsPage = target === NEW || isDocument;
  const name = isDocument ? documentName : databaseName;
  const [phase, setPhase] = useState<'edit' | 'busy' | 'failed' | 'access'>('edit');
  const publishing = useRef<AbortController>();
  const existing = createsPage ? '' : target;
  const validTarget = useValidatedTarget(workspaceId, existing);
  const tasks = reviewedTasks(lines, isDocument ? 'document' : 'database');
  const ready = createsPage ? !!parentId && !!name.trim() : validTarget;
  const busy = phase === 'busy';
  const locked = busy || phase === 'failed';
  const choices = [
    { value: '', label: t(`${key}.choose`) },
    ...(options.parents.length ? [
      { value: NEW, label: t(`${key}.create`) },
      { value: DOCUMENT, label: t(`${key}.document`) },
    ] : []),
    ...options.databases.map((database) => ({ value: database.id, label: database.name })),
  ];

  // Dismissal, permission loss and switching meetings must also stop deferred submissions.
  useLayoutEffect(() => () => publishing.current?.abort(), []);

  async function submit() {
    if (!tasks || !ready || publishing.current) return;
    const abort = new AbortController();

    publishing.current = abort;
    setPhase('busy');
    onBusy(true);
    let attempted = phase === 'failed';

    try {
      const allowed = isTokenSessionCurrent(session) && await authorize();

      if (!allowed || abort.signal.aborted || !isTokenSessionCurrent(session)) {
        if (!abort.signal.aborted) setPhase(attempted ? 'failed' : 'access');
        return;
      }

      const { publishMeetingTasks } = await import('./meeting-task-publish');

      if (abort.signal.aborted) return;
      if (!isTokenSessionCurrent(session)) {
        setPhase('access');
        return;
      }

      const destination: TaskDestination = createsPage
        ? { kind: isDocument ? 'document' : 'new', parentId, name: name.trim() }
        : { kind: 'existing', databaseId: target };

      attempted = true;
      const result = await publishMeetingTasks({
        workspaceId, sourceId, meetingBlockId, requestId, destination, tasks, sources: reply.sources,
      }, abort.signal);

      if (abort.signal.aborted) return;
      if (isTokenSessionCurrent(session)) onCreated({ viewId: result.viewId, document: isDocument });
      else setPhase('access');
    } catch {
      // A timeout can follow a committed write. Preserve the original task indices and
      // freeze the destination and payload for an idempotent retry of this request.
      if (!abort.signal.aborted) setPhase(attempted ? 'failed' : 'access');
    } finally {
      publishing.current = undefined;
      if (!abort.signal.aborted) onBusy(false);
    }
  }

  return (
    <>
      <div className='min-h-0 space-y-3 overflow-y-auto overscroll-contain px-1'>
        <TaskDatabasePicker choices={choices} disabled={locked} value={target} onChange={setTarget} />
        {createsPage ? (
          <>
            {isDocument && <p className='text-xs text-text-secondary'>{t(`${key}.documentHint`)}</p>}
            <TaskParentPicker
              workspaceId={workspaceId}
              spaces={options.parents}
              path={path}
              onChange={setPath}
              disabled={locked}
            />
            <Label className='flex-col items-stretch gap-1 font-normal text-text-secondary'>
              {t(isDocument ? `${key}.documentName` : `${key}.name`)}
              <Input
                className='w-full max-sm:h-10 max-sm:text-base'
                value={name}
                maxLength={100}
                disabled={locked}
                onChange={(event) => (isDocument ? setDocumentName : setDatabaseName)(event.target.value)}
              />
            </Label>
          </>
        ) : existing && validTarget === false ? (
          <p role='alert' className='text-xs text-text-error'>{t(`${key}.invalidTarget`)}</p>
        ) : (
          <p className='text-xs text-text-secondary'>
            {t(existing && validTarget === undefined ? `${key}.checking` : `${key}.compatible`)}
          </p>
        )}
        {lines.map((line) => (
          <TaskFields
            key={line.index}
            line={line}
            document={isDocument}
            reply={reply}
            options={options}
            disabled={locked}
            updateLine={updateLine}
          />
        ))}
      </div>
      {!tasks && <p role='status' className='text-xs text-text-secondary'>{t(isDocument ? `${key}.documentLimit` : `${key}.limit`)}</p>}
      {(phase === 'failed' || phase === 'access') && (
        <p role='alert' className='pt-2 text-sm text-text-error'>{t(phase === 'failed' ? `${key}.failed` : `${key}.access`)}</p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type='button' variant='outline' disabled={busy}>
            {t('button.cancel')}
          </Button>
        </DialogClose>
        <Button type='button' loading={busy} disabled={!ready || !tasks} onClick={() => void submit()}>
          {t(busy ? `${key}.publishing` : phase === 'failed' ? `${key}.retry` :
            isDocument ? `${key}.createDocument` : `${key}.createTasks`)}
        </Button>
      </DialogFooter>
    </>
  );
}

function TaskDialogContent({ scope, onBusy }: { scope: Props; onBusy: (busy: boolean) => void }) {
  const { t } = useTranslation();
  const [options, setOptions] = useState<TaskOptions>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const abort = new AbortController();

    setFailed(false);
    void import('./meeting-task-publish')
      .then(({ loadTaskOptions }) => loadTaskOptions(scope.workspaceId, abort.signal))
      .then((loaded) => {
        if (!abort.signal.aborted) setOptions(loaded);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });

    return () => abort.abort();
  }, [scope.workspaceId, attempt]);

  if (failed) {
    return (
      <div className='space-y-2'>
        <p role='alert' className='text-sm text-text-error'>{t(`${key}.loadError`)}</p>
        <Button type='button' size='sm' variant='outline' onClick={() => setAttempt((n) => n + 1)}>{t(`${key}.retry`)}</Button>
      </div>
    );
  }

  if (!options) return <p role='status'>{t(`${key}.loading`)}</p>;
  if (!options.parents.length && !options.databases.length) return <p role='status'>{t(`${key}.empty`)}</p>;

  return <TaskForm scope={scope} options={options} onBusy={onBusy} />;
}

export function MeetingDatabaseTasks(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Shared follow-ups require verified transcript evidence, even on pre-structured history.
  if (!props.reply.complete || !props.reply.sources.some((source) => source.meeting_section === 'transcript')) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogTrigger asChild>
        <Button type='button' variant='outline' size='sm' disabled={!props.draft.trim()}>
          {t(`${key}.publish`)}
        </Button>
      </DialogTrigger>
      <DialogContent size='md' className='flex min-w-0 flex-col overflow-hidden' closeLabel={t('button.close')}
        showCloseButton={!busy} onKeyDown={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className='pr-8'>{t(`${key}.publish`)}</DialogTitle>
          <DialogDescription>{t(`${key}.visibility`)}</DialogDescription>
        </DialogHeader>
        <TaskDialogContent scope={props} onBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
