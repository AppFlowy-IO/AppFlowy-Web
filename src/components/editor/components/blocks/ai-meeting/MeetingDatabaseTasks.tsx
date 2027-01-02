import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { ERROR_CODE } from '@/application/constants';
import { readErrorIdentity, userFriendlyErrorMessage } from '@/application/errors/error-message';
import { type MeetingChatAnswer, meetingOutcome } from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import type { MentionSearchContext } from '@/application/types';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { TemplateChoiceField, TemplateSelect } from '@/components/database/components/template/TemplateChoices';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PortalContainerContext } from '@/components/ui/portal-container';

import { formatTimestamp } from './ai-meeting.utils';
import {
  hasTaskControlCharacters, isTaskCitation, MAX_DATABASE_TASKS, reviewedTasks, suggestedMember, type TaskLine, taskLines, validTaskLabel,
} from './meeting-task-review';
import { planTaskDestination, taskParentPath, type TaskPlan } from './meeting-task-suggestion';
import { TaskDatabasePicker } from './TaskDatabasePicker';
import { TaskParentPicker } from './TaskParentPicker';
import { MeetingChatPendingContext, MeetingTaskDestinationContext } from './useMeetingChat';
import { useMeetingPortalHost } from './useMeetingPortalHost';

import type { TaskDestination, TaskOptions, TaskTarget } from './meeting-task-publish';

export interface CreatedFollowUp {
  viewId: string;
  document: boolean;
}

interface Props {
  workspaceId: string;
  sourceId: string;
  meetingBlockId?: string;
  requestId: string;
  reply: MeetingChatAnswer;
  draft: string;
  inline?: {
    question: string;
    title: string;
    meetingContext?: MentionSearchContext;
    reviewDraft?: (edited?: string) => void;
  };
  authorize: () => Promise<boolean>;
  onCreated: (result: CreatedFollowUp) => void;
}

