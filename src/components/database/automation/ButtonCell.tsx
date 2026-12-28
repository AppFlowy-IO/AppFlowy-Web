import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { useDatabase, useDatabaseContextOptional } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { isLocalDraft } from '@/application/database-yjs/template/draft-database';
import { type YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { configuredServerUrl } from '@/utils/server-info';

import { AutomationDialogContent } from './AutomationDialogContent';
import { AutomationTooltip } from './AutomationTooltip';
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
    context?.dataSource?.type === 'history' ||
    (context && isLocalDraft(context))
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
  const [focused, setFocused] = useState(false);
  const active = useRef(false);
  const saving = useRef(false);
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
        if (!next && !saving.current) dismiss();
      }}
    >
      <DialogTrigger asChild>
        <Button
          className='automation-focus min-w-0 max-w-full shrink'
          size='sm'
          variant='outline'
          type='button'
          onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
          onBlur={() => setFocused(false)}
          onPointerDown={() => setFocused(false)}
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
          <AutomationTooltip label={label} active={focused && !open}>
            <span className='truncate'>{label}</span>
          </AutomationTooltip>
        </Button>
      </DialogTrigger>
      <AutomationDialogContent onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <ButtonDialogTitle label={label} />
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
                onSaving={(pending) => {
                  saving.current = pending;
                }}
                {...{ workspace, database, row: rowId, field: fieldId, caps }}
              />
            </fieldset>
          </Suspense>
        )}
      </AutomationDialogContent>
    </Dialog>
  );
}

// Keep short titles out of the tab order. Only the open dialog observes its title.
function ButtonDialogTitle({ label }: { label: string }) {
  const title = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const el = title.current;

    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight));

    observer.observe(el);
    return () => observer.disconnect();
  }, [label]);

  return (
    <DialogTitle>
      <AutomationTooltip label={clipped ? label : ''}>
        <span ref={title} className='automation-focus line-clamp-2' tabIndex={clipped ? 0 : undefined}>
          {label}
        </span>
      </AutomationTooltip>
    </DialogTitle>
  );
}
