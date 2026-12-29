import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { ERROR_CODE } from '@/application/constants';
import { notifyConnectionsChanged } from '@/application/integrations/connection-events';
import { authorizeIntegration, IntegrationOAuthError } from '@/application/integrations/oauth';
import { ruleApi, type WebhookCreated } from '@/application/services/js-services/http/automation-api';
import { confirmConnection } from '@/application/services/js-services/http/integration-api';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { copyTextToClipboard } from '@/utils/copy';
import { getAPIErrorCode, getErrorDiagnostic, getErrorMessage, isAPIErrorCode } from '@/utils/errors';

import { usePendingRuleField } from './pending-rule-fields';
import type { WebhookPolicy } from './useAutomationCapabilities';

// The header names and prefixes that the server refuses (webhooks.rs).
const reservedHeader =
  /^(accept-encoding|connection|cookie|expect|forwarded|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via|x-http-method-override|x-original-url|x-real-ip|x-rewrite-url|(content|proxy|sec|webhook|x-forwarded)-.*)$/i;

export function ConnectAccount({
  workspace,
  connected,
  provider = 'slack',
}: {
  workspace: string;
  connected: (id: string) => void;
  provider?: 'slack' | 'gmail';
}) {
  const { t } = useTranslation();
  const onConnected = useRef(connected);

  onConnected.current = connected;
  const active = useRef<AbortController>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => () => active.current?.abort(), [workspace, provider]);

  function errorText(cause: unknown) {
    if (cause instanceof IntegrationOAuthError)
      return cause.code === 'cancelled' ? undefined : t(`settings.connections.${cause.code}`);
    if (
      isAPIErrorCode(cause, ERROR_CODE.INVALID_REQUEST) &&
      getErrorDiagnostic(cause).endsWith(`provider ${provider} is not configured`)
    )
      return t('databaseAutomation.providerMissing', { provider: provider === 'slack' ? 'Slack' : 'Gmail' });
    return getErrorMessage(cause, t('settings.connections.connectionFailed'));
  }

  async function connect() {
    if (active.current) return;
    const ac = new AbortController();

    active.current = ac;
    setConnecting(true);
    setError(undefined);
    try {
      const { connectionId, oauthQuery } = await authorizeIntegration(workspace, provider, ac.signal);
      const result = await confirmConnection(workspace, provider, connectionId, oauthQuery, ac.signal);

      if (!result.success || !result.connection) throw Error();
      if (!ac.signal.aborted) {
        notifyConnectionsChanged(workspace);
        // `connectionId` names the authorization only; the account is stored under an id of its own.
        onConnected.current(result.connection.id);
      }
    } catch (cause) {
      if (!ac.signal.aborted) setError(errorText(cause));
    } finally {
      if (!ac.signal.aborted) setConnecting(false);
      active.current = undefined;
    }
  }

  return (
    <div>
      <Button variant='ghost' type='button' disabled={connecting} onClick={() => void connect()}>
        {t(provider === 'slack' ? 'databaseAutomation.connectSlack' : 'databaseAutomation.connectGmail')}
      </Button>
      {error && (
        <p role='alert' className='text-text-error'>
          {error}
        </p>
      )}
    </div>
  );
}

/** Says why webhook actions cannot be used now. */
export function WebhookPolicyNotice({ policy }: { policy: WebhookPolicy }) {
  const { t } = useTranslation();

  if (policy.state === 'off') return <p className='text-text-secondary'>{t('databaseAutomation.webhooksOff')}</p>;
  if (policy.state !== 'failed') return null;
  return (
    <p role='alert' className='text-text-error'>
      {t('databaseAutomation.webhookPolicyError')}{' '}
      <Button variant='ghost' type='button' onClick={policy.retry}>
        {t('databaseAutomation.retryWebhookPolicy')}
      </Button>
    </p>
  );
}

