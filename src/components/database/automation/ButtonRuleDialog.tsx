import { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { readButtonOpenTarget } from '@/application/automation/button';
import { useDatabase, useDatabaseContext, usePropertiesSelector } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { useUpdateButtonTypeOption } from '@/application/database-yjs/dispatch';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { DatabaseRule, ruleApi } from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

import { AutomationDialogContent } from './AutomationDialogContent';
import { RuleForm } from './AutomationEditor';
import { isRuleGone } from './rule-failure';
import { useEditorCapabilities } from './useAutomationCapabilities';

export type ButtonRuleRequest = {
  workspace: string;
  database: string;
  user: string;
  fieldId: string;
  ruleId: string;
  create: boolean;
  previousId: string;
  previousTarget?: string;
};

/** The menu of the property unmounts on selection, so the database shows this dialog with the scope it was asked for. */
export default function ButtonRuleDialog({ request, close }: { request: ButtonRuleRequest; close: () => void }) {
  const { t } = useTranslation();
  const { workspace, database, fieldId, ruleId, create, previousId, previousTarget } = request;
  const context = useDatabaseContext();
  const user = useCurrentUserOptional();
  const db = useDatabase();
  const update = useUpdateButtonTypeOption(fieldId);
  const { properties } = usePropertiesSelector(false);
  const { caps, waiting } = useEditorCapabilities();
  const [base, setBase] = useState<DatabaseRule>();
  const [failure, setFailure] = useState<'ruleGone' | 'loadError'>();
  const [retry, setRetry] = useState(0);
  // Dismissing between Cloud accepting the rule and binding it locally would orphan it.
  const saving = useRef(false);
  const [conflict, setConflict] = useState(false);
  const available =
    user?.uuid === request.user &&
    context.workspaceId === workspace &&
    db?.get(YjsDatabaseKey.id) === database &&
    // Not `readOnly`: only people who may write get here, and an open form stays when the page is read-only for a moment.
    !context.dataSource &&
    properties.some((field) => field.id === fieldId && field.type === FieldType.Button) &&
    caps.enabled &&
    caps.triggers.includes('button');

  useEffect(() => {
    if (!available || create) return;
    const ac = new AbortController();

    setBase(undefined);
    setFailure(undefined);
    void ruleApi.get(workspace, database, ruleId, ac.signal).then(
      (rule) => {
        if (ac.signal.aborted) return;
        if (rule.id === ruleId && rule.trigger.type === 'button' && rule.trigger.field_id === fieldId) setBase(rule);
        else setFailure('loadError');
      },
      (error) => {
        if (!ac.signal.aborted) setFailure(isRuleGone(error) ? 'ruleGone' : 'loadError');
      }
    );
    return () => ac.abort();
  }, [available, create, workspace, database, ruleId, fieldId, retry]);

  function saved(removed: boolean) {
    if (create || removed) {
      // The server and the field collab commit separately. Never overwrite
      // another editor's new binding, or replay the create after a local failure.
      const field = db.get(YjsDatabaseKey.fields)?.get(fieldId);
      const options = getTypeOptions(field, FieldType.Button)?.toJSON();

      if (
        Number(field?.get(YjsDatabaseKey.type)) !== FieldType.Button ||
        (options?.automation_id ?? '') !== previousId ||
        JSON.stringify(options?.open_target) !== previousTarget
      ) {
        setConflict(true);
        return;
      }

      try {
        update({
          automation_id: removed ? '' : ruleId,
          ...(readButtonOpenTarget(options?.open_target)?.type === 'created_row' && { open_target: null }),
        });
      } catch {
        setConflict(true);
        return;
      }
    }

    close();
  }

  function dismiss() {
    if (!saving.current) close();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <AutomationDialogContent onBack={dismiss}>
        <DialogHeader>
          <DialogTitle>
            {t(create ? 'databaseAutomation.createButtonRule' : 'databaseAutomation.editButtonRule')}
          </DialogTitle>
          <DialogDescription>{t('databaseAutomation.buttonDefaultHint')}</DialogDescription>
        </DialogHeader>
        {conflict ? (
          <p role='alert' className='text-text-error'>
            {t('databaseAutomation.buttonConflict')}
          </p>
        ) : !available || failure ? (
          <div role='alert' className='text-text-error'>
            {t(`databaseAutomation.${(available && failure) || 'loadError'}`)}
            {available && failure === 'loadError' && (
              <Button variant='ghost' onClick={() => setRetry((n) => n + 1)}>
                {t('databaseAutomation.retry')}
              </Button>
            )}
          </div>
        ) : create || base ? (
          <fieldset disabled={waiting} className='min-w-0'>
            <RuleForm
              {...{ workspace, database, caps, base, saved }}
              id={ruleId}
              fields={properties}
              copyFilters={() => []}
              buttonScope={{ field: fieldId }}
              onSaving={(pending) => {
                saving.current = pending;
              }}
              back={close}
            />
          </fieldset>
        ) : (
          <p role='status'>{t('databaseAutomation.loading')}</p>
        )}
      </AutomationDialogContent>
    </Dialog>
  );
}
