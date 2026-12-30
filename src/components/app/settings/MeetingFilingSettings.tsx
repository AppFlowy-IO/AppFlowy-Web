import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { loadMeetingSeries, type MeetingSeries } from '@/application/integrations/google-calendar';
import type { MeetingPreferences } from '@/application/integrations/meeting-settings';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { focus, rowFocus } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';

import { MeetingDestinationPicker } from './MeetingDestinationPicker';

type Rules = MeetingPreferences['filingRules'];
type Series = Pick<MeetingSeries, 'connectionId' | 'seriesId' | 'title'>;
const sameSeries = (a: Series, b: Series) => a.connectionId === b.connectionId && a.seriesId === b.seriesId;

function SeriesPicker({
  workspaceId,
  onSelect,
  disabled,
}: {
  workspaceId: string;
  onSelect: (series: Series) => void;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [series, setSeries] = useState<MeetingSeries[]>();
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void loadMeetingSeries(workspaceId, signal).then(
      (items) => {
        if (!signal.aborted) setSeries(items);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      }
    );
    return () => controller.abort();
  }, [workspaceId, version]);

  if (failed)
    return (
      <div role='alert' className='flex flex-wrap items-center gap-3 text-text-error'>
        {t('settings.meetingNotes.loadFailed')}
        <Button
          className={focus}
          variant='outline'
          onClick={() => {
            setFailed(false);
            retry((value) => value + 1);
          }}
        >
          {t('button.retry')}
        </Button>
      </div>
    );
  if (!series) return <Progress variant='primary' />;
  if (!series.length) return <p role='status'>{t('settings.meetingNotes.noSeries')}</p>;
  return (
    <div className='flex flex-col gap-1'>
      <p className='mb-2 font-medium'>{t('settings.meetingNotes.selectSeries')}</p>
      {series.map((item) => (
        <Button
          key={JSON.stringify([item.connectionId, item.seriesId])}
          variant='ghost'
          disabled={disabled}
          className={`h-auto items-start justify-start whitespace-normal text-left focus-visible:bg-fill-content-hover ${rowFocus}`}
          onClick={() => onSelect(item)}
        >
          <CalendarIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
          <span className='flex min-w-0 flex-col gap-1 break-words'>
            <span>{item.title || t('document.aiMeeting.titleDefault')}</span>
            <span className='text-xs text-text-secondary'>
              {[item.account, new Date(item.start).toLocaleString(i18n.language)].filter(Boolean).join(' · ')}
            </span>
          </span>
        </Button>
      ))}
    </div>
  );
}

export function MeetingFilingSettings({
  workspaceId,
  rules,
  onChange,
  disabled,
  container,
}: {
  workspaceId: string;
  rules: Rules;
  onChange: (rules: Rules) => void;
  disabled: boolean;
  container: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<'add' | Series>();
  const selected = editing && editing !== 'add' ? editing : undefined;
  const existing = selected && rules.find((rule) => sameSeries(rule, selected));

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-start justify-between gap-4 border-b border-border-primary pb-3'>
        <div className='min-w-48 flex-1'>
          <h3 className='text-base font-semibold'>{t('settings.meetingNotes.filingRules')}</h3>
          <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.filingHint')}</p>
        </div>
        {editing ? (
          <Button className={focus} variant='ghost' onClick={() => setEditing(undefined)}>
            {t('button.cancel')}
          </Button>
        ) : (
          <Button className={focus} variant='outline' disabled={disabled} onClick={() => setEditing('add')}>
            <PlusIcon aria-hidden='true' className='h-5 w-5' />
            {t('settings.meetingNotes.addRule')}
          </Button>
        )}
      </div>
      {selected ? (
        <div className='flex flex-wrap items-center justify-between gap-4'>
          <div className='min-w-48 flex-1'>
            <p className='break-words font-medium'>{selected.title || t('document.aiMeeting.titleDefault')}</p>
            <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.destination')}</p>
            <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.ruleAccess')}</p>
          </div>
          <MeetingDestinationPicker
            label={t('settings.meetingNotes.ruleDestination')}
            value={existing?.destination}
            disabled={disabled}
            container={container}
            onChange={(destination) => {
              if (!destination) return;
              // Persist only the series reference and title, never attendees or account email.
              const { seriesId, connectionId, title } = selected;
              const rule = { seriesId, connectionId, title: title || t('document.aiMeeting.titleDefault'), destination };

              onChange(existing ? rules.map((item) => (sameSeries(item, selected) ? rule : item)) : [...rules, rule]);
              setEditing(undefined);
            }}
          />
        </div>
      ) : editing === 'add' ? (
        <SeriesPicker workspaceId={workspaceId} onSelect={setEditing} disabled={disabled} />
      ) : (
        <ul className='flex flex-col gap-3'>
          {rules.map((rule) => (
            <li key={JSON.stringify([rule.connectionId, rule.seriesId])} className='flex flex-wrap items-center gap-2'>
              <CalendarIcon className='h-5 w-5 text-text-secondary' aria-hidden='true' />
              <div className='min-w-24 flex-1 break-words'>
                <p className='font-medium'>{rule.title || t('document.aiMeeting.titleDefault')}</p>
                <p className='mt-1 text-xs text-text-secondary'>
                  {rule.destination.kind === 'privateSpace' ? t('settings.meetingNotes.private') : rule.destination.name}
                </p>
              </div>
              <Button className={focus} variant='ghost' disabled={disabled} onClick={() => setEditing(rule)}>
                {t('button.edit')}
              </Button>
              <Button
                className={focus}
                variant='ghost'
                disabled={disabled}
                onClick={() => onChange(rules.filter((item) => !sameSeries(item, rule)))}
              >
                {t('button.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
