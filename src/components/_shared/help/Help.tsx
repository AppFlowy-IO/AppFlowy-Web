import { Button, Divider, Portal } from '@mui/material';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';

import { WEB_CLIENT_VERSION } from '@/application/compatibility/client-version';
import { ReactComponent as BugIcon } from '@/assets/icons/bug.svg';
import { ReactComponent as FeedbackIcon } from '@/assets/icons/feedback.svg';
import { ReactComponent as SupportIcon } from '@/assets/icons/help.svg';
import { ReactComponent as DocumentationIcon } from '@/assets/icons/help_&_documentation.svg';
import { ReactComponent as MoonIcon } from '@/assets/icons/moon.svg';
import { ReactComponent as WhatsNewIcon } from '@/assets/icons/star.svg';
import { ReactComponent as SunIcon } from '@/assets/icons/sun.svg';
import { notify } from '@/components/_shared/notify';
import { useEvaOwnsSupport } from '@/components/app/contexts/MeetingChatPeek';
import { ThemeModeContext } from '@/components/main/useAppThemeMode';
import { Button as ActionButton } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { copyTextToClipboard } from '@/utils/copy';

// Only pages with an active Eva host can replace the floating help button.
export default function Help() {
  const inEva = useEvaOwnsSupport();

  if (inEva) return null;
  return (
    <Portal>
      <div className='fixed bottom-6 right-6 py-2'>
        <SupportMenu placement='floating' />
      </div>
    </Portal>
  );
}

type SupportMenuProps =
  | { placement: 'floating' | 'chat'; open?: never; onOpenChange?: never }
  | { placement: 'skills'; open: boolean; onOpenChange: (open: boolean) => void };

export function SupportMenu({ placement, open, onOpenChange }: SupportMenuProps) {
  const { t } = useTranslation();
  const label = t('questionBubble.help');
  const floating = placement === 'floating';
  const row = placement === 'skills';

  return (
    <Popover modal open={open} onOpenChange={onOpenChange}>
      {row ? (
        <PopoverTrigger asChild>
          <ActionButton type='button' variant='ghost' size='sm' className='w-full justify-start px-2 max-sm:h-10'>
            <SupportIcon aria-hidden className='h-4 w-4 text-icon-primary' />
            {label}
          </ActionButton>
        </PopoverTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <ActionButton
                type='button'
                aria-label={label}
                size='icon'
                variant='ghost'
                className={floating ? 'h-9 w-9 rounded-full border border-border-primary bg-surface-primary shadow-md hover:bg-surface-primary-hover' : undefined}
              >
                <SupportIcon aria-hidden className={floating ? 'h-5 w-5' : 'h-4 w-4'} />
              </ActionButton>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      )}
      <PopoverContent
        aria-label={label}
        side={row ? 'left' : floating ? 'top' : 'bottom'}
        align='end'
        className='max-h-[var(--radix-popover-content-available-height)] overflow-y-auto'
        onKeyDown={(event) => event.stopPropagation()}
      >
        <HelpContent />
      </PopoverContent>
    </Popover>
  );
}

function HelpContent() {
  const { t } = useTranslation();
  const { isDark, setDark } = useContext(ThemeModeContext) || {};

  return (
    <div className={'flex h-fit w-[240px] flex-col gap-1 p-2'}>
      <Button
        color={'inherit'}
        variant={'text'}
        className={'justify-start'}
        startIcon={isDark ? <SunIcon /> : <MoonIcon />}
        onClick={() => setDark?.(!isDark)}
      >
        {isDark ? t('settings.appearance.themeMode.light') : t('settings.appearance.themeMode.dark')}
      </Button>
      <Button
        component={'a'}
        target='_blank'
        href={'https://www.appflowy.com/what-is-new'}
        className={'justify-start'}
        color={'inherit'}
        startIcon={<WhatsNewIcon />}
        variant={'text'}
      >
        {t('questionBubble.whatsNew')}
      </Button>
      <Button
        component={'a'}
        href={'https://appflowy.com/guide/getting-started-with-appflowy'}
        className={'justify-start'}
        target='_blank'
        color={'inherit'}
        startIcon={<DocumentationIcon />}
        variant={'text'}
      >
        {t('questionBubble.documentation')}
      </Button>
      <Button
        component={'a'}
        href={'https://discord.gg/9Q2xaN37tV'}
        className={'justify-start'}
        target='_blank'
        color={'inherit'}
        startIcon={<SupportIcon />}
        variant={'text'}
      >
        {t('questionBubble.help')}
      </Button>
      <Button
        onClick={() => {
          const info = {
            platform: 'web',
            url: window.location.href,
            userAgent: navigator.userAgent,
          };

          void copyTextToClipboard(JSON.stringify(info, null, 2));
          notify.success(t('questionBubble.debug.success'));
        }}
        className={'justify-start'}
        color={'inherit'}
        startIcon={<BugIcon />}
        variant={'text'}
      >
        {t('questionBubble.debug.name')}
      </Button>
      <Button
        component={'a'}
        target='_blank'
        href={'https://github.com/AppFlowy-IO/AppFlowy-Web/issues/new/choose'}
        className={'justify-start'}
        color={'inherit'}
        startIcon={<FeedbackIcon />}
        variant={'text'}
      >
        {t('questionBubble.feedback')}
      </Button>

      <Divider />
      <Button
        size={'small'}
        target='_blank'
        component={'a'}
        href={'https://forum.appflowy.io/'}
        className={'justify-start text-text-secondary'}
        color={'inherit'}
        variant={'text'}
      >
        Community Forum
      </Button>
      <Button
        size={'small'}
        component={'a'}
        target='_blank'
        href={'https://x.com/appflowy'}
        className={'justify-start text-text-secondary'}
        color={'inherit'}
        variant={'text'}
      >
        Twitter - @appflowy
      </Button>
      <Button
        size={'small'}
        component={'a'}
        target='_blank'
        href={'https://www.reddit.com/r/AppFlowy/'}
        className={'justify-start text-text-secondary'}
        color={'inherit'}
        variant={'text'}
      >
        Reddit - r/appflowy
      </Button>
      <Divider />
      <p className='select-text break-words px-1.5 py-1 text-xs leading-[18px] text-text-secondary'>
        AppFlowy Web {WEB_CLIENT_VERSION}
      </p>
    </div>
  );
}
