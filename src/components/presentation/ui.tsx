import { AlertCircle } from 'lucide-react';
import { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { buttonVariants } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { uniqueNumberedSources } from './source-numbering';

import type { SlideSourceReference } from './slide-sources';

export function Action({
  children,
  primary,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button type='button' className={`ps-button ${primary ? 'ps-primary' : ''} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className='ps-notice' role='status'>
      <span className='ps-notice-icon' aria-hidden='true'>
        <AlertCircle size={16} />
      </span>
      <span>{children}</span>
    </div>
  );
}

export function SourceLinks({
  ids,
  references,
  isPending,
  onSource,
}: {
  ids: string[];
  references: ReadonlyMap<string, SlideSourceReference>;
  isPending: (id: string) => boolean;
  onSource: (id: string) => void;
}) {
  const { t } = useTranslation();
  const numbers = new Map([...references].map(([id, reference]) => [id, reference.number]));

  return (
    <div className='ps-source-links' role='group' aria-label={t('presentation.source.list')}>
      {uniqueNumberedSources(ids, numbers).map((id) => {
        const reference = references.get(id);

        if (!reference) return null;
        // Keep the saved excerpt available to keyboard and pointer users while the page loads.
        const pending = isPending(id);
        const read = reference.retrievedAt
          ? [t('presentation.source.retrieved', { date: reference.retrievedAt, interpolation: { escapeValue: false } })]
          : [t('presentation.source.saved'), reference.revision && t('presentation.source.revision', { revision: reference.revision.slice(0, 12) })];
        const link = pending ? 'loadingCurrent' : reference.canOpen ? 'openCurrent' : 'currentUnavailable';

        return (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <button
                type='button'
                aria-disabled={pending || undefined}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'icon' }),
                  'h-7 min-w-7 rounded-full px-1 text-xs tabular-nums aria-disabled:cursor-wait aria-disabled:text-text-tertiary'
                )}
                style={reference.number >= 100 ? { width: 'auto', fontSize: 10 } : undefined}
                aria-label={t('presentation.source.open', { number: reference.number })}
                data-source-id={id}
                onClick={pending ? undefined : () => onSource(id)}
              >
                {reference.number}
              </button>
            </TooltipTrigger>
            <TooltipContent
              side='top'
              sideOffset={6}
              className='z-[1500] max-w-[360px] gap-1 whitespace-normal break-words bg-fill-toolbar text-icon-on-toolbar'
            >
              <span className='text-xs opacity-75'>{t('presentation.source.number', { number: reference.number })}</span>
              <span className='font-medium'>{reference.documentTitle}</span>
              {reference.section && <span className='text-xs opacity-75'>{reference.section}</span>}
              <span className='whitespace-pre-wrap'>{reference.excerpt}</span>
              {reference.saved ? (
                <span className='text-xs opacity-75'>
                  {[...read, t(`presentation.source.${link}`)].filter(Boolean).join(' · ')}
                </span>
              ) : (
                <span className='text-xs opacity-75'>{t('presentation.source.excerptUnavailable')}</span>
              )}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
