import { memo, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as MoreIcon } from '@/assets/ai-transcript/summary-more.svg';
import { ReactComponent as ControllerIcon } from '@/assets/icons/controller.svg';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { MeetingActionHint } from './MeetingActionHint';

import type { CopyMeta } from './ai-meeting.utils';

interface AIMeetingMoreMenuProps {
  activeCopyItem: CopyMeta;
  recording: boolean;
  onCopy: () => Promise<boolean | void>;
  besideStart: boolean;
  notesSummary?: ReactNode;
  onShareTab?: () => void;
  onUpload?: () => void;
}

export const AIMeetingMoreMenu = memo(({
  activeCopyItem,
  recording,
  onCopy,
  besideStart,
  notesSummary,
  onShareTab,
  onUpload,
}: AIMeetingMoreMenuProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t('document.aiMeeting.regenerate.moreActions');
  const emptyHint = recording && activeCopyItem.tabKey === 'transcript'
    ? t('document.aiMeeting.copy.awaitingTranscript')
    : t('document.aiMeeting.copy.noContent');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type='button' variant='ghost' size='icon-lg' aria-label={label} className='text-icon-secondary'>
              {besideStart ? (
                <ControllerIcon aria-hidden className='h-5 w-5' />
              ) : (
                <MoreIcon aria-hidden className='h-5 w-5 [&_[fill]]:fill-current [&_[stroke]]:stroke-current' />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent align='end' aria-label={label} className='flex flex-col items-start gap-2 p-2'>
        {onShareTab && (
          <Button
            type='button'
            variant='ghost'
            className='w-full justify-start'
            onClick={() => {
              onShareTab();
              setOpen(false);
            }}
          >
            {t('document.aiMeeting.meetingAudio')}
          </Button>
        )}
        <MeetingActionHint reason={activeCopyItem.hasContent ? undefined : emptyHint}>
          <Button
            type='button'
            variant='ghost'
            className='w-full justify-start'
            disabled={!activeCopyItem.hasContent}
            onClick={async () => {
              await onCopy();
              setOpen(false);
            }}
          >
            {t(activeCopyItem.labelKey)}
          </Button>
        </MeetingActionHint>
        {onUpload && (
          <Button
            type='button'
            variant='ghost'
            className='w-full justify-start'
            onClick={() => {
              onUpload();
              setOpen(false);
            }}
          >
            {t('document.aiMeeting.import.upload')}
          </Button>
        )}
        {notesSummary}
      </PopoverContent>
    </Popover>
  );
});

AIMeetingMoreMenu.displayName = 'AIMeetingMoreMenu';
