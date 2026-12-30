import { forwardRef, memo, useContext, useRef, useState, type Ref } from 'react';

import { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { FieldId } from '@/application/types';
import { useSaveOnRemoval } from '@/components/database/components/cell/useSaveOnRemoval';
import { DatabaseTextInput } from '@/components/database/components/template/TemplateTextInput';
import { TemplateParentContext } from '@/components/database/components/template/TemplateParentContext';
import { isDatabaseHistoryHotkey } from '@/components/database/hooks/useDatabaseRowHistoryHotkeys';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

const isEnterHotkey = createHotkey(HOT_KEY_NAME.ENTER);
const isEscapeHotkey = createHotkey(HOT_KEY_NAME.ESCAPE);

function TextCellEditing(
  {
    templateStyle,
    defaultValue = '',
    placeholder,
    rowId,
    fieldId,
    onExit,
    onChange,
  }: {
    templateStyle?: boolean;
    defaultValue?: string;
    rowId: string;
    fieldId: FieldId;
    placeholder?: string;
    onExit?: () => void;
    onChange?: (value: string) => void;
  },
  ref: Ref<HTMLTextAreaElement>
) {
  const onUpdateCell = useUpdateCellDispatch(rowId, fieldId);
  const inTemplate = useContext(TemplateParentContext)?.draft?.rowId === rowId;

  const [inputValue, setInputValue] = useState<string>(defaultValue);
  const [prevDefaultValue, setPrevDefaultValue] = useState<string>(defaultValue);

  // Reconcile external value changes (undo/redo, remote sync) during render
  // instead of in an effect, avoiding an extra commit + paint of the stale
  // value. A dirty local draft still owns the editor until it is committed.
  if (defaultValue !== prevDefaultValue) {
    const wasClean = inputValue === prevDefaultValue;

    setPrevDefaultValue(defaultValue);

    if (wasClean) {
      setInputValue(defaultValue);
    }
  }

  // Typed, and not saved yet.
  const isUnsaved = useRef(false);
  const save = () => {
    if (isUnsaved.current && !inTemplate && inputValue !== defaultValue) {
      void onUpdateCell(inputValue);
    }

    isUnsaved.current = false;
  };

  useSaveOnRemoval(rowId, fieldId, save);

  return (
    <DatabaseTextInput
      templateStyle={templateStyle}
      ref={ref}
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      value={inputValue}
      onValueChange={(value) => {
        isUnsaved.current = true;
        setInputValue(value);
        // The dialog can close on Escape capture or backdrop pointer-down,
        // before blur. Keep its private row current, as the title does.
        if (inTemplate) void onUpdateCell(value);
        onChange?.(value);
      }}
      onKeyDown={(e) => {
        const isHistoryHotkey = isDatabaseHistoryHotkey(e.nativeEvent);

        if (!isHistoryHotkey || inputValue !== defaultValue) {
          e.stopPropagation();
        }

        if (isEnterHotkey(e.nativeEvent) || isEscapeHotkey(e.nativeEvent)) {
          save();
          onExit?.();
        }
      }}
      onBlur={() => {
        save();
        onExit?.();
      }}
      placeholder={placeholder}
      data-database-history-hotkeys={inputValue === defaultValue ? 'true' : undefined}
      data-unsaved={inputValue !== defaultValue || undefined}
      variant={'ghost'}
      size={'sm'}
      className={'w-full rounded-none  px-0 text-text-primary'}
    />
  );
}

export default memo(forwardRef(TextCellEditing));
