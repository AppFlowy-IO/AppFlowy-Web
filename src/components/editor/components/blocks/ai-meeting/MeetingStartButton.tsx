import { forwardRef, useId } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingTarget } from '@/application/integrations/meeting-recovery';
import { ReactComponent as StartIcon } from '@/assets/icons/ai_transcribe_start.svg';
import { ReactComponent as ChevronDown } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as ArrowUpRight } from '@/assets/icons/arrow_up_right.svg';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { getPlatform } from '@/utils/platform';
import { openAppFlowySchema } from '@/utils/url';

interface MeetingStartButtonProps {
  target: MeetingTarget;
  inToolbar: boolean;
  disabled: boolean;
  onStartInBrowser: () => void;
}

function desktopMeetingLink(target: MeetingTarget, email?: string | null) {
  // Desktop opens a row through its database view. The document ID used by
  // the editor isn't a navigable page for a meeting opened in side peek.
  const viewId = target.rowId ? target.databaseViewId : target.viewId;

  if (!email || !viewId || getPlatform().isMobile) return;

  const params = new URLSearchParams({ workspace_id: target.workspaceId, view_id: viewId, email });

  if (target.rowId) params.set('row_id', target.rowId);
  return `${openAppFlowySchema}open-page?${params}`;
}

export const MeetingStartButton = forwardRef<HTMLButtonElement, MeetingStartButtonProps>(
  ({ target, inToolbar, disabled, onStartInBrowser }, ref) => {
    const { t } = useTranslation();
    const hintId = useId();
    const desktopLink = desktopMeetingLink(target, useCurrentUserOptional()?.email);
    const size = inToolbar ? 'default' : 'lg';

    if (!desktopLink) {
      return (
        <Button
          ref={ref}
          type='button'
          size={size}
          className={cn(
            'max-w-full whitespace-normal rounded-full focus-visible:ring-border-theme-thick',
            !inToolbar && 'w-[150px] gap-1 px-2'
          )}
          title={t('document.aiMeeting.microphoneOnly')}
          disabled={disabled}
          onClick={onStartInBrowser}
        >
          <StartIcon className={inToolbar ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden='true' />
          {t('document.aiMeeting.startTranscribing')}
        </Button>
      );
    }

    const menuLabel = t('document.aiMeeting.transcriptionOptions');
    const browserLabel = t('document.aiMeeting.startInBrowser');

    return (
      <div className={cn('inline-flex max-w-full items-stretch', !inToolbar && 'ml-auto')}>
        <Button
          ref={ref}
          type='button'
          size={size}
          className='min-w-0 shrink whitespace-normal rounded-r-none px-2 font-medium focus-visible:ring-text-on-fill'
          disabled={disabled}
          onClick={() => window.open(desktopLink, '_self')}
        >
          {t('document.aiMeeting.openInAppFlowy')}
        </Button>
        <DropdownMenu>
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  type='button'
                  size={size}
                  aria-label={menuLabel}
                  disabled={disabled}
                  className='relative rounded-l-none px-1 focus-visible:ring-text-on-fill data-[state=open]:bg-fill-theme-thick-hover'
                >
                  <span aria-hidden className='absolute inset-y-0 left-0 w-px bg-text-on-fill opacity-25' />
                  <ChevronDown aria-hidden className='h-5 w-5' />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{menuLabel}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            align='end'
            collisionPadding={8}
            className='w-64 min-w-0 max-w-[var(--radix-dropdown-menu-content-available-width)]'
          >
            <DropdownMenuItem
              aria-label={browserLabel}
              aria-describedby={hintId}
              className='items-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              onSelect={onStartInBrowser}
            >
              <ArrowUpRight aria-hidden />
              <span className='min-w-0 whitespace-normal'>
                <span className='block font-medium'>{browserLabel}</span>
                <span id={hintId} className='mt-1 block text-xs text-text-secondary'>
                  {t('document.aiMeeting.startInBrowserHint')}
                </span>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }
);

MeetingStartButton.displayName = 'MeetingStartButton';
