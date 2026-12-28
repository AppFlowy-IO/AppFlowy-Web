import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { useDatabaseContextOptional, useDatabaseSelector } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { isLocalDraft } from '@/application/database-yjs/template/draft-database';
import { type YDatabase, type YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { configuredServerUrl } from '@/utils/server-info';

import { AutomationDialogContent } from './AutomationDialogContent';
import { AutomationTooltip } from './AutomationTooltip';
import { pendingButtonSubmission, type ButtonSubmission } from './buttonSubmission';
import { useEditorCapabilities } from './useAutomationCapabilities';

const ButtonControl = lazy(() => import('./ButtonControl').then((mod) => ({ default: mod.ButtonControl })));

/** After this time, a click is not the second one of a double click any more. */
const DOUBLE_CLICK_MS = 500;

type Target = { scope: string; workspace: string; database: string; row: string; field: string };

/** One press of a Button. Its run goes on when the cell goes away. */
type Press = Target & { label: string; button: HTMLButtonElement; id: string; pending?: ButtonSubmission };

type ShowDialog = (render: (close: () => void) => ReactNode) => void;

const DialogHostContext = createContext<ShowDialog | undefined>(undefined);

/** Shows a dialog that stays when the cell or menu that asked for it goes away. */
export const useDialogHost = () => useContext(DialogHostContext);

// Outside the hook, so that a cell is drawn again only when the ID changes.
const databaseId = (database: YDatabase | undefined) => database?.get(YjsDatabaseKey.id);

/** What a press in this cell runs, as long as the server can run it for the current account. */
function useButtonTarget(row: string, field: string) {
  const { caps, waiting } = useEditorCapabilities();
  const database = useDatabaseSelector(databaseId);
  const workspace = useDatabaseContextOptional()?.workspaceId;
  const user = useCurrentUserOptional()?.uuid;
  const target: Target | undefined =
    caps.enabled && caps.triggers.includes('button') && user && workspace && database
      ? {
          scope: JSON.stringify([configuredServerUrl(), user, workspace, database, row, field]),
          workspace,
          database,
          row,
          field,
        }
      : undefined;

  return { caps, waiting, target };
}

export function ButtonCell({ rowId, fieldId, field }: { rowId: string; fieldId: string; field: YDatabaseField }) {
  const { t } = useTranslation();
  const showDialog = useDialogHost();
  const { waiting, target } = useButtonTarget(rowId, fieldId);
  const context = useDatabaseContextOptional();
  const [focused, setFocused] = useState(false);
  const configuredLabel = getTypeOptions(field, FieldType.Button)?.get('label');
  const label =
    (typeof configuredLabel === 'string' && configuredLabel.trim()) ||
    field.get(YjsDatabaseKey.name) ||
    t('databaseAutomation.run');

  if (
    !showDialog ||
    !target ||
    waiting ||
    // Not `readOnly`: a click also works on a locked page and on a phone.
    context?.canWrite === false ||
    context?.dataSource?.type === 'history' ||
    (context && isLocalDraft(context))
  )
    return <span className='truncate'>{label}</span>;

  return (
    <Button
      className='automation-focus min-w-0 max-w-full shrink'
      size='sm'
      variant='outline'
      type='button'
      aria-haspopup='dialog'
      onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
      onPointerDown={() => setFocused(false)}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        // Capture the outstanding run at click time, before the lazy dialog loads.
        const pending = pendingButtonSubmission(target.scope);
        const id = pending?.request.request_id ?? uuid();
        const press = { ...target, label, button: e.currentTarget, id, pending };

        showDialog((close) => <ButtonDialog press={press} close={close} />);
      }}
    >
      <AutomationTooltip label={label} active={focused}>
        <span className='truncate'>{label}</span>
      </AutomationTooltip>
    </Button>
  );
}

/**
 * Draws the dialogs of Buttons above the rows and headers. A run can move its row to another place or out of the view,
 * and the person must still see the result. Headers lose their menus as soon as the page is read-only.
 */
export function ButtonDialogHost({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<{ render: Parameters<ShowDialog>[0] }>();
  // A second press does not replace the first one, whose run may be on its way.
  const show = useCallback<ShowDialog>((render) => setDialog((current) => current ?? { render }), []);
  const close = useCallback(() => setDialog(undefined), []);

  useEffect(() => {
    // Back and Forward can lead to another row or view of the same database.
    window.addEventListener('popstate', close);
    return () => window.removeEventListener('popstate', close);
  }, [close]);

  return (
    <DialogHostContext.Provider value={show}>
      {children}
      {dialog?.render(close)}
    </DialogHostContext.Provider>
  );
}

function ButtonDialog({ press, close }: { press: Press; close: () => void }) {
  const { t } = useTranslation();
  const { workspace, database, row, field, label } = press;
  const { caps, waiting, target } = useButtonTarget(row, field);
  const saving = useRef(false);
  const [clickable, setClickable] = useState(false);
  // The dialog ends with the account, the workspace or the database that it was opened for.
  const ended = target?.scope !== press.scope;

  useEffect(() => {
    if (ended) close();
  }, [ended, close]);

  useEffect(() => {
    // After a double click on the Button, the second click must not close or answer the dialog.
    const timer = window.setTimeout(() => setClickable(true), DOUBLE_CLICK_MS);

    return () => window.clearTimeout(timer);
  }, []);

  if (ended) return null;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving.current) close();
      }}
    >
      <AutomationDialogContent
        style={clickable ? undefined : { pointerEvents: 'none' }}
        onPointerDownOutside={(event) => {
          if (!clickable) event.preventDefault();
        }}
        onCloseAutoFocus={() => press.button.focus()}
      >
        <DialogHeader>
          <ButtonDialogTitle label={label} />
          <DialogDescription className='sr-only'>{t('databaseAutomation.buttonTooltip')}</DialogDescription>
        </DialogHeader>
        <Suspense fallback={<p role='status'>{t('databaseAutomation.loading')}</p>}>
          <fieldset className='min-w-0' disabled={waiting}>
            {waiting && <p role='status'>{t('databaseAutomation.loadError')}</p>}
            <ButtonControl
              initialClickId={press.id}
              initialSubmission={press.pending}
              cellKey={press.scope}
              onNavigated={close}
              onSaving={(pending) => {
                saving.current = pending;
              }}
              {...{ workspace, database, row, field, caps }}
            />
          </fieldset>
        </Suspense>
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
