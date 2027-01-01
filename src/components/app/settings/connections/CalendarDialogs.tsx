import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { defaultCalendars, saveCalendars, selectedCalendars } from '@/application/integrations/calendar-selection';
import { notifyConnectionsChanged } from '@/application/integrations/connection-events';
import { accountLabel, type ConnectedCalendar, type IntegrationConnection } from '@/application/integrations/types';
import { calendarServer, connectICloudCalendar, listCalendars } from '@/application/services/domains/integration';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { focus, TemplateChoiceField } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';

interface DialogProps {
  workspaceId: string;
  container: HTMLElement | null;
  close: () => void;
}

export function AppleCalendarDialog({
  workspaceId,
  container,
  close,
  connected,
  email,
}: DialogProps & { connected: () => void; email?: string }) {
  const { t } = useTranslation();
  const [account] = useState(captureTokenSession);
  const [server] = useState(calendarServer);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController>();
  const password = useRef<HTMLInputElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = password.current;

    if (!server || !field || request.current || !field.value.trim()) return;
    const controller = new AbortController();

    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const accountEmail = (event.currentTarget.elements.namedItem('appleEmail') as HTMLInputElement).value;
      const response = connectICloudCalendar(workspaceId, server, account, accountEmail, field.value, controller.signal);

      // Keep the password out of React state and clear it before waiting for Cloud.
      field.value = '';
      await response;
      if (controller.signal.aborted || !isTokenSessionCurrent(account)) return;
      notifyConnectionsChanged(workspaceId);
      connected();
    } catch {
      // Never render or retain provider errors for a credential request.
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent container={container} size='sm' showCloseButton={!busy} closeLabel={t('button.close')}>
        <DialogHeader>
          <DialogTitle>{t('settings.connections.icloudCalendar')}</DialogTitle>
          <DialogDescription className='break-words text-text-secondary'>
            {server ? t('settings.connections.appleHint', { server }) : t('settings.connections.httpsRequired')}
          </DialogDescription>
        </DialogHeader>
        {server && (
          <form onSubmit={submit} className='flex flex-col gap-4 text-sm text-text-primary'>
            <a
              className={`w-fit text-text-action hover:underline ${focus}`}
              href='https://account.apple.com/'
              target='_blank'
              rel='noopener noreferrer'
            >
              {t('settings.connections.createApplePassword')}
            </a>
            <label className='flex flex-col gap-1.5'>
              {t('settings.connections.appleEmail')}
              <Input type='email' name='appleEmail' defaultValue={email} required disabled={busy} autoComplete='email' />
            </label>
            <label className='flex flex-col gap-1.5'>
              {t('settings.connections.applePassword')}
              <Input
                type='password'
                ref={password}
                required
                disabled={busy}
                autoComplete='new-password'
                spellCheck={false}
              />
            </label>
            {failed && (
              <p role='alert' className='text-text-error'>
                {t('settings.connections.appleFailed')}
              </p>
            )}
            <DialogFooter>
              <Button type='button' variant='ghost' className={focus} disabled={busy} onClick={close}>
                {t('button.cancel')}
              </Button>
              <Button type='submit' className={focus} disabled={busy}>
                {busy ? t('settings.connections.confirming') : t('settings.connections.connect')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CalendarSelectionDialog({
  workspaceId,
  container,
  close,
  connection,
}: DialogProps & { connection: IntegrationConnection }) {
  const { t } = useTranslation();
  const [account] = useState(captureTokenSession);
  const [calendars, setCalendars] = useState<ConnectedCalendar[]>();
  const [selected, setSelected] = useState(new Set<string>());
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);
  const connectionId = connection.id;

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setFailed(false);
      try {
        const list = await listCalendars(workspaceId, connectionId, controller.signal);

        if (controller.signal.aborted || !isTokenSessionCurrent(account)) return;
        const selection = selectedCalendars(workspaceId, connectionId) ?? defaultCalendars(list);

        setCalendars(list);
        setSelected(new Set(selection.map((item) => item.id)));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };

    void load();
    return () => controller.abort();
  }, [workspaceId, connectionId, version, account]);

  const save = () => {
    if (!calendars || !isTokenSessionCurrent(account)) return;
    try {
      saveCalendars(
        workspaceId,
        connectionId,
        calendars.filter(({ id }) => selected.has(id))
      );
      close();
    } catch {
      setFailed(true);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent container={container} size='sm' closeLabel={t('button.close')}>
        <DialogHeader>
          <DialogTitle>{t('settings.connections.chooseCalendars')}</DialogTitle>
          <DialogDescription className='break-words text-text-secondary'>
            {accountLabel(connection)}
            <br />
            {t('settings.connections.chooseHint')}
          </DialogDescription>
        </DialogHeader>
        {!calendars && !failed && <Progress variant='primary' />}
        {calendars?.length === 0 && (
          <p className='text-sm text-text-secondary'>{t('settings.connections.noCalendars')}</p>
        )}
        <div className='appflowy-scroller max-h-[42vh] overflow-y-auto'>
          {calendars?.map(({ id, name }) => (
            <TemplateChoiceField
              key={id}
              className='break-all rounded-300 px-1.5 py-2 hover:bg-fill-content-hover has-[:focus-visible]:bg-fill-content-hover'
              checked={selected.has(id)}
              onChange={(checked) => {
                const next = new Set(selected);

                if (checked) next.add(id);
                else next.delete(id);
                setSelected(next);
              }}
            >
              {name || id}
            </TemplateChoiceField>
          ))}
        </div>
        {failed && (
          <p role='alert' className='text-sm text-text-error'>
            {t(calendars ? 'settings.connections.saveCalendarsFailed' : 'settings.connections.loadCalendarsFailed')}
          </p>
        )}
        <DialogFooter>
          <Button variant='ghost' className={focus} onClick={close}>
            {t('button.cancel')}
          </Button>
          {!calendars && failed ? (
            <Button className={focus} onClick={() => retry((n) => n + 1)}>{t('button.retry')}</Button>
          ) : (
            <Button className={focus} disabled={!calendars?.length} onClick={save}>
              {t('button.save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
