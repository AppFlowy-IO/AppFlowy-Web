import { createContext, lazy, ReactNode, Suspense, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { promptHistoryKey, remainingDisplay, saveHistory } from './prompt-history';

// An account sees a notice a few times at most, and this provider wraps every route.
const FeaturePromptNotice = lazy(() => import('./FeaturePromptNotice'));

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

/** What launched the action: where a tooltip points, and what gets the focus back. */
export interface PromptTrigger {
  virtualRef: { current: { getBoundingClientRect: () => DOMRect } };
  returnFocus: Element | null;
}

function captureTrigger(element?: Element | null): PromptTrigger | undefined {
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

interface PromptRequest {
  id: number;
  prompt: FeaturePrompt;
  key: string;
  trigger?: PromptTrigger;
  resolve: (proceed: boolean) => void;
}

export function FeaturePromptProvider({ userId, scope, children }: {
  userId?: string;
  /** A change, such as navigation, closes an open notice and cancels its action. */
  scope?: string;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState<PromptRequest | null>(null);
  const pending = useRef<PromptRequest | null>(null);
  const lastId = useRef(0);
  // Not the scope: every component that asks for notices renders again with this value.
  const owner = useMemo(() => ({ userId }), [userId]);
  const mountedOwner = useRef<typeof owner>();

  useLayoutEffect(() => {
    mountedOwner.current = owner;
    setVisible(null);
    return () => {
      mountedOwner.current = undefined;
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, [owner, scope]);

  const request = useCallback<RequestPrompt>((prompt, element) => {
    // An action that another account started stops here.
    if (mountedOwner.current !== owner || pending.current) return false;
    const { userId } = owner;

    if (!userId || prompt.maxShows === 0) return true;
    const limit = prompt.maxShows;
    const key = promptHistoryKey(userId, prompt.id, prompt.revision);

    if (!remainingDisplay(key, limit)) return true;
    const trigger = captureTrigger(element ?? (document.activeElement !== document.body ? document.activeElement : null));

    return new Promise<boolean>((resolve) => {
      const next = { id: ++lastId.current, prompt, key, trigger, resolve };

      pending.current = next;
      const open = () => {
        if (pending.current !== next) return;
        if (!remainingDisplay(key, limit, true)) {
          pending.current = null;
          resolve(true);
          return;
        }

        setVisible(next);
      };

      // Reserve the last display once even when two tabs act at the same time.
      if (navigator.locks && limit !== 'always') void navigator.locks.request(key, open).catch(open);
      else open();
    });
  }, [owner]);

  const finish = (proceed: boolean, remember = false) => {
    if (!visible || pending.current !== visible) return;
    if (proceed && remember) saveHistory(visible.key, 'dismissed');
    pending.current = null;
    setVisible(null);
    visible.resolve(proceed);
  };

  return (
    <PromptContext.Provider value={request}>
      {children}
      {visible && (
        // The notice only informs, so the action continues when its code cannot be loaded.
        <ErrorBoundary key={visible.id} fallback={null} onError={() => finish(true)}>
          <Suspense fallback={null}>
            <FeaturePromptNotice prompt={visible.prompt} trigger={visible.trigger} onFinish={finish} />
          </Suspense>
        </ErrorBoundary>
      )}
    </PromptContext.Provider>
  );
}
