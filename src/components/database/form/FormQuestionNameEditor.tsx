import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseFields, useDatabaseView } from '@/application/database-yjs/context';
import { useUpdatePropertyNameDispatch } from '@/application/database-yjs/dispatch';
import { readFormLayoutSnapshot } from '@/application/database-yjs/form-questions';
import { YjsDatabaseKey } from '@/application/types';
import { Input } from '@/components/ui/input';

interface EditorProps {
  name: string;
  questionId: string;
  canWriteRef: RefObject<boolean>;
}

export function FormQuestionNameEditor({ children, ...props }: EditorProps & { children: ReactNode }) {
  const [originalName, setOriginalName] = useState<string | null>(null);
  const returnFocus = useRef(false);

  if (originalName !== null) {
    return (
      <QuestionNameInput
        {...props}
        name={originalName}
        onClose={(fromKeyboard) => {
          returnFocus.current = fromKeyboard;
          setOriginalName(null);
        }}
      />
    );
  }

  return (
    <button
      type='button'
      ref={(button) => {
        if (button && returnFocus.current) {
          returnFocus.current = false;
          button.focus();
        }
      }}
      className='max-w-full cursor-text rounded text-left [overflow-wrap:anywhere] focus-visible:outline-border-theme-thick'
      onClick={() => setOriginalName(props.name)}
    >
      {children}
    </button>
  );
}

function QuestionNameInput({
  name,
  questionId,
  canWriteRef,
  onClose,
}: EditorProps & { onClose: (fromKeyboard: boolean) => void }) {
  const { t } = useTranslation();
  const fields = useDatabaseFields();
  const view = useDatabaseView();
  const rename = useUpdatePropertyNameDispatch(questionId);
  const draft = useRef<string | null>(null);

  // Bind the edit to the field and view where it began. A tab switch can
  // unmount a focused input without blur, and a collaborator can remove it.
  const [commit] = useState(() => () => {
    const value = draft.current;

    draft.current = null;
    if (value === null || value === name || !canWriteRef.current) return;
    const field = fields?.get(questionId);

    if (!field || field.get(YjsDatabaseKey.name) === value) return;
    if (!readFormLayoutSnapshot(view).questions.some((q) => q.fieldId === questionId)) return;
    rename(value);
  });

  useEffect(() => commit, [commit]);

  return (
    <Input
      autoFocus
      aria-label={t('board.propertyName')}
      defaultValue={name}
      className='h-auto flex-1 cursor-text px-1 py-0 text-base font-bold leading-[22px]'
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        draft.current = event.currentTarget.value;
      }}
      onMouseDownCapture={(event) => event.stopPropagation()}
      onBlur={() => {
        commit();
        onClose(false);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') draft.current = null;
        commit();
        onClose(true);
      }}
    />
  );
}
