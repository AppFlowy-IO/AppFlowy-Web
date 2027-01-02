import { ReactComponent as StopIcon } from '@/assets/icons/ai_stop_answering.svg';
import { ReactComponent as SendIcon } from '@/assets/icons/filled_round_arrow_up.svg';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { Button } from '@/components/ui/button';

import type { ComponentProps } from 'react';

type SubmitControlProps = Pick<ComponentProps<'button'>, 'onClick' | 'disabled' | 'aria-keyshortcuts'> & {
  state: 'send' | 'sending' | 'stop';
  'aria-label': string;
};

/** Keep conversation state and request ownership in the calling chat. */
export function ChatSubmitControl({ state, ...props }: SubmitControlProps) {
  const Icon = state === 'stop' ? StopIcon : SendIcon;

  return (
    <Button type='button' size='icon' variant='link' className='p-0 text-fill-theme-thick' {...props}>
      {state === 'sending' ? <LoadingDots aria-hidden /> : <Icon className='h-7 w-7' aria-hidden />}
    </Button>
  );
}
