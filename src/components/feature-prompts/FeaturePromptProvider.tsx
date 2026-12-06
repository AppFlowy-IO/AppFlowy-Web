import { createContext, ReactNode, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

import { promptHistoryKey, remainingDisplay, saveHistory } from './prompt-history';

export interface FeaturePrompt {
  /** Actions with the same id and revision share a display limit. */
  id: string;
  revision?: string;
  maxShows: number | 'always';
  presentation: 'dialog' | 'tooltip';
  title: string;
  description: ReactNode;
  /** Optional choice to skip the remaining displays for this revision. */
  rememberLabel?: string;
}

type RequestPrompt = (prompt: FeaturePrompt, trigger?: Element | null) => boolean | Promise<boolean>;
const PromptContext = createContext<RequestPrompt>(() => true);

/** True continues the action. A displayed notice resolves only when the user responds. */
export const useFeaturePrompt = () => useContext(PromptContext);

// Keep synchronous menu and keyboard handlers synchronous when the prompt is already satisfied.
export function runAfterFeaturePrompt(decision: ReturnType<RequestPrompt>, action: () => void) {
  if (typeof decision === 'boolean') {
    if (decision) action();
  } else {
    void decision.then((allowed) => { if (allowed) action(); });
  }
}

function captureTrigger(element?: Element | null) {
  if (!element) return;
  // A selected menu item can unmount before the notice opens.
  const rect = element.getBoundingClientRect();
  const triggerId = element.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  const returnFocus = triggerId ? document.getElementById(triggerId) : element;

  return {
    virtualRef: { current: { getBoundingClientRect: () => element.isConnected ? element.getBoundingClientRect() : rect } },
    returnFocus,
  };
}

// MUI keeps keyboard focus inside its active modal. Portal into its focus scope
// so the two libraries agree on which controls can receive focus.
function activeModalContainer() {
  const modals = document.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden):not([aria-hidden="true"])');

  return modals[modals.length - 1]?.querySelector<HTMLElement>(':scope > [tabindex="-1"]') ?? undefined;
}

interface PromptRequest {
  prompt: FeaturePrompt;
  key: string;
  trigger: ReturnType<typeof captureTrigger>;
  resolve: (proceed: boolean) => void;
}

export function FeaturePromptProvider({ userId, scope, children }: {
  userId?: string;
  /** Navigation or a change of account cancels the previous action. */
  scope?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  const [visible, setVisible] = useState<PromptRequest | null>(null);
  const [remember, setRemember] = useState(false);
  const [container, setContainer] = useState<HTMLElement>();
  const pending = useRef<PromptRequest | null>(null);
  const owner = useMemo(() => ({ userId, scope }), [userId, scope]);
  const mountedOwner = useRef<typeof owner>();

  useLayoutEffect(() => {
    mountedOwner.current = owner;
    setVisible(null);
    return () => {
      mountedOwner.current = undefined;
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, [owner]);

  useLayoutEffect(() => {
    if (!visible || !container) return;
    // A menu which launched the action may finish its exit animation while the notice is open.
    const observer = new MutationObserver(() => {
      if (!container.isConnected) setContainer(activeModalContainer());
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [container, visible]);

  const request = useCallback<RequestPrompt>((prompt, element) => {
    if (mountedOwner.current !== owner || pending.current) return false;
    if (!userId || prompt.maxShows === 0) return true;
    const limit = prompt.maxShows;
    const key = promptHistoryKey(userId, prompt.id, prompt.revision);

    if (!remainingDisplay(key, limit)) return true;
    const trigger = captureTrigger(element ?? (document.activeElement !== document.body ? document.activeElement : null));

    return new Promise<boolean>((resolve) => {
      const next = { prompt, key, trigger, resolve };

      pending.current = next;
      const open = () => {
        if (pending.current !== next) return;
        if (!remainingDisplay(key, limit, true)) {
          pending.current = null;
          resolve(true);
          return;
        }

        setContainer(activeModalContainer());
        setRemember(false);
        setVisible(next);
      };

      // Reserve the last display once even when two tabs act at the same time.
      if (navigator.locks && limit !== 'always') void navigator.locks.request(key, open).catch(open);
      else open();
    });
  }, [userId, owner]);

  const finish = (proceed: boolean) => {
    if (!visible || pending.current !== visible) return;
    if (proceed && remember) saveHistory(visible.key, 'dismissed');
    pending.current = null;
    setVisible(null);
    visible.resolve(proceed);
  };

  const restoreFocus = (event: Event) => {
    event.preventDefault();
    const target = visible?.trigger?.returnFocus;

    if (target instanceof HTMLElement && target.isConnected &&
      (document.activeElement === document.body || !document.activeElement?.isConnected)) {
      target.focus({ preventScroll: true });
    }
  };

  const rememberChoice = visible?.prompt.rememberLabel && (
    <label className='flex items-center gap-2 text-sm text-text-primary'>
      <input
        type='checkbox'
        className='h-4 w-4 accent-fill-theme-thick'
        checked={remember}
        onChange={(event) => setRemember(event.target.checked)}
      />
      {visible.prompt.rememberLabel}
    </label>
  );
  const actions = visible && (
    <>
      <Button type='button' variant='ghost' onClick={() => finish(false)}>{t('button.cancel')}</Button>
      <Button type='button' onClick={() => finish(true)}>{t('web.continue')}</Button>
    </>
  );

  return (
    <PromptContext.Provider value={request}>
      {children}
      {visible && (visible.prompt.presentation === 'tooltip' && visible.trigger ? (
        <Popover modal open onOpenChange={(open) => { if (!open) finish(false); }}>
          <PopoverAnchor virtualRef={visible.trigger.virtualRef} />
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
            <p id={titleId} className='text-sm font-medium text-text-primary'>{visible.prompt.title}</p>
            <p id={descriptionId} className='text-sm text-text-secondary'>{visible.prompt.description}</p>
            {rememberChoice}
            <div className='flex justify-end gap-2'>{actions}</div>
          </PopoverContent>
        </Popover>
      ) : (
        <Dialog open onOpenChange={(open) => { if (!open) finish(false); }}>
          <DialogContent
            container={container}
            size='sm'
            className='z-[1500]'
            overlayClassName='z-[1499]'
            showCloseButton={false}
            onCloseAutoFocus={restoreFocus}
          >
            <DialogHeader>
              <DialogTitle>{visible.prompt.title}</DialogTitle>
              <DialogDescription>{visible.prompt.description}</DialogDescription>
            </DialogHeader>
            {rememberChoice}
            <DialogFooter>{actions}</DialogFooter>
          </DialogContent>
        </Dialog>
      ))}
    </PromptContext.Provider>
  );
}
