import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import {
  accountLabel,
  isActiveCalendar,
  IntegrationConnection,
  IntegrationProvider,
  integrationProviders,
  isIntegrationProvider,
} from '@/application/integrations/types';
import * as IntegrationService from '@/application/services/domains/integration';
import { ReactComponent as GoogleCalendarIcon } from '@/assets/icons/google_calendar.svg';
import { ReactComponent as GoogleDriveIcon } from '@/assets/icons/google_drive.svg';
import { ReactComponent as ICloudCalendarIcon } from '@/assets/icons/icloud_calendar.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as OutlookCalendarIcon } from '@/assets/icons/outlook_calendar.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { AppleCalendarDialog, CalendarSelectionDialog } from '@/components/app/settings/connections/CalendarDialogs';
import { CalendarNotifications } from '@/components/app/settings/connections/CalendarNotifications';
import { useConnections } from '@/components/app/settings/connections/useConnections';
import { focus, rowFocus } from '@/components/database/components/template/TemplateChoices';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const providers = {
  'google-drive': {
    Icon: GoogleDriveIcon,
    name: 'googleDrive',
    description: 'googleDriveDescription',
    access: 'canPreviewLinks',
  },
  'google-calendar': {
    Icon: GoogleCalendarIcon,
    name: 'googleCalendar',
    description: 'googleCalendarDescription',
    access: 'canReadCalendarEvents',
  },
  'outlook-calendar': {
    Icon: OutlookCalendarIcon,
    name: 'outlookCalendar',
    description: 'outlookDescription',
    access: 'canReadCalendarEvents',
  },
  'icloud-calendar': {
    Icon: ICloudCalendarIcon,
    name: 'icloudCalendar',
    description: 'icloudDescription',
    access: 'canReadCalendarEvents',
  },
} as const;

