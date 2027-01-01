import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingDatabasePolicy, MeetingDestination } from '@/application/integrations/meeting-settings';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { focus } from '@/components/database/components/template/TemplateChoices';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

import { MeetingDestinationPicker } from './MeetingDestinationPicker';

type Database = Extract<MeetingDestination, { kind: 'database' }>;

export function useWorkspaceMeetingDatabase(workspaceId: string, policy?: MeetingDatabasePolicy): Database | undefined {
  const { t } = useTranslation();
  const { databases } = useWorkspaceDatabases(workspaceId, policy?.mode === 'database');

  if (policy?.mode !== 'database') return;
  const views = databases.find((db) => db.database_id === policy.database_id)?.views;
  const tab = views?.find((view) => view.view_id === policy.view_id);
  const parent = views?.find((view) => view.view_id === tab?.parent_view_id);

  return {
    kind: 'database',
    id: policy.view_id,
    databaseId: policy.database_id,
    name: parent?.name || tab?.name || t('settings.meetingNotes.workspaceDatabase'),
  };
}

interface Props {
  database?: Database;
  required: boolean;
  owner: boolean;
  disabled: boolean;
  container: HTMLElement | null;
  onSave: (policy: MeetingDatabasePolicy) => void;
}

export function WorkspaceMeetingSettings({ database, required, owner, disabled, container, onSave }: Props) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Database>();
  const [requiring, setRequiring] = useState(false);
  const save = (target: Database, require: boolean) => {
    onSave({ mode: 'database', view_id: target.id, database_id: target.databaseId, required_for_all: require });
  };

  return (
    <div className='flex flex-col gap-5'>
      <div className='flex flex-wrap items-center gap-3'>
        <DatabaseIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
        <div className='min-w-48 flex-1'>
          <h3 className='font-medium'>{t('settings.meetingNotes.workspaceDatabase')}</h3>
          <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.workspaceHint')}</p>
        </div>
        {owner ? (
          <MeetingDestinationPicker
            value={database}
            label={t('settings.meetingNotes.workspaceDatabase')}
            disabled={disabled}
            container={container}
            onChange={(value) => {
              if (value?.kind !== 'database' || (value.id === database?.id && value.databaseId === database.databaseId))
                return;
              setRequiring(false);
              setPending(value);
            }}
          />
        ) : (
          <span className='max-w-full break-words'>{database?.name || t('settings.meetingNotes.noDefault')}</span>
        )}
      </div>
      {database && owner && (
        <>
          <div className='flex items-center gap-3'>
            <LockIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
            <div className='min-w-0 flex-1'>
              <label htmlFor='meeting-required' className='font-medium'>
                {t('settings.meetingNotes.require')}
              </label>
              <p id='meeting-required-hint' className='mt-1 text-xs text-text-secondary'>
                {t('settings.meetingNotes.requireHint')}
              </p>
            </div>
            <Switch
              id='meeting-required'
              aria-describedby='meeting-required-hint'
              checked={required}
              disabled={disabled}
              onCheckedChange={(checked) => {
                if (!checked) return save(database, false);
                setRequiring(true);
                setPending(database);
              }}
            />
          </div>
          <div className='flex justify-end'>
            <Button className={focus} variant='ghost' disabled={disabled} onClick={() => onSave({ mode: 'disabled' })}>
              {t('settings.meetingNotes.clearDefault')}
            </Button>
          </div>
        </>
      )}
      {!owner && required && <p role='status'>{t('settings.meetingNotes.requiredDestination')}</p>}
      <AlertDialog open={owner && !!pending} onOpenChange={(open) => !open && setPending(undefined)}>
        <AlertDialogContent container={container} showCloseButton closeLabel={t('button.close')}>
          <AlertDialogTitle className='break-words pr-8'>
            {requiring
              ? t('settings.meetingNotes.require')
              : t('settings.meetingNotes.confirm', { name: pending?.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('settings.meetingNotes.confirmHint')}</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel className={focus}>{t('button.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={focus}
              disabled={disabled}
              onClick={() => pending && save(pending, requiring || required)}
            >
              {t('settings.meetingNotes.setDefault')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
