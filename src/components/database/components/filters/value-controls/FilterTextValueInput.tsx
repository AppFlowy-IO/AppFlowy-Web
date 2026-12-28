import { ChangeEvent, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useDebouncedFilterInput } from '@/components/database/components/filters/hooks/useDebouncedFilterInput';
import { useNumberFilterDraft } from '@/components/database/components/filters/hooks/useNumberFilterDraft';
import { Input } from '@/components/ui/input';

export interface FilterTextValueInputProps {
  /** The filter (and what the draft belongs to: a change of either resets the draft). */
  filterId: string;
  fieldId: string;
  content: string;
  /** A number filter: a text is read like in a Number cell, and other edits are rejected. */
  numeric?: boolean;
  /** 50% is 0.5, as in a Percent property. Otherwise a number filter rejects the sign. */
  percentAsFraction?: boolean;
  /** The debounced value; also flushed when the input unmounts. */
  onChange: (content: string) => void;
  /** How long the input waits after the last key; a saved filter's 500 ms by default. */
  debounceMs?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  'data-testid'?: string;
  'data-field-type'?: number;
}

/**
 * The text value of a filter (text, URL, number): a debounced input. Shared
 * by the view filter menus and the dashboard's global filter editor.
 */
export function FilterTextValueInput({
  filterId,
  fieldId,
  content,
  numeric = false,
  percentAsFraction,
  onChange,
  debounceMs,
  disabled,
  autoFocus,
  ...attributes
}: FilterTextValueInputProps) {
  const { t } = useTranslation();
  // A flush without a pending edit carries no content: like the view filter updater, ignore it.
  const updateFilter = useCallback(
    ({ content }: { content?: string }) => {
      if (typeof content === 'string') onChange(content);
    },
    [onChange]
  );
  const text = useDebouncedFilterInput({ content, filterId, fieldId, updateFilter, debounceMs });
  const number = useNumberFilterDraft({ ...text, percentAsFraction });
  const input = numeric
    ? number
    : { value: text.value, onChange: (event: ChangeEvent<HTMLInputElement>) => text.updateValue(event.target.value) };

  return (
    <Input
      {...attributes}
      {...input}
      autoFocus={autoFocus}
      disabled={disabled}
      spellCheck={false}
      size={'sm'}
      inputMode={numeric ? 'decimal' : undefined}
      placeholder={t('grid.settings.typeAValue')}
    />
  );
}

export default FilterTextValueInput;
