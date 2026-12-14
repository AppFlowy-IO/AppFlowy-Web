import { Braces } from 'lucide-react';
import { RefObject, useCallback, useContext, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Transforms, type Point } from 'slate';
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
import { CollabOrigin, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { Button } from '@/components/ui/button';

import { TemplateParentContext } from './TemplateParentContext';

export interface TemplateEditorProps {
  doc: Y.Doc;
  editorRef: RefObject<YjsEditor>;
}

export function TemplateVariables({ doc, editorRef }: TemplateEditorProps) {
  const { t } = useTranslation();
  const database = useDatabase();
  const parent = useContext(TemplateParentContext);
  const [open, setOpen] = useState(false);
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
    // A non-editable mention can move the DOM caret back to its start
    // while focus stays on the toolbar. Continue from the last Slate point.
    const previous = insertionPoint.current;

    if (previous && Editor.hasPath(editor, previous.path)) Transforms.select(editor, previous);
    else if (!editor.selection) Transforms.select(editor, Editor.end(editor, []));
    const leaf = { text: '@', mention: variableMention(token) };

    Transforms.insertNodes(editor, leaf, { select: true });
    insertionPoint.current = editor.selection?.focus;
    editor.flushLocalChanges();
    change(variablesKey, true);
  };

  return (
    <div
      className='mx-auto my-2 w-full max-w-[860px] px-4 text-sm text-text-secondary'
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) insertionPoint.current = undefined;
      }}
    >
      <Button
        variant='ghost'
        size='sm'
        aria-expanded={open}
        data-testid='template-variables'
        onClick={() => {
          insertionPoint.current = undefined;
          setOpen(!open);
        }}
      >
        <Braces size={15} />
        {t('grid.rowTemplate.variables', { defaultValue: 'Variables' })}
      </Button>
      {open && (
        <div className='mt-1 flex flex-col gap-3 rounded-lg border border-border-primary p-3'>
          <label className='flex items-center gap-2 text-text-primary'>
            <input
              type='checkbox'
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
              <label className='flex items-center justify-between gap-2' key={id}>
                <span className='truncate'>{String(field.get(YjsDatabaseKey.name))}</span>
                <select
                  className='h-8 w-40 rounded-md border border-border-primary bg-surface-primary px-2 text-text-primary'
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
