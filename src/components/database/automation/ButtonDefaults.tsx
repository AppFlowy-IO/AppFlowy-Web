import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { readButtonOpenTarget, validButtonText, type ButtonOpenTarget } from '@/application/automation/button';
import { useDatabase, useDatabaseContextOptional, useFieldSelector } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { useUpdateButtonTypeOption } from '@/application/database-yjs/dispatch';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { ruleApi, DatabaseRule } from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Input, type InputProps } from '@/components/ui/input';
import { parseAppFlowyPageLink } from '@/utils/url';

import { databaseName, useDestinationSchema } from './DestinationSchema';
import { ListError, Select } from './Select';
import { useAutomationCapabilities } from './useAutomationCapabilities';
import { useGuest } from './useGuest';

import type { ButtonRuleRequest } from './ButtonRuleDialog';

function ButtonPropertyField({
  label,
  error,
  ...input
}: Pick<InputProps, 'type' | 'value' | 'onChange'> & { label: string; error?: string }) {
  const id = useId();

  return (
    <div className='flex flex-col gap-1'>
      <label>
        {label}
        <Input
          {...input}
          aria-invalid={!!error}
          aria-describedby={error ? id : undefined}
          variant={error ? 'destructive' : 'default'}
        />
      </label>
      {error && (
        <p role='alert' id={id} className='text-xs text-text-error'>
          {error}
        </p>
      )}
    </div>
  );
}

