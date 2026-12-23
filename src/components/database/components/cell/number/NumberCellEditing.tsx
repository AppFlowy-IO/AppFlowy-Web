import React, { forwardRef, memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { parseNumberInput } from '@/application/database-yjs/fields/number/parse';
import { FieldId } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

function NumberCellEditing ({
  defaultValue,
  rowId,
  fieldId,
  onExit,
}: {
  defaultValue: string;
  rowId: string;
  fieldId: FieldId;
  onExit?: () => void;
}, ref: React.Ref<HTMLTextAreaElement>) {
  const { t } = useTranslation();
  const onUpdateCell = useUpdateCellDispatch(rowId, fieldId);

  const [inputValue, setInputValue] = useState<string>(defaultValue);

  const commit = useCallback((keepInvalidInput: boolean) => {
    if (inputValue !== defaultValue) {
      const decimal = inputValue.trim() === '' ? '' : parseNumberInput(inputValue);

      if (decimal === null) {
        notify.error(t('board.numberGrouping.invalidNumber', 'Enter a number. Decimals are allowed.'));
        if (keepInvalidInput) return;
      } else {
        void onUpdateCell(decimal);
      }
    }

    onExit?.();
  }, [defaultValue, inputValue, onExit, onUpdateCell, t]);

  return (
    <TextareaAutosize
      ref={ref}
      onMouseDown={e => {
        e.stopPropagation();
      }}
      autoFocus
      value={inputValue}
      onChange={e => {
        setInputValue(e.target.value);
      }}
      onKeyDown={e => {
        if (createHotkey(HOT_KEY_NAME.ENTER)(e.nativeEvent)) {
          e.stopPropagation();
          e.preventDefault();
          commit(true);
        } else if (createHotkey(HOT_KEY_NAME.ESCAPE)(e.nativeEvent)) {
          e.stopPropagation();
          onExit?.();
        }
      }}
      onBlur={() => commit(false)}
      variant={'ghost'}
      size={'sm'}
      className={'w-full px-0 rounded-none'}
    />
  );
}

export default memo(forwardRef(NumberCellEditing));
