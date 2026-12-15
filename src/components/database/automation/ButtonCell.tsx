import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { useDatabase, useDatabaseContextOptional } from '@/application/database-yjs';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { FieldType } from '@/application/database-yjs/database.type';
import { type YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { configuredServerUrl } from '@/utils/server-info';

import { AutomationDialogContent } from './AutomationDialogContent';
import { pendingButtonSubmission, type ButtonSubmission } from './buttonSubmission';
import { type Capabilities } from './model';
import { useEditorCapabilities } from './useAutomationCapabilities';

const ButtonControl = lazy(() => import('./ButtonControl').then((mod) => ({ default: mod.ButtonControl })));

export function ButtonCell({ rowId, fieldId, field }: { rowId: string; fieldId: string; field: YDatabaseField }) {
  const { t } = useTranslation();
  const { caps, waiting } = useEditorCapabilities();
  const db = useDatabase();
  const context = useDatabaseContextOptional();
  const user = useCurrentUserOptional();
  const configuredLabel = getTypeOptions(field, FieldType.Button)?.get('label');
  const label =
    (typeof configuredLabel === 'string' && configuredLabel.trim()) ||
    field.get(YjsDatabaseKey.name) ||
    t('databaseAutomation.run');
  const database = db?.get(YjsDatabaseKey.id);
  const workspace = context?.workspaceId;

  if (
    !caps.enabled ||
    !caps.triggers.includes('button') ||
    !user?.uuid ||
    !workspace ||
    !database ||
    context?.dataSource?.type === 'history'
  )
    return <span className='truncate'>{label}</span>;
  const scope = JSON.stringify([configuredServerUrl(), user.uuid, workspace, database, rowId, fieldId]);

  return <ActiveButtonCell key={scope} {...{ scope, workspace, database, rowId, fieldId, caps, label, waiting }} />;
}

function ActiveButtonCell({
  scope,
  workspace,
  database,
  rowId,
  fieldId,
  caps,
  label,
  waiting,
}: {
  scope: string;
  workspace: string;
  database: string;
  rowId: string;
  fieldId: string;
  caps: Capabilities;
  label: string;
  waiting: boolean;
}) {
  const { t } = useTranslation();
  const [gesture, setGesture] = useState<{ id: string; pending?: ButtonSubmission }>();
  const active = useRef(false);
  const open = gesture !== undefined;
  const dismiss = useCallback(() => {
    active.current = false;
    setGesture(undefined);
  }, []);

  if (waiting && !open) return <span className='truncate'>{label}</span>;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <DialogTrigger asChild>
        <Button
          className='automation-focus'
          size='sm'
          variant='outline'
          type='button'
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            if (active.current) return;
            active.current = true;
            // Capture the outstanding run at click time, before the lazy dialog loads.
            const pending = pendingButtonSubmission(scope);

            setGesture({ id: pending?.request.request_id ?? uuid(), pending });
          }}
        >
          {label}
        </Button>
      </DialogTrigger>
      <AutomationDialogContent onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription className='sr-only'>{t('databaseAutomation.buttonTooltip')}</DialogDescription>
        </DialogHeader>
        {open && (
          <Suspense fallback={<p role='status'>{t('databaseAutomation.loading')}</p>}>
            <fieldset className='min-w-0' disabled={waiting}>
              {waiting && <p role='status'>{t('databaseAutomation.loadError')}</p>}
              <ButtonControl
                initialClickId={gesture.id}
                initialSubmission={gesture.pending}
                cellKey={scope}
                onNavigated={dismiss}
                {...{ workspace, database, row: rowId, field: fieldId, caps }}
              />
            </fieldset>
          </Suspense>
        )}
      </AutomationDialogContent>
    </Dialog>
  );
}
