import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useAppLocale } from '@/i18n/useAppLocale';

export const focus = 'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick';

interface Props {
  icon: React.ReactNode;
  title: string;
  actions: React.ReactNode;
  filters?: React.ReactNode;
  children: React.ReactNode;
}

export function MeetingSection({ icon, title, actions, filters, children }: Props) {
  return (
    <section className='space-y-1.5'>
      <div className='flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-4'>
        <h3 className='flex items-center gap-1.5 font-semibold text-text-secondary'>
          {icon}
          {title}
        </h3>
        {actions}
      </div>
      {filters}
      <div className='rounded-400 bg-surface-container-layer-01 px-4 py-2'>{children}</div>
    </section>
  );
}

export function MeetingRetry({ message, retry, label }: { message: string; retry: () => void; label?: string }) {
  const { t } = useTranslation();

  return (
    <div role='alert' className='flex flex-wrap items-center justify-between gap-2 text-text-secondary'>
      <p className='min-w-32 flex-1 py-3'>{message}</p>
      <Button variant='ghost' className={focus} onClick={retry}>
        {label ?? t('button.retry')}
      </Button>
    </div>
  );
}

export function MeetingLoading() {
  return (
    <div className='flex justify-center'>
      <Progress variant='primary' />
    </div>
  );
}

// Desktop appends the localized time to MMMEd for calendar events and MMMd for notes.
export function useMeetingDateTime(kind: 'event' | 'note') {
  const locale = useAppLocale();

  return useMemo(() => {
    const date = new Intl.DateTimeFormat(locale, {
      weekday: kind === 'event' ? 'short' : undefined,
      month: 'short',
      day: 'numeric',
    });
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });

    return (timestamp: number) => date.format(timestamp) + ' ' + time.format(timestamp);
  }, [locale, kind]);
}
