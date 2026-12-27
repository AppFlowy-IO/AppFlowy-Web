import { useMemo } from 'react';

import { useDatabaseFields, useDatabaseFieldsVersion, useFormLayoutSnapshot } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import { isFormQuestionFieldType } from '@/application/database-yjs/form-field-types';
import { YjsDatabaseKey } from '@/application/types';

import { extractOptions } from './FormPreviewButton';
import { invalidRule, type BranchChoice } from './ShowWhenEditor';

// The toolbar, stand-alone builder and access banner must all validate
// against the same respondent-visible question order.
export function useFormQuestions() {
  const snapshot = useFormLayoutSnapshot();
  const fields = useDatabaseFields();
  const fieldsVersion = useDatabaseFieldsVersion();

  // Resolve every `field_id` in the projection to its on-disk field.
  // Orphans (entries whose underlying field was deleted from a Grid
  // tab) are skipped in render; the next mutation prunes them via
  // the rust orphan-removal pass on the server side. We don't auto-
  // purge here because that would race with concurrent writes from
  // other clients.
  //
  // `fieldsVersion` is included in the deps because the `fields` Y.Map
  // identity is stable across mutations — without the version bump,
  // renaming or retyping an off-form field would never refresh the
  // resolved name surfaced on the question card.
  const resolved = useMemo(() => {
    if (!fields) return [];
    return snapshot.questions
      .map((q) => {
        const field = fields.get(q.fieldId);

        if (!field) return null;
        const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;

        // The legacy opt-out snapshot contains every field-order entry, while
        // the cloud exposes only respondent-editable field kinds. Apply the
        // shared cloud/desktop type allow-list before rendering authoring
        // cards so computed fields and the Form respondent field stay hidden.
        if (!isFormQuestionFieldType(fieldType)) return null;

        return {
          questionId: q.fieldId,
          name: field.get(YjsDatabaseKey.name) ?? '',
          fieldType,
          required: q.required,
          showWhen: q.showWhen,
          description: q.description,
          descriptionVisible: q.descriptionVisible,
          longAnswer: q.longAnswer,
          isRichText: fieldType === FieldType.RichText,
          selectField: fieldType === FieldType.SingleSelect || fieldType === FieldType.MultiSelect ? field : undefined,
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);
    // `fieldsVersion` is an invalidation token (see useDatabaseFieldsVersion).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, fields, fieldsVersion]);

  const choices = useMemo(() => {
    const result: BranchChoice[] = [];

    resolved.forEach(({ questionId, name, fieldType, selectField }, index) => {
      if (fieldType === FieldType.Checkbox) {
        result.push({ index, label: name + ' is checked', condition: { question_id: questionId, operator: 'checked' } });
      } else if (selectField) {
        const operator = fieldType === FieldType.SingleSelect ? 'equals' : 'contains';

        for (const option of extractOptions(selectField) ?? []) {
          result.push({
            index,
            label: [name, operator, option.label].join(' '),
            condition: { question_id: questionId, operator, option_id: option.id },
          });
        }
      }
    });
    return result;
  }, [resolved]);
  const broken = resolved.findIndex((q, index) => invalidRule(q.showWhen, choices, index));

  return { snapshot, fields, fieldsVersion, resolved, choices, brokenQuestion: broken < 0 ? undefined : broken + 1 };
}
