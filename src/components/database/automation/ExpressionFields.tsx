import { useContext, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseFields } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { findFormulaPropCalls } from '@/application/database-yjs/fields/formula/prop-calls';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';

import { RichActionContext } from './RichActionText';
import { Select } from './Select';

import type { RuleField } from './model';

const readable = new Set([FieldType.RichText, FieldType.Number, FieldType.Checkbox, FieldType.DateTime]);

export function ExpressionFields({
  source,
  fields,
  change,
}: {
  source: string;
  fields: RuleField[];
  change: (value: string) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLTextAreaElement>(null);
  const { related } = useContext(RichActionContext);
  const schema = useDatabaseFields();
  // The property was deleted, or there is no row to read it from.
  const missing = findFormulaPropCalls(source).some(({ ref }) => !fields.length || (schema && !schema.get(ref)));
  const properties = fields.filter(
    (field) =>
      readable.has(field.type) ||
      (related &&
        [FieldType.Relation, FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(field.type))
  );

  return (
    <>
      <label>
        {t('databaseAutomation.kinds.expression')}
        <TextareaAutosize
          ref={input}
          minRows={2}
          maxRows={6}
          spellCheck={false}
          aria-invalid={missing}
          variant={missing ? 'destructive' : 'default'}
          value={source}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      {properties.length > 0 && (
        <Select
          label={t('databaseAutomation.insertFormulaProperty')}
          options={properties}
          value=''
          change={([id]) => {
            if (!id || !input.current) return;
            const editor = input.current;
            const start = editor.selectionStart;
            const reference = `prop(${JSON.stringify(id)})`;

            change(source.slice(0, start) + reference + source.slice(editor.selectionEnd));
            requestAnimationFrame(() => {
              editor.focus();
              editor.setSelectionRange(start + reference.length, start + reference.length);
            });
          }}
        />
      )}
    </>
  );
}
