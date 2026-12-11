import { useEffect, useId, useRef, useState } from 'react';

import { ReactComponent as ChatIcon } from '@/assets/icons/chat_suggestion.svg';
import { Button } from '@/components/ui/button';
import { CheckboxIndicator } from '@/components/ui/checkbox-indicator';
import { cn } from '@/lib/utils';

type MessageAction<T extends string> = {
  id: T;
  label: string;
  variant?: 'default' | 'outline' | 'ghost';
  requiresSelection?: boolean;
};

type PageOption = { id: string; label: string; workspaceId: string };

interface InteractiveMessageProps<T extends string> {
  title: string;
  description?: string;
  pages?: PageOption[];
  actions: MessageAction<T>[];
  onAction: (id: T, selected: string[]) => void;
  disabled?: boolean;
  quickReplies?: boolean;
  focusOnMount?: boolean;
  testId?: string;
}

/** Renders assistant choices as native controls. The caller owns the allowed actions. */
export function InteractiveMessage<T extends string>({
  title, description, pages, actions, onAction, disabled, quickReplies, focusOnMount, testId,
}: InteractiveMessageProps<T>) {
  const titleId = useId();
  const descriptionId = useId();
  const group = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(() => new Set(pages?.map(({ id }) => id)));

  useEffect(() => {
    if (focusOnMount) group.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  return (
    <div
      ref={group}
      role='group'
      aria-labelledby={titleId}
      aria-busy={disabled || undefined}
      aria-describedby={description ? descriptionId : undefined}
      data-testid={testId}
      tabIndex={focusOnMount ? -1 : undefined}
      className='flex min-w-0 flex-col items-start gap-2 text-text-primary outline-none'
    >
      <p id={titleId} className='whitespace-pre-wrap break-words text-sm font-medium'>{title}</p>
      {description && <p id={descriptionId} className='text-sm text-text-secondary'>{description}</p>}
      {pages && (
        <ul className='min-w-0 max-w-full space-y-1'>
          {pages.map(({ id, label, workspaceId }) => (
            <li key={id} className='flex items-center gap-2 py-1 text-sm'>
              <span className='relative inline-flex h-6 w-6 shrink-0 items-center justify-center'>
                <input
                  type='checkbox'
                  aria-label={label}
                  checked={selected.has(id)}
                  disabled={disabled}
                  className='peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed forced-colors:appearance-auto forced-colors:opacity-100'
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;

                    setSelected((previous) => {
                      const next = new Set(previous);

                      if (checked) next.add(id);
                      else next.delete(id);
                      return next;
                    });
                  }}
                />
                <CheckboxIndicator
                  checked={selected.has(id)}
                  className={cn(
                    'pointer-events-none rounded-200 peer-focus-visible:ring-2 peer-focus-visible:ring-border-theme-thick peer-disabled:opacity-50 forced-colors:hidden',
                    !disabled && !selected.has(id) && 'peer-hover:text-border-primary-hover'
                  )}
                />
              </span>
              <a
                className='break-words text-text-action underline underline-offset-2 hover:text-text-action-hover'
                href={`/app/${encodeURIComponent(workspaceId)}/${encodeURIComponent(id)}`}
                target='_blank'
                rel='noopener noreferrer'
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className={quickReplies ? 'flex w-full flex-col items-start gap-1' : 'flex flex-wrap gap-2'}>
        {actions.map(({ id, label, requiresSelection, variant }) => (
          <Button
            key={id}
            type='button'
            size='sm'
            variant={variant}
            disabled={disabled || (requiresSelection && !selected.size)}
            className='max-w-full justify-start whitespace-normal break-words text-start focus-visible:ring-2 focus-visible:ring-border-theme-thick'
            onClick={() => onAction(id, Array.from(selected))}
          >
            {quickReplies && <ChatIcon aria-hidden='true' className='h-5 w-5 text-fill-theme-thick' />}
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