export function ButtonDefaults({
  fieldId,
  onRequestEditor,
}: {
  fieldId: string;
  onRequestEditor?: (request: ButtonRuleRequest) => void;
}) {
  const { t } = useTranslation();
  const caps = useAutomationCapabilities();
  const user = useCurrentUserOptional()?.uuid;
  const db = useDatabase();
  const context = useDatabaseContextOptional();
  const { field } = useFieldSelector(fieldId);
  const update = useUpdateButtonTypeOption(fieldId);
  const workspace = context?.workspaceId;
  const guest = useGuest(workspace);
  const database = db?.get(YjsDatabaseKey.id);
  const available =
    caps.enabled &&
    caps.triggers.includes('button') &&
    !context?.readOnly &&
    context?.canWrite !== false &&
    !context?.dataSource;
  const options = field && getTypeOptions(field, FieldType.Button)?.toJSON();
  const [draftLabel, setLabel] = useState<string>();
  const [draftId, setId] = useState<string>();
  const [draftConfirmation, setConfirmation] = useState<string>();
  const [draftTarget, setDraftTarget] = useState<ButtonOpenTarget | null>();
  const savedLabel = typeof options?.label === 'string' ? options.label : '';
  const savedId = typeof options?.automation_id === 'string' ? options.automation_id : '';
  const savedConfirmation = typeof options?.confirmation === 'string' ? options.confirmation : '';
  const savedTarget = readButtonOpenTarget(options?.open_target);
  const label = draftLabel ?? savedLabel;
  const id = draftId ?? savedId;
  const confirmation = draftConfirmation ?? savedConfirmation;
  const target = draftTarget === undefined ? savedTarget : draftTarget;
  const futureTarget = options?.open_target !== undefined && options?.open_target !== null && !savedTarget;

  function setTarget(value: ButtonOpenTarget | null) {
    setDraftTarget(JSON.stringify(value) === JSON.stringify(savedTarget ?? null) ? undefined : value);
  }

  const [rules, setRules] = useState<DatabaseRule[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!available || !workspace || !database || guest) return;
    const ac = new AbortController();

    setRules(undefined);
    setFailed(false);
    void ruleApi
      .list(workspace, database, ac.signal)
      .then((page) => {
        if (!ac.signal.aborted)
          setRules(page.items.filter((r) => r.trigger.type === 'button' && r.trigger.field_id === fieldId));
      })
      .catch(() => {
        if (!ac.signal.aborted) setFailed(true);
      });
    return () => ac.abort();
  }, [available, workspace, database, fieldId, retry, user, guest]);
  const selectedRule = rules?.find((rule) => rule.id === id);
  const steps = selectedRule
    ? selectedRule.actions.flatMap((action, i) => (action.type === 'create_row' ? [i] : []))
    : [];
  const edited = [draftLabel, draftId, draftConfirmation, draftTarget].some((value) => value !== undefined);
  const canOpenCreated = steps.length > 0 || target?.type === 'created_row';
  // Without the list, a saved destination that nobody changed counts as valid.
  const uncheckedTarget = !rules && draftTarget === undefined;
  const validTarget =
    !target ||
    (!!readButtonOpenTarget(target) &&
      (target.type !== 'created_row' || uncheckedTarget || steps.includes(target.action_index)));

  if (!available) return null;
  const textError = (value: string, max: number) =>
    validButtonText(value, max) ? undefined : t('databaseAutomation.invalidButtonText', { max });
  const labelError = textError(label, 128);
  const confirmationError = textError(confirmation, 256);
  const unlisted = rules ? 'buttonMissingRule' : guest ? 'savedChoice' : failed ? 'loadError' : 'loading';

  return (
    <div
      className='flex w-[min(280px,80vw)] flex-col gap-2 p-2 text-sm [&_input]:w-full [&_select]:min-w-0 [&_select]:max-w-full'
      onKeyDown={(e) => e.stopPropagation()}
    >
      <ButtonPropertyField
        label={t('databaseAutomation.buttonLabel')}
        value={label}
        error={labelError}
        onChange={(e) => setLabel(e.target.value === savedLabel ? undefined : e.target.value)}
      />
      <fieldset className='min-w-0' disabled={!rules}>
        <Select
          label={t('databaseAutomation.buttonDefault')}
          value={id}
          options={[
            ...(id && !selectedRule ? [{ id, name: t(`databaseAutomation.${unlisted}`) }] : []),
            ...(rules || []).map((r) => ({ id: r.id, name: r.name })),
          ]}
          change={([v]) => {
            setId((v || '') === savedId ? undefined : v || '');
            if (target?.type === 'created_row') setTarget(null);
          }}
        />
      </fieldset>
      {onRequestEditor && user && workspace && database && rules && (
        <>
          <p className='text-xs text-text-secondary'>{t('databaseAutomation.buttonDefaultHint')}</p>
          <Button
            className='automation-focus'
            type='button'
            variant='outline'
            disabled={edited || futureTarget}
            onClick={() =>
              onRequestEditor({
                user,
                workspace,
                database,
                fieldId,
                ruleId: selectedRule?.id || uuid(),
                create: !selectedRule,
                previousId: id,
                previousTarget: JSON.stringify(options?.open_target),
              })
            }
          >
            {t(selectedRule ? 'databaseAutomation.editButtonRule' : 'databaseAutomation.createButtonRule')}
          </Button>
          {edited && <p className='text-xs text-text-secondary'>{t('databaseAutomation.buttonSaveFirst')}</p>}
          {!selectedRule && target?.type === 'created_row' && (
            <p className='text-xs text-text-warning-on-fill'>{t('databaseAutomation.buttonTargetReset')}</p>
          )}
        </>
      )}
      {guest && <p className='text-xs text-text-secondary'>{t('databaseAutomation.buttonSettingsGuest')}</p>}
      {failed && <ListError retry={() => setRetry((n) => n + 1)} />}
      {caps.buttonInteractions && (
        <>
          <ButtonPropertyField
            label={t('databaseAutomation.confirmation')}
            value={confirmation}
            error={confirmationError}
            onChange={(e) => setConfirmation(e.target.value === savedConfirmation ? undefined : e.target.value)}
          />
          {futureTarget ? (
            <p>{t('databaseAutomation.targetUnavailable')}</p>
          ) : (
            <>
              <Select
                label={t('databaseAutomation.afterSuccess')}
                value={target?.type || ''}
                options={(['url', 'page', 'created_row'] as const)
                  .filter((id) => id !== 'created_row' || canOpenCreated)
                  .map((id) => ({
                    id,
                    name: t(`databaseAutomation.openKind.${id}`),
                  }))}
                change={([v]) =>
                  setTarget(
                    v === 'page'
                      ? { type: 'page', view_id: '' }
                      : v === 'url'
                      ? { type: 'url', url: '' }
                      : v === 'created_row'
                      ? { type: 'created_row', action_index: -1 }
                      : null
                  )
                }
              />
              {target?.type === 'url' && (
                <ButtonPropertyField
                  label={t('databaseAutomation.openKind.url')}
                  type='url'
                  value={target.url}
                  error={validTarget ? undefined : t('databaseAutomation.invalidButtonUrl')}
                  onChange={(e) => setTarget({ ...target, url: e.target.value })}
                />
              )}
              {target?.type === 'page' && (
                <ButtonPropertyField
                  label={t('databaseAutomation.pageId')}
                  value={target.view_id}
                  error={validTarget ? undefined : t('databaseAutomation.invalidButtonPage')}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    const page = parseAppFlowyPageLink(raw, window.location.hostname, true);

                    setTarget({
                      ...target,
                      view_id:
                        page?.workspaceId === workspace && !page?.rowId
                          ? page?.databaseViewId || page?.viewId || raw
                          : raw,
                    });
                  }}
                />
              )}
              {target?.type === 'created_row' &&
                (selectedRule && workspace && steps.length ? (
                  <CreatedRowStep
                    workspace={workspace}
                    rule={selectedRule}
                    steps={steps}
                    value={target.action_index}
                    error={validTarget ? undefined : t('databaseAutomation.chooseCreatedStep')}
                    change={(action_index) => setTarget({ ...target, action_index })}
                  />
                ) : (
                  !uncheckedTarget && (
                    <p className='text-xs text-text-error'>{t('databaseAutomation.targetUnavailable')}</p>
                  )
                ))}
            </>
          )}
        </>
      )}
      <Button
        className='automation-focus'
        disabled={
          (!rules && !failed && !guest) ||
          !!labelError ||
          (caps.buttonInteractions && (!!confirmationError || !validTarget))
        }
        onClick={() => {
          const updates = {
            ...(draftLabel !== undefined && { label: draftLabel.trim() }),
            ...(draftId !== undefined && { automation_id: draftId }),
            ...(caps.buttonInteractions && {
              ...(draftConfirmation !== undefined && { confirmation: draftConfirmation.trim() }),
              ...(!futureTarget && draftTarget !== undefined && { open_target: draftTarget }),
            }),
          };

          if (Object.keys(updates).length) update(updates);
          setLabel(undefined);
          setId(undefined);
          setConfirmation(undefined);
          setDraftTarget(undefined);
        }}
      >
        {t('databaseAutomation.save')}
      </Button>
    </div>
  );
}

