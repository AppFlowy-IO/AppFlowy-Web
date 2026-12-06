import TextareaAutosize from '@mui/material/TextareaAutosize';
import { forwardRef, useState } from 'react';

export const DriveCaption = forwardRef<
  HTMLTextAreaElement,
  {
    value: string;
    readOnly: boolean;
    label: string;
    placeholder: string;
    onChange: (value: string) => void;
  }
>(({ value, readOnly, label, placeholder, onChange }, ref) => {
  // Slate publishes node changes after the input event. Keep the draft in
  // sync immediately so React doesn't restore the previous text and caret.
  const [draft, setDraft] = useState(value);
  const [lastValue, setLastValue] = useState(value);

  // Reconcile document edits before committing the textarea. A passive effect
  // can run after the next keystroke and overwrite its newer draft/selection.
  if (value !== lastValue) {
    setLastValue(value);
    setDraft(value);
  }

  return (
    <TextareaAutosize
      ref={ref}
      contentEditable={false}
      readOnly={readOnly}
      className='drive-caption'
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      onChange={(event) => {
        const next = event.target.value;

        setDraft(next);
        onChange(next);
      }}
      // Slate cancels third clicks. Keep caption selection local, while ordinary
      // clicks still reach outside-click listeners (for example, the AI composer).
      onMouseDown={(event) => {
        if (event.detail >= 3) event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.detail === 3) event.currentTarget.select();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onCompositionStart={(event) => event.stopPropagation()}
      onCompositionEnd={(event) => event.stopPropagation()}
    />
  );
});

DriveCaption.displayName = 'DriveCaption';