export function EndpointControls({
  workspace,
  selected,
  allowHeaders,
  receipts,
  selectedEndpoint,
  refresh,
  onChange,
}: {
  workspace: string;
  selected?: string;
  allowHeaders: boolean;
  receipts: boolean;
  selectedEndpoint?: { id: string; key_version?: number };
  refresh: () => void;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [pending, setOperation] = useState<
    { kind: 'new' } | { kind: 'rotate'; id: string; version?: number } | { kind: 'remove'; id: string }
  >();
  const operation = pending?.kind;
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [receipt, setReceipt] = useState<WebhookCreated>();
  const retired =
    receipt &&
    selectedEndpoint?.id === receipt.endpoint.id &&
    selectedEndpoint.key_version !== undefined &&
    receipt.endpoint.key_version !== undefined &&
    selectedEndpoint.key_version > receipt.endpoint.key_version;
  const secret = retired ? undefined : receipt;

  // Nobody can read the secret again, so Save waits until it is hidden.
  usePendingRuleField(!!pending || !!secret);

  // A refresh can report a newer rotation by another editor. Never show the superseded key.
  useEffect(() => {
    if (retired) setReceipt(undefined);
  }, [retired]);
  const [error, setError] = useState<'saveError' | 'checkEndpointAfterError' | 'endpointNotYours'>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const mounted = useRef(false);
  const onChanged = useRef(onChange);
  const currentSelected = useRef(selected);
  const createRequest = useRef<string>();

  onChanged.current = onChange;
  currentSelected.current = selected;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [headers, setHeaders] = useState<{ id: number; name: string; value: string }[]>([]);
  const nextHeaderId = useRef(0);
  const fieldId = useId();
  const longName = new Blob([name.trim()]).size > 160;
  const validHeaders =
    headers.every(
      ({ name, value }) =>
        /^[a-zA-Z0-9!#$%&'*+.^_|~`-]{1,128}$/.test(name) &&
        !reservedHeader.test(name) &&
        Array.from(value).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127) &&
        new Blob([value]).size <= 2048
    ) && new Set(headers.map((h) => h.name.toLowerCase())).size === headers.length;

  async function copy(text: string) {
    try {
      await copyTextToClipboard(text);
      notify.success(t('message.copy.success'));
    } catch {
      notify.error(t('message.copy.fail'));
    }
  }

  function clearRegistration() {
    createRequest.current = undefined;
    setName('');
    setUrl('');
    setHeaders([]);
  }

  async function submit() {
    if (running.current) return;
    const retryingCreate = createRequest.current !== undefined;

    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (operation === 'new') {
        const headerValues =
          allowHeaders && headers.length ? Object.fromEntries(headers.map((h) => [h.name, h.value])) : undefined;
        const requestId = receipts ? (createRequest.current ??= uuid()) : undefined;
        const result = await ruleApi.createWebhook(workspace, name, url, headerValues, requestId);

        if (!mounted.current) return;
        setReceipt(result);
        if (currentSelected.current === selected) onChanged.current(result.endpoint.id);
        else refresh();
      } else if (pending?.kind === 'rotate' && pending.id === selected) {
        const result = await ruleApi.rotateWebhook(workspace, pending.id, pending.version);

        if (!mounted.current) return;

        setReceipt(result);
        refresh();
      } else if (pending?.kind === 'remove' && pending.id === selected) {
        await ruleApi.removeWebhook(workspace, pending.id);
        if (!mounted.current) return;
        setReceipt((old) => (old?.endpoint.id === pending.id ? undefined : old));
        if (currentSelected.current === selected) onChanged.current('');
        else refresh();
      }

      clearRegistration();
      setOperation(undefined);
    } catch (cause) {
      if (!mounted.current) return;
      const code = getAPIErrorCode(cause);

      // Only a rejection of the first submission proves the endpoint was never registered.
      if (!retryingCreate && (code === 400 || code === ERROR_CODE.INVALID_REQUEST)) createRequest.current = undefined;

      // The server cannot return the creation secret once the endpoint was rotated or removed.
      const retiredReceipt = operation === 'new' && (code === ERROR_CODE.RECORD_ALREADY_EXISTS || code === 409);
      const reviewEndpoints = retiredReceipt || (!receipts && (operation === 'new' || operation === 'rotate'));
      const missing = operation === 'remove' && code === ERROR_CODE.RECORD_NOT_FOUND;

      if (retiredReceipt) clearRegistration();
      if (operation === 'rotate' || reviewEndpoints || missing) {
        refresh();
        setOperation(undefined);
      }

      setError(missing ? 'endpointNotYours' : reviewEndpoints ? 'checkEndpointAfterError' : 'saveError');
    } finally {
      setBusy(false);
      running.current = false;
    }
  }

  return (
    <div className='flex flex-col gap-2'>
      {secret && (
        <div
          data-unfinished
          tabIndex={-1}
          role='group'
          aria-labelledby={fieldId + '-secret'}
          aria-describedby={fieldId + '-hint'}
        >
          <p id={fieldId + '-secret'}>
            {t('databaseAutomation.signingSecret')} · {secret.endpoint.name} ({secret.endpoint.id})
          </p>
          <p id={fieldId + '-hint'} className='text-xs text-text-secondary'>
            {t('databaseAutomation.secretHint')}
          </p>
          {secret.endpoint.id === selected && (
            <>
              <Input readOnly aria-label={t('databaseAutomation.signingSecret')} value={secret.signing_secret} />
              <Button variant='ghost' type='button' onClick={() => void copy(secret.signing_secret)}>
                {t('editor.copy')}
              </Button>
            </>
          )}
          <Button variant='ghost' type='button' onClick={() => setReceipt(undefined)}>
            {t('databaseAutomation.dismissSecret')}
          </Button>
        </div>
      )}
      {!operation ? (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='ghost'
            disabled={!!secret}
            onClick={() => {
              setError(undefined);
              setOperation({ kind: 'new' });
            }}
          >
            {t('databaseAutomation.newEndpoint')}
          </Button>
          {selected && (
            <>
              <Button
                type='button'
                variant='ghost'
                disabled={
                  !selectedEndpoint ||
                  (receipts && selectedEndpoint.key_version === undefined) ||
                  (!!secret && secret.endpoint.id !== selected)
                }
                onClick={() => {
                  setError(undefined);
                  if (selectedEndpoint)
                    setOperation({
                      kind: 'rotate',
                      id: selectedEndpoint.id,
                      version: receipts ? selectedEndpoint.key_version : undefined,
                    });
                }}
              >
                {t('databaseAutomation.rotateEndpoint')}
              </Button>
              <Button
                type='button'
                variant='ghost'
                onClick={() => {
                  setError(undefined);
                  setOperation({ kind: 'remove', id: selected });
                }}
              >
                {t('databaseAutomation.removeEndpoint')}
              </Button>
            </>
          )}
        </div>
      ) : (
        <fieldset data-unfinished tabIndex={-1} disabled={busy} className='flex flex-col gap-2'>
          {operation === 'new' ? (
            <fieldset className='flex flex-col gap-2' disabled={createRequest.current !== undefined}>
              <label>
                {t('databaseAutomation.name')}
                <Input
                  value={name}
                  maxLength={64}
                  aria-invalid={longName}
                  aria-describedby={longName ? fieldId + '-name' : undefined}
                  variant={longName ? 'destructive' : 'default'}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {longName && (
                <p id={fieldId + '-name'} className='text-xs text-text-error'>
                  {t('databaseAutomation.nameTooLong')}
                </p>
              )}
              <label>
                {t('databaseAutomation.endpointUrl')}
                <Input type='url' autoComplete='off' value={url} onChange={(e) => setUrl(e.target.value)} />
              </label>
              {allowHeaders && (
                <>
                  {headers.map(({ id, name: field, value }) => {
                    const reserved = reservedHeader.test(field);

                    return (
                      <div key={id} className='flex flex-wrap gap-2'>
                        <Input
                          aria-label={t('databaseAutomation.headerName')}
                          aria-invalid={reserved}
                          aria-describedby={reserved ? fieldId + id : undefined}
                          variant={reserved ? 'destructive' : 'default'}
                          maxLength={128}
                          value={field}
                          onChange={(e) =>
                            setHeaders((items) => items.map((h) => (h.id === id ? { ...h, name: e.target.value } : h)))
                          }
                        />
                        <Input
                          aria-label={t('databaseAutomation.headerValue')}
                          type='password'
                          autoComplete='new-password'
                          maxLength={2048}
                          value={value}
                          onChange={(e) =>
                            setHeaders((items) => items.map((h) => (h.id === id ? { ...h, value: e.target.value } : h)))
                          }
                        />
                        <Button
                          type='button'
                          variant='ghost'
                          onClick={() => setHeaders((items) => items.filter((h) => h.id !== id))}
                        >
                          {t('databaseAutomation.removeHeader')}
                        </Button>
                        {reserved && (
                          <p id={fieldId + id} className='w-full text-xs text-text-error'>
                            {t('databaseAutomation.headerReserved')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  <Button
                    type='button'
                    variant='outline'
                    disabled={headers.length >= 16}
                    onClick={() => setHeaders([...headers, { id: nextHeaderId.current++, name: '', value: '' }])}
                  >
                    {t('databaseAutomation.addHeader')}
                  </Button>
                </>
              )}
            </fieldset>
          ) : (
            <p>
              {t(
                operation === 'rotate' ? 'databaseAutomation.confirmRotate' : 'databaseAutomation.confirmRemoveEndpoint'
              )}
            </p>
          )}
          <div className='flex gap-2'>
            <Button
              type='button'
              disabled={
                pending?.kind === 'new'
                  ? !name.trim() || longName || !url.startsWith('https://') || !validHeaders
                  : pending?.id !== selected
              }
              onClick={() => void submit()}
            >
              {t('databaseAutomation.confirm')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              onClick={() => {
                clearRegistration();
                setOperation(undefined);
                setError(undefined);
              }}
            >
              {t('databaseAutomation.cancel')}
            </Button>
          </div>
        </fieldset>
      )}
      {error && (
        <p role='alert' className='text-text-error'>
          {t(`databaseAutomation.${error}`)}
        </p>
      )}
    </div>
  );
}
