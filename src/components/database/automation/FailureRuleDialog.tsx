import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext, useSearchParams } from 'react-router-dom';

import {
  useDatabase,
  useDatabaseContext,
  useDatabaseFields,
  useDatabaseView,
  usePropertiesSelector,
} from '@/application/database-yjs';
import { resolveUserAttributionUid } from '@/application/database-yjs/attribution';
import { DatabaseRule, ruleApi } from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Dialog, DialogHeader, DialogTitle } from '@/components/ui/dialog';

import { AutomationDialogContent } from './AutomationDialogContent';
import { failureRuleFromSearch, FailureRule } from './failure-link';
import { copyViewFilters } from './model';
import { isRuleGone } from './rule-failure';
import { useEditorCapabilities } from './useAutomationCapabilities';

import type { Capabilities } from './model';

const RuleForm = lazy(() => import('./AutomationEditor').then((module) => ({ default: module.RuleForm })));

export function FailureRuleDialog() {
  const routed = useInRouterContext();

  return routed ? <RoutedFailureRule /> : null;
}

function RoutedFailureRule() {
  const [search, setSearch] = useSearchParams();
  const target = failureRuleFromSearch(search);

  if (!target) return null;
  const close = () =>
    setSearch(
      (current) => {
        const next = new URLSearchParams(current);

        for (const key of ['automationDatabase', 'automationId', 'automationRow']) next.delete(key);
        return next;
      },
      { replace: true }
    );

  return <CurrentDatabaseFailure target={target} close={close} />;
}

function CurrentDatabaseFailure({ target, close }: { target: FailureRule; close: () => void }) {
  const { workspaceId, dataSource } = useDatabaseContext();
  const database = useDatabase()?.get(YjsDatabaseKey.id);
  const { caps, waiting } = useEditorCapabilities();

  if (
    !workspaceId ||
    database !== target.database ||
    !caps.enabled ||
    (target.row && !caps.rowScoped) ||
    dataSource?.type === 'history'
  )
    return null;
  return (
    <EditableFailure
      key={[workspaceId, database, target.rule, target.row].join('/')}
      workspace={workspaceId}
      target={target}
      caps={caps}
      waiting={waiting}
      close={close}
    />
  );
}

function EditableFailure({
  workspace,
  target,
  caps,
  waiting,
  close,
}: {
  workspace: string;
  target: FailureRule;
  caps: Capabilities;
  waiting: boolean;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { properties } = usePropertiesSelector(false);
  const view = useDatabaseView();
  const schema = useDatabaseFields();
  const viewerUid = resolveUserAttributionUid(useCurrentUserOptional()) || undefined;
  const saving = useRef(false);
  const [rule, setRule] = useState<DatabaseRule | 'ruleGone' | 'loadError'>();
  const { database, rule: id, row } = target;

  useEffect(() => {
    const cancel = new AbortController();

    void ruleApi.get(workspace, database, id, cancel.signal, row).then(
      (value) => {
        if (!cancel.signal.aborted) setRule(value);
      },
      (error) => {
        if (!cancel.signal.aborted) setRule(isRuleGone(error) ? 'ruleGone' : 'loadError');
      }
    );
    return () => cancel.abort();
  }, [workspace, database, id, row]);

  const loading = <p role='status'>{t('databaseAutomation.loading')}</p>;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving.current) close();
      }}
    >
      <AutomationDialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('databaseAutomation.title')}</DialogTitle>
        </DialogHeader>
        {typeof rule === 'string' ? (
          <p role='alert' className='text-text-error'>
            {t(`databaseAutomation.${rule}`)}
          </p>
        ) : !rule ? (
          loading
        ) : (
          <Suspense fallback={loading}>
            <fieldset className='min-w-0' disabled={waiting}>
              {waiting && <p role='status'>{t('databaseAutomation.loadError')}</p>}
              <RuleForm
                workspace={workspace}
                database={database}
                id={id}
                rowScope={row}
                viewerUid={viewerUid}
                base={rule}
                fields={properties}
                caps={caps}
                copyFilters={() => copyViewFilters(view?.get(YjsDatabaseKey.filters), schema)}
                onSaving={(busy) => {
                  saving.current = busy;
                }}
                back={close}
                saved={close}
              />
            </fieldset>
          </Suspense>
        )}
      </AutomationDialogContent>
    </Dialog>
  );
}
