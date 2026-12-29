import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { usePropertiesSelector } from '@/application/database-yjs';
import { connectionName } from '@/application/integrations/types';
import {
  ButtonBinding,
  ButtonConnector,
  ButtonInvocation,
  DatabaseRule,
  ruleApi,
} from '@/application/services/js-services/http/automation-api';
import { listConnections } from '@/application/services/js-services/http/integration-api';
import { isRecordNotFoundError } from '@/application/utils/error-utils';
import { Button } from '@/components/ui/button';

import { RuleForm } from './AutomationEditor';
import { ButtonResult } from './ButtonResult';
import { releaseButtonSubmission, submitButton, type ButtonSubmission } from './buttonSubmission';
import { activeWebhooks } from './destinations';
import { ConnectAccount } from './DestinationSettings';
import { Capabilities } from './model';
import { Item, Select } from './Select';

type Scope = {
  workspace: string;
  database: string;
  row: string;
  field: string;
  caps: Capabilities;
  onNavigated?: () => void;
  onSaving?: (pending: boolean) => void;
  initialClickId?: string;
  initialSubmission?: ButtonSubmission;
  cellKey?: string;
};
type Destinations = Partial<Record<ButtonConnector['kind'], Item[]>>;

async function destinations(workspace: string, binding: ButtonBinding, signal: AbortSignal) {
  const items: Destinations = {};
  const kinds = new Set(binding.connectors.map((c) => c.kind));

  const [connections, endpoints] = await Promise.all([
    kinds.has('gmail') || kinds.has('slack') ? listConnections(workspace, signal) : [],
    kinds.has('webhook') ? activeWebhooks(workspace, signal) : undefined,
  ]);

  for (const c of connections) {
    if (c.status === 'active' && (c.provider === 'gmail' || c.provider === 'slack'))
      (items[c.provider] ??= []).push({ id: c.id, name: connectionName(c) || c.id });
  }

  if (endpoints) items.webhook = endpoints;
  return items;
}