// Fetch destination names only when an author chooses a created-row destination.
function CreatedRowStep({
  workspace,
  rule,
  steps,
  value,
  error,
  change,
}: {
  workspace: string;
  rule: DatabaseRule;
  steps: number[];
  value: number;
  error?: string;
  change: (index: number) => void;
}) {
  const { t } = useTranslation();
  const { dbs, more, loadMore } = useDestinationSchema(workspace);
  const options = steps.map((i) => {
    const action = rule.actions[i];
    const target = dbs.find((db) => db.database_id === action.database_id);
    const name = target?.views.find((v) => v.view_id === action.view_id)?.name || databaseName(target);
    const label = t('databaseAutomation.step', { n: i + 1 });

    return { id: String(i), name: label + ' · ' + (name || t('databaseAutomation.kinds.create_row')) };
  });

  return (
    <>
      <Select
        label={t('databaseAutomation.createdStep')}
        error={error}
        value={steps.includes(value) ? String(value) : ''}
        options={options}
        change={([v]) => change(v ? Number(v) : -1)}
      />
      {more && steps.some((i) => !dbs.some((db) => db.database_id === rule.actions[i].database_id)) && (
        <Button className='automation-focus' type='button' variant='ghost' onClick={loadMore}>
          {t('databaseAutomation.more')}
        </Button>
      )}
    </>
  );
}
