import { Braces } from 'lucide-react';
import { RefObject, useCallback, useContext, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Path, Range, Transforms, type Point } from 'slate';
import { ReactEditor } from 'slate-react';
import * as Y from 'yjs';

import { useDatabase } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import {
  fieldsKey,
  templatePage,
  TemplateToken,
  tokens,
  variableFields,
  variableMention,
  variablesKey,
} from '@/application/database-yjs/template/variables';
import type { YjsEditor } from '@/application/slate-yjs';
import { isValidSelection } from '@/application/slate-yjs/utils/transformSelection';
import { CollabOrigin, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { Button } from '@/components/ui/button';

import { TemplateParentContext } from './TemplateParentContext';

const focus = 'focus-visible:ring-2 focus-visible:ring-border-theme-thick';

export interface TemplateEditorProps {
  doc: Y.Doc;
  editorRef: RefObject<YjsEditor>;
}

export function TemplateVariables({ doc, editorRef }: TemplateEditorProps) {
  const { t } = useTranslation();
  const database = useDatabase();
  const parent = useContext(TemplateParentContext);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const insertionPoint = useRef<Point>();

  const { page } = templatePage(doc);
  const subscribe = useCallback(
    (listener: () => void) => {
      page.observe(listener);
      return () => page.unobserve(listener);
    },
    [page]
  );
  const read = useCallback(() => String(page.get(YjsEditorKey.block_data) || '{}'), [page]);
  const data = JSON.parse(useSyncExternalStore(subscribe, read)) as Record<string, unknown>;
  const fields = variableFields(data);
  const properties = Array.from(database.get(YjsDatabaseKey.fields)?.entries() ?? []).filter(([, field]) =>
    [FieldType.DateTime, FieldType.Person].includes(Number(field.get(YjsDatabaseKey.type)))
  );

  const change = (key: string, value: unknown) => {
    const next = templatePage(doc).data;

    if (value) next[key] = value;
    else delete next[key];
    doc.transact(() => page.set(YjsEditorKey.block_data, JSON.stringify(next)), CollabOrigin.LocalManual);
    parent?.changed();
  };

  const insert = (token: TemplateToken) => {
    const editor = editorRef.current;

    if (!editor || editor.readOnly || editor.sharedRoot.doc !== doc) return;
    // A click or End can reach the DOM before Slate's throttled selectionchange.
    // Ignore selections from another editor, including a parent template.
    const dom = window.getSelection();

    if (
      dom?.rangeCount &&
      ReactEditor.hasSelectableTarget(editor, dom.anchorNode) &&
      ReactEditor.hasSelectableTarget(editor, dom.focusNode)
    ) {
      const range = ReactEditor.toSlateRange(editor, dom, { exactMatch: false, suppressThrow: true });

      if (range && isValidSelection(editor, range) && (!editor.selection || !Range.equals(editor.selection, range))) {
        Transforms.select(editor, range);
      }
    }

    // A non-editable mention may put the DOM caret at its own start. Only
    // correct that bounce, never a selection the user moved to another leaf.
    const previous = insertionPoint.current;
    const selection = editor.selection;

    if (
      previous &&
      selection &&
      Range.isCollapsed(selection) &&
      selection.focus.offset === 0 &&
      Path.equals(selection.focus.path, previous.path) &&
      Editor.hasPath(editor, previous.path)
    ) {
      Transforms.select(editor, previous);
    } else if (!selection) {
      Transforms.select(editor, Editor.end(editor, []));
    }

    const leaf = { text: '@', mention: variableMention(token) };

    Transforms.insertNodes(editor, leaf, { select: true });
    insertionPoint.current = editor.selection?.focus;
    editor.flushLocalChanges();
    change(variablesKey, true);
  };

  return (
    <div
      className='mx-auto my-2 w-full max-w-[860px] px-6 text-sm text-text-secondary sm:px-[60px]'
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) insertionPoint.current = undefined;
      }}
    >
      <Button
        variant='ghost'
        size='sm'
        className={`${focus} rounded-200 px-2 max-sm:h-10`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-testid='template-variables'
        onClick={() => {
          insertionPoint.current = undefined;
          setOpen(!open);
        }}
      >
        <Braces aria-hidden className='h-5 w-5 text-icon-secondary' />
        {t('grid.rowTemplate.variables', { defaultValue: 'Variables' })}
      </Button>
      {open && (
        <div
          id={panelId}
          className='mt-1 flex flex-col gap-3 rounded-300 border border-border-primary p-3 [[data-dark-mode=true]_&]:[color-scheme:dark]'
        >
          <label className='flex items-center gap-2 text-text-primary'>
            <input
              type='checkbox'
              className={`${focus} h-4 w-4 shrink-0 accent-fill-theme-thick`}
              checked={data[variablesKey] === true}
              onChange={(event) => change(variablesKey, event.target.checked)}
            />
            {t('grid.rowTemplate.expand', {
              defaultValue: 'Resolve variables in the title, text properties and page text',
            })}
          </label>
          <div className='flex flex-wrap items-center gap-2'>
            {t('grid.rowTemplate.insertVariable', { defaultValue: 'Insert a dynamic mention' })}
            {tokens.map((token) => (
              <Button
                key={token}
                className={`${focus} rounded-200 px-2 max-sm:h-10`}
                variant='outline'
                size='sm'
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(token)}
              >
                {token}
              </Button>
            ))}
          </div>
          <p className='text-xs'>
            {t('grid.rowTemplate.variableHelp', {
              defaultValue:
                'Dates use the time of creation. @me is the person who creates the page. Dynamic mentions and properties always resolve.',
            })}
          </p>
          {properties.map(([id, field]) => {
            const person = Number(field.get(YjsDatabaseKey.type)) === FieldType.Person;

            return (
              <label className='flex min-w-0 flex-wrap items-center justify-between gap-2' key={id}>
                <span className='min-w-0 break-words'>{String(field.get(YjsDatabaseKey.name))}</span>
                <select
                  className='h-8 w-40 max-w-full rounded-200 border border-border-primary bg-surface-layer-02 px-2 text-text-primary hover:border-border-primary-hover focus-visible:border-border-theme-thick focus-visible:outline-none max-sm:h-10 max-sm:w-full'
                  data-testid={'template-variable-field-' + id}
                  value={fields[id] ?? ''}
                  onChange={(event) => {
                    const next = variableFields(templatePage(doc).data);
                    const value = tokens.find((item) => item === event.target.value);

                    if (value) next[id] = value;
                    else delete next[id];
                    change(fieldsKey, Object.keys(next).length ? next : undefined);
                  }}
                >
                  <option value=''>{t('grid.rowTemplate.fixedValue', { defaultValue: 'Saved value' })}</option>
                  {tokens
                    .filter((token) => (token === '@me') === person)
                    .map((token) => (
                      <option key={token}>{token}</option>
                    ))}
                </select>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