export function ConnectionsPanel({ workspaceId }: { workspaceId: string }) {
  const meetingEnabled = useMeetingEnabled();
  const { t } = useTranslation();
  const {
    connections,
    refreshVersion,
    configuredProviders,
    loading,
    loadError,
    connectionError,
    pending,
    disconnecting,
    reload,
    connect: authorize,
    cancel,
    disconnect,
  } = useConnections(workspaceId);
  const [apple, setApple] = useState<{ email?: string }>();
  const [calendar, setCalendar] = useState<IntegrationConnection>();
  const connect = (provider: IntegrationProvider, email?: string) => {
    if (!configuredProviders.includes(provider)) return;
    if (provider === 'icloud-calendar') setApple({ email });
    else void authorize(provider);
  };

  const [disconnectTarget, setDisconnectTarget] = useState<{ connection: IntegrationConnection; email: string }>();
  // Keep Radix menus inside the MUI dialog's focus trap and stacking context.
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);
  const busy = loading || Boolean(pending) || disconnecting;
  const connectDisabled = busy || Boolean(loadError);
  const unavailableProviders = integrationProviders.filter((provider) => !configuredProviders.includes(provider));

  return (
    <div
      className='flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
      data-testid='connections-panel'
      ref={setMenuContainer}
    >
      <div className='border-b border-border-primary px-8 py-5'>
        <h2 className='text-xl font-semibold text-text-primary'>{t('settings.connections.menuLabel')}</h2>
        <p className='mt-1 text-sm text-text-secondary'>{t('settings.connections.description')}</p>
      </div>
      <div className='appflowy-scroller flex-1 overflow-y-auto px-8 py-6'>
        {WEB_LIVE_MEETINGS_ENABLED &&
          meetingEnabled &&
          connections.some(
            (connection) => isActiveCalendar(connection) && configuredProviders.includes(connection.provider)
          ) && <CalendarNotifications />}
        <div className='flex items-center justify-between gap-3'>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant='outline'
                className={focus}
                disabled={connectDisabled || configuredProviders.length === 0}
                data-testid='add-connection'
              >
                <PlusIcon aria-hidden='true' className='h-5 w-5' />
                {t('settings.connections.addConnection')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='start' container={menuContainer}>
              {integrationProviders.map((provider) => (
                <DropdownMenuItem
                  key={provider}
                  className={rowFocus}
                  onSelect={() => void connect(provider)}
                  disabled={connectDisabled || !configuredProviders.includes(provider)}
                >
                  <ProviderLabel provider={provider} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant='outline' className={focus} onClick={() => void reload()} disabled={busy}>
            {t('settings.connections.refresh')}
          </Button>
        </div>

        {!loading && !loadError && unavailableProviders.length > 0 && (
          <div role='status' className='mt-5 rounded-lg border border-border-primary p-4 text-sm'>
            <p className='text-text-secondary'>
              {t('settings.connections.providersUnavailable', {
                providers: unavailableProviders
                  .map((provider) => t(`settings.connections.${providers[provider].name}`))
                  .join(', '),
              })}
            </p>
          </div>
        )}

        {connectionError && (
          <div role='alert' className='mt-5 text-sm text-text-error'>
            {connectionError}
          </div>
        )}

        {loadError && (
          <div role='alert' className='mt-5 flex items-center justify-between gap-4 text-sm text-text-error'>
            <p>{loadError}</p>
            <Button variant='outline' className={focus} onClick={() => void reload()} disabled={busy}>
              {t('settings.connections.retry')}
            </Button>
          </div>
        )}

        {pending && (
          <div role='status' className='mt-5 flex items-center gap-3 rounded-lg border border-border-primary p-4'>
            <Progress variant='primary' />
            <div className='min-w-0 flex-1'>
              <ProviderLabel provider={pending.provider} />
              <p className='mt-1 text-sm text-text-secondary'>
                {t(
                  pending.stage === 'authorizing'
                    ? 'settings.connections.authorizing'
                    : 'settings.connections.confirming'
                )}
              </p>
            </div>
            {pending.stage === 'authorizing' && (
              <Button variant='ghost' className={focus} onClick={cancel}>
                {t('button.cancel')}
              </Button>
            )}
          </div>
        )}

        {loading && connections.length === 0 ? (
          <div role='status' aria-label={t('settings.connections.loading')} className='flex justify-center py-12'>
            <Progress variant='primary' />
          </div>
        ) : connections.length > 0 ? (
          <table className='mt-5 w-full table-fixed text-left text-sm'>
            <thead className='text-xs font-normal text-text-secondary'>
              <tr className='border-b border-border-primary'>
                <th className='w-[45%] py-3 font-normal'>{t('settings.connections.connection')}</th>
                <th className='py-3 font-normal'>{t('settings.connections.access')}</th>
                <th className='w-10'>
                  <span className='sr-only'>{t('settings.connections.manageConnection')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {connections.map((connection) => (
                <ConnectionRow
                  key={connection.id}
                  connection={connection}
                  workspaceId={workspaceId}
                  refreshVersion={refreshVersion}
                  disabled={busy}
                  canConnect={!loadError && configuredProviders.some((provider) => provider === connection.provider)}
                  menuContainer={menuContainer}
                  onConnect={connect}
                  onChoose={() => setCalendar(connection)}
                  onDisconnect={(email) => setDisconnectTarget({ connection, email })}
                />
              ))}
            </tbody>
          </table>
        ) : (
          !loadError &&
          !pending && (
            <div className='mt-2 divide-y divide-border-primary'>
              {integrationProviders.map((provider) => (
                <div key={provider} className='flex items-center justify-between gap-4 py-5'>
                  <div className='min-w-0'>
                    <ProviderLabel provider={provider} />
                    <p className='mt-1 text-sm text-text-secondary'>
                      {t(`settings.connections.${providers[provider].description}`)}
                    </p>
                  </div>
                  <Button
                    variant='outline'
                    className={focus}
                    disabled={connectDisabled || !configuredProviders.includes(provider)}
                    onClick={() => void connect(provider)}
                    data-testid={`connect-${provider}`}
                  >
                    {t('settings.connections.connect')}
                  </Button>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {apple && (
        <AppleCalendarDialog
          key={workspaceId}
          workspaceId={workspaceId}
          container={menuContainer}
          email={apple.email}
          close={() => setApple(undefined)}
          connected={() => {
            setApple(undefined);
            void reload();
          }}
        />
      )}
      {calendar && (
        <CalendarSelectionDialog
          key={calendar.id}
          workspaceId={workspaceId}
          container={menuContainer}
          connection={calendar}
          close={() => setCalendar(undefined)}
        />
      )}
      <AlertDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open && !disconnecting) setDisconnectTarget(undefined);
        }}
      >
        <AlertDialogContent
          container={menuContainer}
          data-testid='disconnect-connection-dialog'
          showCloseButton={!disconnecting}
          closeLabel={t('button.close')}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className='break-words pr-8'>
              {t('settings.connections.disconnectTitle', { account: disconnectTarget?.email })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t('settings.connections.disconnectDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focus} disabled={disconnecting}>
              {t('button.cancel')}
            </AlertDialogCancel>
            <Button
              variant='destructive'
              className={focus}
              data-testid='confirm-disconnect-connection'
              loading={disconnecting}
              onClick={async () => {
                if (disconnectTarget && (await disconnect(disconnectTarget.connection.id))) {
                  setDisconnectTarget(undefined);
                }
              }}
            >
              {t('settings.connections.disconnect')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ProviderLabel({ provider }: { provider: IntegrationProvider }) {
  const { t } = useTranslation();
  const { Icon, name } = providers[provider];

  return (
    <span className='flex items-center gap-1.5 font-medium text-text-primary'>
      <Icon aria-hidden='true' className='h-5 w-5 shrink-0 text-icon-primary' />
      {t(`settings.connections.${name}`)}
    </span>
  );
}

function ConnectionRow({
  connection,
  workspaceId,
  refreshVersion,
  disabled,
  canConnect,
  menuContainer,
  onConnect,
  onChoose,
  onDisconnect,
}: {
  connection: IntegrationConnection;
  workspaceId: string;
  refreshVersion: number;
  disabled: boolean;
  canConnect: boolean;
  menuContainer: HTMLDivElement | null;
  onConnect: (provider: IntegrationProvider, email?: string) => void;
  onChoose: () => void;
  onDisconnect: (email: string) => void;
}) {
  const { t } = useTranslation();
  const [emailResult, setEmailResult] = useState<{ key: string; email?: string }>();
  const { id, provider } = connection;
  const emailKey = JSON.stringify([workspaceId, id, provider]);
  const hasEmailResult = emailResult?.key === emailKey;

  useEffect(() => {
    // Reuse successful lookups (including an empty result), but retry failures
    // after a refresh or when an administrator enables this provider.
    if (hasEmailResult || !canConnect || (provider !== 'google-drive' && provider !== 'google-calendar')) return;
    const controller = new AbortController();

    void IntegrationService.getConnectionEmail(workspaceId, { id, provider }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setEmailResult({ key: emailKey, email: result });
      })
      .catch(() => {
        /* The stored account identifier remains available if the provider is offline. */
      });
    return () => controller.abort();
  }, [id, provider, workspaceId, refreshVersion, emailKey, hasEmailResult, canConnect]);

  if (!isIntegrationProvider(provider)) return null;
  const email = hasEmailResult ? emailResult.email : undefined;
  const account = email || accountLabel(connection) || t(`settings.connections.${providers[provider].name}`);
  const manageLabel = t('settings.connections.manageAccount', { account });

  return (
    <tr className='border-b border-border-primary' data-testid={`connection-${connection.id}`}>
      <td className='py-4 pr-4'>
        <ProviderLabel provider={provider} />
        <Tooltip delayDuration={500}>
          <TooltipTrigger asChild>
            <p className='mt-1 truncate text-xs text-text-secondary'>{account}</p>
          </TooltipTrigger>
          <TooltipContent container={menuContainer ?? undefined}>{account}</TooltipContent>
        </Tooltip>
      </td>
      <td className='py-4 pr-3 text-text-primary' aria-label={t(`settings.connections.${providers[provider].access}`)}>
        {t(`settings.connections.${providers[provider].access}`)}
        {provider !== 'google-drive' && canConnect && (
          <Button
            variant='ghost'
            size='sm'
            className={`mt-1 block max-w-full whitespace-normal text-left ${focus}`}
            disabled={disabled}
            onClick={() => (isActiveCalendar(connection) ? onChoose() : onConnect(provider, accountLabel(connection)))}
          >
            {t(isActiveCalendar(connection) ? 'settings.connections.chooseCalendars' : 'settings.connections.reconnect')}
          </Button>
        )}
      </td>
      <td>
        <DropdownMenu modal={false}>
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant='ghost' size='icon' className={focus} disabled={disabled} aria-label={manageLabel}>
                  <MoreIcon aria-hidden='true' className='h-5 w-5' />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent container={menuContainer ?? undefined}>{manageLabel}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align='end' container={menuContainer}>
            <DropdownMenuItem
              className={rowFocus}
              onSelect={() => void onConnect(provider)}
              disabled={disabled || !canConnect}
            >
              {t('settings.connections.connectAnotherAccount')}
            </DropdownMenuItem>
            <DropdownMenuItem
              className={rowFocus}
              variant='destructive'
              onSelect={() => onDisconnect(account)}
              disabled={disabled}
            >
              {t('settings.connections.disconnectAccount')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}
