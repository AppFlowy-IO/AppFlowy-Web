import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { AutomationTooltip } from './AutomationTooltip';

export type Item = { id: string; name: string };

/** Says below a list that it could not be read. What was saved stays in the list. */
export function ListError({ retry }: { retry: () => void }) {
  const { t } = useTranslation();

  return (
    <p role='alert' className='text-xs text-text-error'>
      {t('databaseAutomation.listError')}{' '}
      <Button type='button' variant='ghost' onClick={retry}>
        {t('databaseAutomation.retry')}
      </Button>
    </p>
  );
}

export function Select({
  label,
  value,
  options: known,
  change,
  multiple = false,
  allowClear = true,
  loading = false,
  size,
  error,
}: {
  label: string;
  value: string | string[];
  options: Item[];
  change: (ids: string[]) => void;
  multiple?: boolean;
  allowClear?: boolean;
  loading?: boolean;
  size?: number;
  error?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  // Without an entry of its own, the browser would show another one in place of what is saved.
  const saved = Array.from(new Set([value].flat())).filter((id) => id && !known.some((option) => option.id === id));
  const options = [
    ...saved.map((id) => ({ id, name: t(loading ? 'databaseAutomation.loading' : 'databaseAutomation.savedChoice') })),
    ...known,
  ];
  const [cursor, setCursor] = useState<string>();
  const search = useRef({ text: '', time: 0 });
  const index = cursor === undefined ? -1 : options.findIndex((option) => option.id === cursor);

  // Keep the native listbox for touch pickers and assistive technology. On
  // desktop the browser normally replaces the selection unless a modifier is
  // held. Toggle just this option and preserve the field's original list order.
  function toggle(select: HTMLSelectElement, option: HTMLOptionElement) {
    if (select.matches(':disabled') || option.disabled) return;
    const ids = Array.from(select.options)
      .filter((item) => (item === option ? !item.selected : item.selected))
      .map((item) => item.value);

    setCursor(option.value);
    if (ids.length || allowClear) change(ids);
  }

  function navigate(e: KeyboardEvent<HTMLSelectElement>) {
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
    const list = e.currentTarget;
    let next = index;

    switch (e.key) {
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (!e.repeat && index >= 0) toggle(list, list.options[index]);
        return;
      case 'ArrowDown':
      case 'ArrowUp':
        next += e.key === 'ArrowDown' ? 1 : -1;
        break;
      case 'Home':
      case 'End':
        next = e.key === 'Home' ? 0 : options.length - 1;
        break;
      case 'PageDown':
      case 'PageUp':
        next += (size ?? 4) * (e.key === 'PageDown' ? 1 : -1);
        break;
      default: {
        // Native type-ahead also replaces the selection. Move only the cursor.
        if (e.key.length !== 1) return;
        const prefix = e.timeStamp - search.current.time < 500 ? search.current.text : '';
        const text = prefix + e.key.toLocaleLowerCase();

        search.current = { text, time: e.timeStamp };
        next = options.findIndex((option) => option.name.toLocaleLowerCase().startsWith(text));
        if (next === -1) next = index;
      }
    }

    e.preventDefault();
    const item = list.options[Math.max(0, Math.min(next, options.length - 1))];

    if (item) {
      setCursor(item.value);
      item.scrollIntoView?.({ block: 'nearest' });
    }
  }

  const control = (
    <select
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? id : undefined}
      aria-activedescendant={index < 0 ? undefined : id + index}
      data-saved-choice={saved.length > 0 || undefined}
      multiple={multiple}
      size={size}
      className={cn(
        'group min-w-0 max-w-full rounded-300 border bg-surface-primary px-2 py-1',
        !multiple && 'truncate',
        error ? 'border-border-error-thick' : 'border-border-primary'
      )}
      value={value}
      onChange={(e) => {
        if (!allowClear && !e.currentTarget.value) return;
        change(Array.from(e.currentTarget.selectedOptions, (x) => x.value));
      }}
      onMouseDown={(e) => {
        if (!multiple || e.button !== 0 || !(e.target instanceof HTMLOptionElement)) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
      }}
      onClick={(e) => {
        if (multiple && e.target instanceof HTMLOptionElement) toggle(e.currentTarget, e.target);
      }}
      onFocus={(e) => {
        if (multiple) setCursor(e.currentTarget.value || options[0]?.id);
      }}
      onBlur={() => {
        setCursor(undefined);
        search.current.text = '';
      }}
      onKeyDown={multiple ? navigate : undefined}
    >
      {!multiple && (
        <option value='' disabled={!allowClear}>
          —
        </option>
      )}
      {options.map((o, i) => (
        <option
          key={o.id}
          value={o.id}
          id={multiple ? id + i : undefined}
          className={
            index === i
              ? 'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-border-theme-thick'
              : undefined
          }
        >
          {o.name}
        </option>
      ))}
    </select>
  );

  return (
    <>
      {/* WebKit propagates the longest native option's width to the dialog
          even when the closed select itself is already ellipsized. */}
      <label className={cn('flex min-w-0 flex-col gap-1 text-sm', !multiple && 'overflow-clip')}>
        {label}
        {multiple ? (
          control
        ) : (
          <AutomationTooltip label={options.find((item) => item.id === value)?.name || ''}>{control}</AutomationTooltip>
        )}
      </label>
      {error && (
        <p id={id} role='alert' className='text-xs text-text-error'>
          {error}
        </p>
      )}
    </>
  );
}
