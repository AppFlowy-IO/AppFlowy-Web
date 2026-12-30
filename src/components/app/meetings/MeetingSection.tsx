import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppLocale } from '@/i18n/useAppLocale';
import { cn } from '@/lib/utils';

export const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-theme-thick';

interface Props {
  icon: React.ReactNode;
  title: string;
  actions: React.ReactNode;
  filters?: React.ReactNode;
  surface?: 'card' | 'plain';
  children: React.ReactNode;
}

export function MeetingSection({ icon, title, actions, filters, children, surface = 'card' }: Props) {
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
      {surface === 'card' ? <div className='rounded-400 bg-surface-container-layer-01 px-4 py-2'>{children}</div> : children}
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

export function useMeetingEventTime() {
  const locale = useAppLocale();

  return useMemo(() => {
    const date = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });

    return (timestamp: number) => date.format(timestamp) + ' ' + time.format(timestamp);
  }, [locale]);
}

export function MeetingLabel({ title }: { title: string }) {
  const label = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);

  // Only add a tab stop when the title needs a tooltip to be read in full.
  useLayoutEffect(() => {
    const text = label.current;

    if (!text) return;
    const measure = () => {
      const truncated = text.scrollWidth > text.clientWidth;

      setClipped(truncated);
      if (!truncated) setOpen(false);
    };

    measure();
    const observer = new ResizeObserver(measure);

    observer.observe(text);
    return () => observer.disconnect();
  }, [title]);

  return (
    <Tooltip delayDuration={500} open={open} onOpenChange={(next) => setOpen(next && clipped)}>
      <TooltipTrigger asChild>
        <span ref={label} className={cn(focus, 'block min-w-0 truncate font-medium')} tabIndex={clipped ? 0 : undefined}>
          {title}
        </span>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} collisionPadding={8} className='max-w-xs break-words'>
        {title}
      </TooltipContent>
    </Tooltip>
  );
}
