import { ChangeEvent, useCallback, useState } from 'react';

import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { isUnfinishedNumber, parseNumberInput } from '@/application/database-yjs/fields/number/parse';

const PLAIN_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;

/** The plain number of a text: '' if the text is empty, null if it is not a number. */
function readNumber(text: string): string | null {
  const typed = text.trim();

  if (typed === '' || PLAIN_NUMBER.test(typed)) return typed;
  // Only the format of the rupee reads 1,23,456.
  return parseNumberInput(typed) ?? parseNumberInput(typed, NumberFormat.Rupee);
}

/**
 * Lets the input of a number filter read a text like a Number cell: 2,500 and
 * $2,500.00 are 2500. The filter gets the plain number, which every app can
 * read, and the input keeps the typed text until it loses the focus. An edit
 * that cannot become a number is rejected, as on desktop.
 */
export function useNumberFilterDraft({ value, updateValue }: { value: string; updateValue: (value: string) => void }) {
  const [draft, setDraft] = useState<{ text: string; value: string } | null>(null);
  // A new value from elsewhere replaces the typed text.
  const shown = draft?.value === value ? draft.text : value;

  const onChange = useCallback(
    ({ target: input }: ChangeEvent<HTMLInputElement>) => {
      const text = input.value;
      const number = readNumber(text);

      // An older version could save any text. It can be edited until it is a number.
      if (number === null && !isUnfinishedNumber(text) && readNumber(value) !== null) {
        const caret = Math.max(0, (input.selectionStart ?? text.length) - (text.length - shown.length));

        // React would put the previous text back, too, but with the caret at its end.
        input.value = shown;
        input.setSelectionRange(caret, caret);
        return;
      }

      const next = number ?? value;

      setDraft({ text, value: next });
      if (next !== value) updateValue(next);
    },
    [shown, updateValue, value]
  );

  const onBlur = useCallback(() => setDraft(null), []);

  return { value: shown, onChange, onBlur };
}
