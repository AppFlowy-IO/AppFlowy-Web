import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import type { View } from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';
import { useAppOutline } from '@/components/app/app.hooks';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import { focus } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { getErrorMessage } from '@/utils/errors';

interface Props {
  onClose: () => void;
  onCreated: (destination: Extract<MeetingDestination, { kind: 'database' }>) => void;
}

export function MeetingDatabaseDialog({ onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const { enabled, create, canCreateIn, workspaceId, userId } = useMeetingDatabaseCreation();
  const outline = useAppOutline();
  const [name, setName] = useState(t('meetings.meetingNoteDatabase'));
  const [parentId, setParentId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<Promise<unknown>>();
  const parents = useMemo(() => {
    const choices: { view: View; label: string }[] = [];
    const visit = (views: View[], parent = '') => {
      for (const view of views) {
        if (isDatabaseContainer(view)) continue;
        const label = [parent, view.name || t('menuAppHeader.defaultNewPageName')].filter(Boolean).join(' / ');

        if (canCreateIn(view)) choices.push({ view, label });
        if (view.children?.length) visit(view.children, label);
      }
    };

    visit(outline ?? []);
    return choices;
  }, [canCreateIn, outline, t]);
  const parent = parents.find(({ view }) => view.view_id === parentId)?.view;

  useEffect(() => {
    setPending(false);
    setParentId('');
    setError('');
    return () => {
      request.current = undefined;
    };
  }, [enabled, userId, workspaceId]);

  const submit = async () => {
    if (!parent || !name.trim() || request.current) return;
    const task = create(parent, name);

    request.current = task;
    setPending(true);
    setError('');
    const result = await task.catch((cause: unknown) => {
      if (request.current === task) setError(getErrorMessage(cause, t('settings.meetingNotes.creationFailed')));
    });

    if (request.current !== task) return;
    request.current = undefined;
    setPending(false);
    if (result) {
      onCreated(result);
      onClose();
    }
  };

  return (
    <Dialog open={enabled} onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        size='sm'
        data-testid='meeting-database-dialog'
        showCloseButton={!pending}
        closeLabel={t('button.close')}
      >
        <DialogHeader>
          <DialogTitle>{t('settings.meetingNotes.newDatabase')}</DialogTitle>
          <DialogDescription>{t('settings.meetingNotes.createHint')}</DialogDescription>
        </DialogHeader>
        <form
          className='flex min-w-0 flex-col gap-3'
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void submit();
          }}
        >
          <label className='flex flex-col gap-1 text-sm'>
            {t('settings.meetingNotes.databaseName')}
            <Input
              value={name}
              placeholder={t('settings.meetingNotes.databaseName')}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className='flex flex-col gap-1 text-sm'>
            {t('settings.meetingNotes.createIn')}
            <select
              aria-label={t('settings.meetingNotes.createIn')}
              className='h-8 w-full min-w-0 rounded-300 border border-border-primary bg-surface-primary px-2 text-text-primary focus-visible:border-border-theme-thick focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-theme-thick disabled:bg-fill-content-hover disabled:text-text-tertiary'
              value={parent?.view_id ?? ''}
              disabled={pending}
              onChange={(event) => setParentId(event.target.value)}
            >
              <option value='' disabled>
                {t('settings.meetingNotes.chooseDestination')}
              </option>
              {parents.map(({ view, label }) => (
                <option key={view.view_id} value={view.view_id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p role='alert' className='text-sm text-text-error'>
              {error}
            </p>
          )}
          <DialogFooter className='mt-2'>
            <Button type='button' variant='ghost' className={focus} disabled={pending} onClick={onClose}>
              {t('button.cancel')}
            </Button>
            <Button type='submit' className={focus} disabled={!parent || !name.trim() || pending}>
              {pending ? t('document.creating') : t('button.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
