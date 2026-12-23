import { useId, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

import type { FeaturePrompt, PromptTrigger } from './FeaturePromptProvider';

// MUI keeps keyboard focus inside its active modal. Portal into its focus scope
// so the two libraries agree on which controls can receive focus.
function activeModalContainer() {
  const modals = document.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden):not([aria-hidden="true"])');

  return modals[modals.length - 1]?.querySelector<HTMLElement>(':scope > [tabindex="-1"]') ?? undefined;
}

export default function FeaturePromptNotice({ prompt, trigger, onFinish }: {
  prompt: FeaturePrompt;
  trigger?: PromptTrigger;
  onFinish: (proceed: boolean, remember?: boolean) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  const [remember, setRemember] = useState(false);
  const [container, setContainer] = useState(activeModalContainer);

  useLayoutEffect(() => {
    if (!container) return;
    // A menu which launched the action may finish its exit animation while the notice is open.
    const observer = new MutationObserver(() => {
      if (!container.isConnected) setContainer(activeModalContainer());
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [container]);

  const cancelOnClose = (open: boolean) => {
    if (!open) onFinish(false);
  };

  const restoreFocus = (event: Event) => {
    event.preventDefault();
    const target = trigger?.returnFocus;

    if (target instanceof HTMLElement && target.isConnected &&
      (document.activeElement === document.body || !document.activeElement?.isConnected)) {
      target.focus({ preventScroll: true });
    }
  };

  const rememberChoice = prompt.rememberLabel && (
    <label className='flex items-center gap-2 text-sm text-text-primary'>
      <input
        type='checkbox'
        className='h-4 w-4 accent-fill-theme-thick'
        checked={remember}
        onChange={(event) => setRemember(event.target.checked)}
      />
      {prompt.rememberLabel}
    </label>
  );
  const actions = (
    <>
      <Button type='button' variant='ghost' onClick={() => onFinish(false)}>{t('button.cancel')}</Button>
      <Button type='button' onClick={() => onFinish(true, remember)}>{t('web.continue')}</Button>
    </>
  );

  if (prompt.presentation === 'tooltip' && trigger) {
    return (
      <Popover modal open onOpenChange={cancelOnClose}>
        <PopoverAnchor virtualRef={trigger.virtualRef} />
        <PopoverContent
          container={container}
          align='start'
          side='bottom'
          sideOffset={6}
          collisionPadding={8}
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          className='z-[1500] grid w-80 max-w-[calc(100vw-1rem)] gap-2 p-3'
          onCloseAutoFocus={restoreFocus}
        >
          <p id={titleId} className='text-sm font-medium text-text-primary'>{prompt.title}</p>
          <p id={descriptionId} className='text-sm text-text-secondary'>{prompt.description}</p>
          {rememberChoice}
          <div className='flex justify-end gap-2'>{actions}</div>
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <Dialog open onOpenChange={cancelOnClose}>
      <DialogContent
        container={container}
        size='sm'
        className='z-[1500]'
        overlayClassName='z-[1499]'
        showCloseButton={false}
        onCloseAutoFocus={restoreFocus}
      >
        <DialogHeader>
          <DialogTitle>{prompt.title}</DialogTitle>
          <DialogDescription>{prompt.description}</DialogDescription>
        </DialogHeader>
        {rememberChoice}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