export function ButtonControl({
  workspace,
  database,
  row,
  field,
  caps,
  onNavigated,
  onSaving,
  initialClickId,
  initialSubmission,
  cellKey,
}: Scope) {
  const { t } = useTranslation();
  const { properties } = usePropertiesSelector(false);
  const [reload, setReload] = useState(0);
  const [binding, setBinding] = useState<ButtonBinding | null>();
  const [rules, setRules] = useState<DatabaseRule[]>();
  const [options, setOptions] = useState<Destinations>({});
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [editor, setEditor] = useState<{ id: string; base?: DatabaseRule }>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [connectionRejected, setConnectionRejected] = useState(false);
  const [sendError, setSendError] = useState<'conflict' | 'limited' | 'unconfirmed'>();
  const [done, setDone] = useState<ButtonSubmission>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const pending = useRef(initialSubmission);
  const submitting = busy && !!pending.current && !sendError;

  const consumedClick = useRef<string>();
  const follow = useCallback(async (attempt: ButtonSubmission, signal?: AbortSignal) => {
    pending.current = attempt;
    sending.current = true;
    setBusy(true);
    setSendError(undefined);
    const result = await attempt.outcome;

    if (signal?.aborted) return;
    sending.current = false;
    setBusy(false);
    if (result !== 'retry') pending.current = undefined;
    if (result === 'connection') {
      setConnectionRejected(true);
      setReload((n) => n + 1);
    } else if (result === 'queued') setDone(attempt);
    else setSendError(result === 'conflict' ? 'conflict' : attempt.limited ? 'limited' : 'unconfirmed');
    return result;
  }, []);

  const submit = useCallback(
    (binding: ButtonBinding, connections: Record<number, string>, clickId?: string) => {
      if (!binding.enabled || sending.current) return;
      // Retries must replay the whole request, including the connection choices and presentation.
      const request: ButtonInvocation = pending.current?.request ?? {
        request_id: clickId ?? uuid(),
        ...(caps.buttonInteractions &&
          binding.presentation_digest && { presentation_digest: binding.presentation_digest }),
        automation_id: binding.automation_id,
        expected_revision: binding.revision,
        connections: binding.connectors.map((c) => ({
          action_index: c.action_index,
          connection_id: connections[c.action_index],
        })),
      };

      void follow(
        submitButton(cellKey, request, !!binding.has_open_target, () =>
          ruleApi.invokeButton(workspace, database, row, field, request)
        )
      );
    },
    [caps.buttonInteractions, workspace, database, row, field, cellKey, follow]
  );

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const publish = <T,>(set: (v: T) => void, v: T) => {
      if (!signal.aborted) set(v);
    };

    setBinding(undefined);
    setRules(undefined);
    setLoadFailed(false);
    setSendError(undefined);
    setSelected({});
    setOptions({});
    setDone(undefined);
    void ruleApi
      .list(workspace, database, signal, row)
      .then((v) => publish(setRules, v.items))
      .catch(() => {
        // A member may run the shared binding without being able to configure the row.
        publish(setRules, undefined);
      });
    async function read() {
      try {
        const resumed = pending.current;

        if (resumed) {
          consumedClick.current = initialClickId;
          if ((await follow(resumed, signal)) !== 'retry' || signal.aborted) return;
        }

        const selected = await ruleApi.resolveButton(workspace, database, row, field, signal);

        if (signal.aborted) return;
        if (resumed) {
          const { request } = resumed;
          const digest = caps.buttonInteractions ? selected.presentation_digest : undefined;

          // Never offer an old retry under a new confirmation or a replacement rule.
          if (
            request.automation_id !== selected.automation_id ||
            request.expected_revision !== selected.revision ||
            request.presentation_digest !== digest
          ) {
            releaseButtonSubmission(cellKey, resumed);
            pending.current = undefined;
            setSendError('conflict');
            return;
          }

          setSelected(Object.fromEntries(request.connections.map((c) => [c.action_index, c.connection_id])));
        }

        if (selected.enabled) publish(setOptions, await destinations(workspace, selected, signal));
        publish(setBinding, selected);
        if (!signal.aborted && reload === 0 && initialClickId && consumedClick.current !== initialClickId) {
          consumedClick.current = initialClickId;
          if (
            caps.buttonInteractions &&
            selected.enabled &&
            (selected.confirmation === undefined || selected.confirmation === '') &&
            Array.isArray(selected.connectors) &&
            !selected.connectors.length
          ) {
            submit(selected, {}, initialClickId);
          }
        }
      } catch (e) {
        if (isRecordNotFoundError(e)) publish(setBinding, null);
        else publish(setLoadFailed, true);
      }
    }

    void read();
    return () => controller.abort();
  }, [workspace, database, row, field, reload, initialClickId, caps.buttonInteractions, submit, follow, cellKey]);

  async function setup() {
    if (!rules || sending.current) return;
    consumedClick.current = initialClickId;
    sending.current = true;
    setBusy(true);
    try {
      const rule = rules.find((r) => r.trigger.type === 'button' && r.trigger.field_id === field);

      setEditor(
        rule ? { id: rule.id, base: await ruleApi.get(workspace, database, rule.id, undefined, row) } : { id: uuid() }
      );
    } catch {
      setLoadFailed(true);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (editor)
    return (
      <RuleForm
        key={editor.id}
        {...{ workspace, database, caps }}
        fields={properties}
        id={editor.id}
        base={editor.base}
        buttonScope={{ row, field }}
        copyFilters={() => []}
        onSaving={onSaving}
        back={(unsure) => {
          setEditor(undefined);
          if (unsure) setReload((n) => n + 1);
        }}
        saved={() => {
          setEditor(undefined);
          setConnectionRejected(false);
          setReload((n) => n + 1);
        }}
      />
    );
  return (
    <div className='flex flex-col gap-2'>
      {loadFailed || sendError === 'conflict' ? (
        <p role='alert' className='text-text-error'>
          {t(loadFailed ? 'databaseAutomation.loadError' : 'databaseAutomation.conflict')}{' '}
          <Button onClick={() => setReload((n) => n + 1)}>{t('databaseAutomation.reload')}</Button>
        </p>
      ) : done ? (
        caps.buttonInteractions ? (
          <ButtonResult
            {...{ workspace, database, row, field, onNavigated }}
            requestId={done.request.request_id}
            hasOpenTarget={done.hasOpenTarget}
          />
        ) : (
          <p role='status'>{t('databaseAutomation.buttonQueued')}</p>
        )
      ) : binding === undefined ? (
        <p role='status'>{t(submitting ? 'databaseAutomation.buttonSending' : 'databaseAutomation.loading')}</p>
      ) : binding === null || !binding.enabled ? (
        <p>{t(binding === null ? 'databaseAutomation.buttonUnconfigured' : 'databaseAutomation.buttonDisabled')}</p>
      ) : (
        <>
          {caps.buttonInteractions && binding.confirmation && (
            <p className='whitespace-pre-wrap [overflow-wrap:anywhere]'>{binding.confirmation}</p>
          )}
          {connectionRejected && (
            <p role='alert' className='text-sm text-text-error'>
              {t('databaseAutomation.buttonConnectionUnavailable')}
            </p>
          )}
          {binding.connectors.map((c) => (
            <fieldset
              key={c.action_index}
              className='min-w-0'
              disabled={busy || !!pending.current || !options[c.kind]?.length}
            >
              <Select
                label={
                  c.kind === 'webhook'
                    ? t('databaseAutomation.step', { n: c.action_index + 1 }) + ' · ' + t('databaseAutomation.endpoint')
                    : t('databaseAutomation.buttonConnection', {
                        step: c.action_index + 1,
                        provider: c.kind === 'slack' ? 'Slack' : 'Gmail',
                      })
                }
                options={options[c.kind] || []}
                value={selected[c.action_index] || ''}
                change={([id]) => {
                  setSelected({ ...selected, [c.action_index]: id });
                  setConnectionRejected(false);
                }}
              />
            </fieldset>
          ))}
          {options.webhook?.length === 0 && !pending.current && (
            <p role='status' className='text-sm text-text-secondary'>
              {t('databaseAutomation.buttonNoWebhooks')}
            </p>
          )}
          {Array.from(new Set(binding.connectors.map((connector) => connector.kind))).map((kind) =>
            kind === 'gmail' || kind === 'slack' ? (
              <fieldset key={kind} className='min-w-0' disabled={busy || !!pending.current}>
                <ConnectAccount
                  workspace={workspace}
                  provider={kind}
                  connected={() => {
                    if (!pending.current && !sending.current) setReload((n) => n + 1);
                  }}
                />
              </fieldset>
            ) : null
          )}
          {submitting && <p role='status'>{t('databaseAutomation.buttonSending')}</p>}
          {sendError && (
            <p role='alert' className='text-text-error'>
              {t(
                sendError === 'limited'
                  ? 'databaseAutomation.reasons.rate_limited'
                  : 'databaseAutomation.buttonUnconfirmed'
              )}
            </p>
          )}
          <Button
            type='button'
            loading={submitting}
            disabled={busy || !binding.connectors.every((c) => selected[c.action_index])}
            onClick={() => submit(binding, selected)}
          >
            {t(sendError ? 'databaseAutomation.retry' : 'databaseAutomation.run')}
          </Button>
        </>
      )}
      {rules && (
        <Button type='button' variant='outline' disabled={busy} onClick={() => void setup()}>
          {t('databaseAutomation.setupRowButton')}
        </Button>
      )}
    </div>
  );
}