const NEW = 'new';
const DOCUMENT = 'document';
const key = 'document.aiMeeting.databaseTasks';
const reasonKey = {
  personal: 'personalMatch',
  previous: 'sameChat',
  topic: 'wikiTopic',
  location: 'wikiLocation',
  guidance: 'wikiGuidance',
} as const;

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
  })).filter((_, i) => isTaskCitation(reply.sources[i]));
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
            aria-invalid={!validTaskLabel(line.title, 512)}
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
          {line.chooseSource && (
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

function databaseChoices(databases: TaskTarget[]) {
  const names = new Set<string>();
  const duplicates = new Set<string>();
  const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

  for (const { name } of databases) {
    const key = normalize(name);

    if (names.has(key)) duplicates.add(key);
    names.add(key);
  }

  return databases.map(({ id, name }) => ({
    value: id, label: duplicates.has(normalize(name)) ? name + ' · ' + id.slice(0, 8) : name,
  }));
}

function useFieldOptions({ inline, workspaceId }: Props, options: TaskOptions, enabled: boolean) {
  const [members, setMembers] = useState(inline ? undefined : options.members);
  const [memberError, setMemberError] = useState(false);
  const needsMembers = enabled && !members;

  useEffect(() => {
    if (!needsMembers) return;
    const abort = new AbortController();

    setMemberError(false);
    void import('./meeting-task-publish')
      .then(({ loadTaskMembers }) => loadTaskMembers(workspaceId, abort.signal))
      .then((people) => {
        if (!abort.signal.aborted) setMembers(people);
      })
      .catch(() => {
        if (!abort.signal.aborted) setMemberError(true);
      });

    return () => abort.abort();
  }, [needsMembers, workspaceId]);

  const fieldOptions = useMemo(() => members ? { ...options, members } : options, [members, options]);

  return { fieldOptions, loadingMembers: needsMembers && !memberError, memberError: needsMembers && memberError };
}

function TaskPreview({ lines, options, document, disabled, updateLine }: {
  lines: TaskLine[];
  options: TaskOptions;
  document: boolean;
  disabled: boolean;
  updateLine: (index: number, patch: Partial<TaskLine>) => void;
}) {
  const { t } = useTranslation();
  // Keep every choice visible after the count drops below the save limit.
  const selectable = lines.length > MAX_DATABASE_TASKS;

  return (
    <ul className='space-y-1'>
      {lines.filter((line) => selectable || line.included).map((line) => {
        const member = options.members.find((person) => person.id === line.assigneeId);
        const owner = member?.email || member?.name || t(`${key}.unassigned`);

        return (
          <li key={line.index} className='break-words text-sm'>
            {selectable ? (
              <TemplateChoiceField checked={line.included} disabled={disabled}
                onChange={(included) => updateLine(line.index, { included })}>
                {line.title}
              </TemplateChoiceField>
            ) : line.title}
            {line.included && <span className='block text-xs text-text-secondary'>
              {[!document && owner, line.dueDate].filter(Boolean).join(' · ')}
            </span>}
          </li>
        );
      })}
    </ul>
  );
}

function TaskForm({ scope, options, initial, onBusy }: {
  initial: TaskPlan;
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
  const { inline } = scope;
  const isInline = !!inline;
  const questionId = useId();
  const [target, setTarget] = useState(() =>
    (initial.value === NEW || initial.value === DOCUMENT) && !options.parents.length ? '' : initial.value
  );
  const [declined, setDeclined] = useState(false);
  const [editing, setEditing] = useState(!inline);

  const panel = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<TaskTarget[]>(() => inline && (target === NEW || target === DOCUMENT)
    ? taskParentPath(inline.question, options) : []);
  const parentId = path[path.length - 1]?.id;
  const [databaseName, setDatabaseName] = useState<string>(() => t(`${key}.defaultName`));
  const [documentName, setDocumentName] = useState<string>(() => t(`${key}.defaultDocumentName`));
  const isDocument = target === DOCUMENT;
  const createsPage = target === NEW || isDocument;
  const name = isDocument ? documentName : databaseName;
  const [phase, setPhase] = useState<'edit' | 'busy' | 'failed' | 'access' | { refused: string }>('edit');
  const suspended = useLatest(useContext(PortalContainerContext)?.suspended);
  const publishing = useRef<AbortController>();
  const existing = createsPage ? '' : target;
  // A batch winner already passed the same live checks. Changing destination
  // invalidates this one-time result, even if the reviewer later switches back.
  const [checked, setChecked] = useState(initial.preflighted ? initial.value : '');
  const validated = useValidatedTarget(workspaceId, existing === checked ? '' : existing);
  const validTarget = existing && existing === checked ? true : validated;
  const tasks = reviewedTasks(lines, isDocument ? 'document' : 'database');
  const tooMany = !tasks && lines.filter((line) => line.included).length > MAX_DATABASE_TASKS;
  const limit = !tasks && <p role='status' className='text-xs text-text-secondary'>{t(isDocument ? `${key}.documentLimit` : `${key}.limit`)}</p>;
  const ready = createsPage ? !!parentId && validTaskLabel(name, 100) : validTarget;
  const hasControls = (createsPage && hasTaskControlCharacters(name)) ||
    (!tasks && lines.some((line) => line.included && hasTaskControlCharacters(line.title)));
  const busy = phase === 'busy';
  const chatPending = useContext(MeetingChatPendingContext);
  const lastDestination = useContext(MeetingTaskDestinationContext);
  const locked = busy || phase === 'failed';
  const choices = useMemo(() => [
    { value: '', label: t(`${key}.choose`) },
    ...(options.parents.length ? [
      { value: NEW, label: t(`${key}.create`) },
      { value: DOCUMENT, label: t(`${key}.document`) },
    ] : []),
    ...databaseChoices(options.databases),
  ], [options, t]);

  const suggested = inline && validTarget && target === initial.value && initial.reason;
  const destinationLabel = !inline ? undefined : suggested
    ? t(suggested === 'named' ? `${key}.named` : `${key}.suggested`)
    : !target ? t(`${key}.where`) : undefined;
  const { fieldOptions, loadingMembers, memberError } = useFieldOptions(scope, options, editing && !isDocument);

  useEffect(() => {
    if (isInline && !editing && !declined) panel.current?.parentElement?.scrollIntoView?.({ block: 'nearest' });
  }, [isInline, editing, createsPage, parentId, validTarget, declined]);

  // Dismissal, permission loss and switching meetings must also stop deferred submissions.
  useLayoutEffect(() => () => publishing.current?.abort(), []);

  async function submit() {
    if (!tasks || !ready || declined || chatPending || suspended.current || publishing.current) return;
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
      if (suspended.current || !isTokenSessionCurrent(session)) {
        setPhase(attempted ? 'failed' : 'access');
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
      if (!isTokenSessionCurrent(session)) {
        setPhase('access');
        return;
      }

      if (lastDestination && !isDocument) lastDestination.current = result.databaseId;
      onCreated({ viewId: result.viewId, document: isDocument });
    } catch (error) {
      if (abort.signal.aborted) return;
      const { sourceDomain, code } = readErrorIdentity(error);

      // A validation refusal can be corrected. A previous lost response may
      // still represent a committed write, so keep its retry payload frozen.
      if (attempted && phase !== 'failed' && sourceDomain === 'appflowy.server' && code === ERROR_CODE.INVALID_REQUEST) {
        setPhase({ refused: userFriendlyErrorMessage(error) });
        setEditing(true);
      } else {
        setPhase(attempted ? 'failed' : 'access');
      }
    } finally {
      publishing.current = undefined;
      if (!abort.signal.aborted) onBusy(false);
    }
  }

  if (declined) {
    return (
      <div className='flex flex-wrap items-center gap-2'>
        <Button type='button' size='sm' variant='outline' onClick={() => setDeclined(false)}>
          {t(`${key}.publish`)}
        </Button>
        {inline?.reviewDraft && (
          <Button type='button' size='sm' variant='ghost' onClick={reviewNotes}>
            {t('document.aiMeeting.skills.addTasks')}
          </Button>
        )}
      </div>
    );
  }

  const label = choices.find((item) => item.value === target)?.label;
  const question = !ready || !tasks ? undefined : createsPage
    ? t(isDocument ? `${key}.confirmDocument` : `${key}.confirmNew`, {
      name: name.trim(), parent: path.map((item) => item.name || t('untitled')).join(' / '),
    })
    : t(`${key}.confirmAdd`, { name: label });
  const rationale = suggested && suggested !== 'named' && suggested !== 'suggested' &&
    t(`${key}.${reasonKey[suggested]}`);
  const confirmLabel = inline
    ? t(createsPage ? `${key}.confirmCreate` : `${key}.confirmAction`)
    : t(isDocument ? `${key}.createDocument` : `${key}.createTasks`);
  const confirm = (
    <Button type='button' size={inline ? 'sm' : 'default'} loading={busy}
      aria-describedby={question ? questionId : undefined}
      disabled={!ready || !tasks || loadingMembers || chatPending} onClick={() => void submit()}>
      {busy ? t(`${key}.publishing`) : phase === 'failed' ? t(`${key}.retry`) : confirmLabel}
    </Button>
  );

  function reviewNotes() {
    const changed = lines.some((line) => !line.included || line.title !== reply.tasks?.[line.index]?.title);

    inline?.reviewDraft?.(changed ? lines.filter((line) => line.included).map((line) => line.title).join('\n') : undefined);
  }

  return (
    <>
      <div ref={panel} className={inline ? 'space-y-2' : 'min-h-16 space-y-3 overflow-y-auto overscroll-contain px-1'}>
        <TaskDatabasePicker
          choices={choices} disabled={locked} value={target} label={destinationLabel}
          onChange={(value) => { setChecked(''); setTarget(value); }}
        />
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
                aria-invalid={!validTaskLabel(name, 100)}
                maxLength={100}
                disabled={locked}
                onChange={(event) => (isDocument ? setDocumentName : setDatabaseName)(event.target.value)}
              />
            </Label>
          </>
        ) : existing && validTarget === false ? (
          <p role='alert' className='text-xs text-text-error'>{t(`${key}.invalidTarget`)}</p>
        ) : inline && (!existing || validTarget) ? null : (
          <p className='text-xs text-text-secondary'>
            {t(existing && validTarget === undefined ? `${key}.checking` : `${key}.compatible`)}
          </p>
        )}
        {memberError && <p role='alert' className='text-xs text-text-error'>{t(`${key}.membersFailed`)}</p>}
        {tooMany && limit}
        {loadingMembers ? (
          <p role='status' className='text-xs text-text-secondary'>{t(`${key}.loading`)}</p>
        ) : editing ? lines.map((line) => (
          <TaskFields
            key={line.index}
            line={line}
            document={isDocument}
            reply={reply}
            options={fieldOptions}
            disabled={locked}
            updateLine={updateLine}
          />
        )) : (
          <TaskPreview lines={lines} options={fieldOptions} document={isDocument} disabled={locked} updateLine={updateLine} />
        )}
        {rationale && <p className='text-xs text-text-secondary'>{rationale}</p>}
        {inline && <p className='text-xs text-text-secondary'>{t(meetingBlockId ? `${key}.shared` : `${key}.sharedPage`)}</p>}
        {hasControls ? (
          <p role='alert' className='text-sm text-text-error'>{t(`${key}.controlCharacters`)}</p>
        ) : !tooMany && limit}
        {/* A long destination path must scroll with the fields, leaving room to review them. */}
        {question && (
          <p id={questionId} className='break-words text-sm font-medium' aria-live='polite'>{question}</p>
        )}
      </div>
      {typeof phase === 'object' && <p role='alert' className='pt-2 text-sm text-text-error'>{phase.refused}</p>}
      {(phase === 'failed' || phase === 'access') && (
        <p role='alert' className='pt-2 text-sm text-text-error'>{t(phase === 'failed' ? `${key}.failed` : `${key}.access`)}</p>
      )}
      {inline ? (
        <div className='flex flex-wrap items-center justify-end gap-2'>
          {question ? (
            <Button size='sm' type='button' variant='ghost' disabled={locked} onClick={() => setDeclined(true)}>
              {t(`${key}.decline`)}
            </Button>
          ) : inline.reviewDraft && (
            <Button size='sm' type='button' variant='ghost' disabled={locked} onClick={reviewNotes}>
              {t('document.aiMeeting.skills.addTasks')}
            </Button>
          )}
          <Button size='sm' type='button' variant='outline' disabled={locked} aria-expanded={editing}
            onClick={() => setEditing((current) => !current)}>
            {t(editing ? `${key}.closeEditor` : `${key}.editTasks`)}
          </Button>
          {confirm}
        </div>
      ) : (
        <DialogFooter>
          <DialogClose asChild>
            <Button type='button' variant='outline' disabled={busy}>
              {t('button.cancel')}
            </Button>
          </DialogClose>
          {confirm}
        </DialogFooter>
      )}
    </>
  );
}

function TaskContent({ scope, onBusy }: { scope: Props; onBusy: (busy: boolean) => void }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<{ options: TaskOptions; initial: TaskPlan }>();
  const lastDestination = useContext(MeetingTaskDestinationContext);
  const readOutline = useContext(AppOutlineReaderContext);
  const user = useCurrentUserOptional();
  // Each keyed review captures the request once. Typing, editing or unrelated renders must
  // never re-run discovery or replace a destination the user has already selected.
  const outcome = meetingOutcome(scope.reply);
  const [request] = useState(() => scope.inline && {
    hint: outcome?.kind === 'proposal' && outcome.skill === 'tasks' ? outcome : undefined,
    question: scope.inline.question,
    previous: lastDestination?.current,
    home: {
      sourceId: scope.sourceId,
      userUid: user?.attributionUid === undefined ? user?.uid : user.attributionUid ?? undefined,
      rowId: scope.inline.meetingContext?.row_id,
      databaseId: scope.inline.meetingContext?.database_id,
      databaseViewId: scope.inline.meetingContext?.database_view_id,
      outline: readOutline?.(),
    },
    topic: {
      title: scope.inline.title,
      tasks: scope.reply.tasks?.map((task) => task.title) ?? [],
      sourceId: scope.sourceId,
    },
  });
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'wiki' | 'failed'>('loading');

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;

    setPhase('loading');
    void import('./meeting-task-publish')
      .then(({ loadTaskOptions }) => loadTaskOptions(scope.workspaceId, signal, !request, request?.home))
      .then(async (options) => {
        if (signal.aborted) return;
        const initial = request
          ? await planTaskDestination(scope.workspaceId, options.databases, request, signal, () => setPhase('wiki'),
            options.privatePath?.[options.privatePath.length - 1]?.id)
          : { value: '' };

        if (!signal.aborted) setLoaded({ options, initial });
      })
      .catch(() => {
        if (!signal.aborted) setPhase('failed');
      });

    return () => abort.abort();
  }, [scope.workspaceId, attempt, request]);

  const failed = phase === 'failed';
  const options = loaded?.options;

  if (failed || (options && !options.parents.length && !options.databases.length)) {
    return (
      <div className='space-y-2'>
        <p role={failed ? 'alert' : 'status'} className={failed ? 'text-sm text-text-error' : undefined}>
          {t(failed ? `${key}.loadError` : `${key}.empty`)}
        </p>
        {failed && (
          <Button type='button' size='sm' variant='outline' onClick={() => setAttempt((n) => n + 1)}>
            {t(`${key}.retry`)}
          </Button>
        )}
        {scope.inline?.reviewDraft && (
          <Button type='button' size='sm' variant='ghost' onClick={() => scope.inline?.reviewDraft?.()}>
            {t('document.aiMeeting.skills.addTasks')}
          </Button>
        )}
      </div>
    );
  }

  if (!loaded) {
    return <p role='status'>{t(phase === 'wiki' ? `${key}.wikiChecking` : request ? `${key}.loadingTargets` : `${key}.loading`)}</p>;
  }

  return <TaskForm scope={scope} {...loaded} onBusy={onBusy} />;
}

