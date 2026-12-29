import TextareaAutosize from '@mui/material/TextareaAutosize';
import { forwardRef, useState } from 'react';
import { Element, Path, Text } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, YjsEditorKey } from '@/application/types';

import './block-caption.scss';

function isEmptyParagraph(node: Element) {
  if (node.type !== BlockType.Paragraph || node.children.length !== 1) return false;
  const [content] = node.children;

  if (!Element.isElement(content) || content.type !== YjsEditorKey.text || content.children.length !== 1) return false;
  const [leaf] = content.children;

  // A row mention can have no resolved title and still occupy the paragraph.
  return Text.isText(leaf) && leaf.text === '' && !leaf.mention && !leaf.formula && !leaf.reference;
}

function continueBelowCaption(editor: YjsEditor, blockId: string) {
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (!entry || editor.readOnly || editor.isElementReadOnly(entry[0])) return;

  // Keep caption edits, the new line and subsequent typing separately undoable.
  editor.flushLocalChanges();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();

  const path = Path.next(entry[1]);
  const next = editor.hasPath(path) ? editor.node(path)[0] : undefined;

  // Slate defers focus when a selection or insertion is pending. Focus the
  // editor first so the next keystroke can't land on the document body.
  ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });

  if (Element.isElement(next) && isEmptyParagraph(next) && !editor.isElementReadOnly(next)) {
    editor.select(editor.start(path));
  } else {
    CustomEditor.addBelowBlock(editor, blockId, BlockType.Paragraph, {});
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  }
}

export const BlockCaption = forwardRef<
  HTMLTextAreaElement,
  {
    blockId: string;
    value: string;
    readOnly: boolean;
    label: string;
    placeholder: string;
    onChange: (value: string) => void;
    onBackspaceAtStart?: (text: string) => void;
  }
>(({ blockId, value, readOnly, label, placeholder, onChange, onBackspaceAtStart }, ref) => {
  const editor = useSlateStatic() as YjsEditor;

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
      className='block-caption'
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      // Slate can still consider itself focused after a menu hands focus to
      // the textarea. Its next selection sync would move typing to the document.
      onFocus={() => ReactEditor.blur(editor)}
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
      onKeyDown={(event) => {
        event.stopPropagation();
        // Safari can clear isComposing before the keydown that confirms a candidate.
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

        const field = event.currentTarget;
        const plainEnter = event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;

        if (plainEnter || event.key === 'Escape') {
          event.preventDefault();
          field.blur();
          if (plainEnter && !readOnly) continueBelowCaption(editor, blockId);
          return;
        }

        if (
          event.key === 'Backspace' &&
          !readOnly &&
          onBackspaceAtStart &&
          field.selectionStart === 0 &&
          field.selectionEnd === 0
        ) {
          event.preventDefault();
          onBackspaceAtStart(field.value);
        }
      }}
      onCompositionStart={(event) => event.stopPropagation()}
      onCompositionEnd={(event) => event.stopPropagation()}
    />
  );
});

BlockCaption.displayName = 'BlockCaption';