export function MeetingDatabaseTasks(props: Props) {
  const { t } = useTranslation();
  const { host, attach } = useMeetingPortalHost();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Shared follow-ups require verified task evidence, even on pre-structured history.
  if (!props.reply.complete || !props.reply.sources.some(isTaskCitation)) return null;

  if (props.inline) {
    return (
      <div className='min-w-0 space-y-2 rounded-400 border border-border-primary p-3 text-sm'>
        <TaskContent scope={props} onBusy={setBusy} />
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogTrigger asChild>
        <Button type='button' variant='outline' size='sm' disabled={!props.draft.trim()}>
          {t(`${key}.publish`)}
        </Button>
      </DialogTrigger>
      <DialogContent size='md' className='flex min-w-0 flex-col overflow-y-auto' closeLabel={t('button.close')}
        onInteractOutside={(event) => {
          // The retained form is a React portal inside this dialog's DOM.
          if (event.target instanceof Node && host?.contains(event.target)) event.preventDefault();
        }}
        showCloseButton={!busy} onKeyDown={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className='pr-8'>{t(`${key}.publish`)}</DialogTitle>
          <DialogDescription>{t(props.meetingBlockId ? `${key}.visibility` : `${key}.sharedPage`)}</DialogDescription>
        </DialogHeader>
        <div ref={attach} className='contents' />
      </DialogContent>
      {open && host && createPortal(<TaskContent scope={props} onBusy={setBusy} />, host)}
    </Dialog>
  );
}
