import { useCallback, useContext, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs/database.type';
import {
  fieldsKey,
  templatePropertyType,
  templatePage,
  variableFields,
  type TemplatePropertyToken,
} from '@/application/database-yjs/template/variables';
import { ReactComponent as DocumentIcon } from '@/assets/icons/database-template/document.svg';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

import { rowFocus } from './TemplateChoices';
import { type TemplateChoice, TemplateMentionItems, useTemplateChoices } from './TemplateMentionItems';
import { changeTemplateData, TemplateParentContext } from './TemplateParentContext';

export function useTemplateProperty(
  rowId: string | undefined,
  fieldId: string,
  fieldType: FieldType,
  relationTarget?: string | null
) {
  const parent = useContext(TemplateParentContext);
  // Embedded databases share the editor context, but their rows are not the draft.
  const doc = rowId && parent?.draft?.rowId === rowId ? parent.draft.doc : undefined;
  const subscribe = useCallback(
    (listener: () => void) => {
      const page = doc && templatePage(doc).page;

      page?.observe(listener);
      return () => page?.unobserve(listener);
    },
    [doc]
  );
  const read = () => doc && variableFields(templatePage(doc).data)[fieldId];
  const selected = useSyncExternalStore(subscribe, read, read);

  if (!parent || !doc) return;
  const relation = fieldType === FieldType.Relation;

  if (relation && (!relationTarget || relationTarget !== parent.databaseId)) return;
  return {
    relation,
    fieldType,
    selected: selected && templatePropertyType(selected) === fieldType ? selected : undefined,
    // Only the override lives in the document. The fixed cell stays intact.
    select(token?: TemplatePropertyToken) {
      const fields = variableFields(templatePage(doc).data);

      if (fields[fieldId] === token) return;
      if (token) fields[fieldId] = token;
      else delete fields[fieldId];
      changeTemplateData(parent, fieldsKey, Object.keys(fields).length ? fields : undefined);
    },
  };
}

function usePropertyChoices(relation: boolean): TemplateChoice<TemplatePropertyToken>[] {
  const { t } = useTranslation();
  const choices = useTemplateChoices();

  return relation
    ? [
        {
          kind: 'template',
          key: '@this_page',
          label: t('grid.rowTemplate.thisPage', { defaultValue: 'This row' }),
          Icon: DocumentIcon,
        },
      ]
    : choices.map((choice) =>
        choice.key === '@me'
          ? { ...choice, label: t('grid.rowTemplate.creator', { defaultValue: 'Person creating the row' }) }
          : choice
      );
}

export function TemplatePropertyValue({ token }: { token: TemplatePropertyToken }) {
  const choice = usePropertyChoices(token === '@this_page').find(({ key }) => key === token);

  return choice ? <span className='break-words text-sm font-normal text-text-primary'>{choice.label}</span> : null;
}

export function TemplatePropertyOptions({
  property,
  onOpenChange,
}: {
  property: NonNullable<ReturnType<typeof useTemplateProperty>>;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const choices = usePropertyChoices(property.relation).filter(
    ({ key }) => templatePropertyType(key) === property.fieldType
  );
  const choose = (token?: TemplatePropertyToken) => {
    property.select(token);
    onOpenChange(false);
  };

  return (
    <>
      <TemplateMentionItems choices={choices} onSelect={choose} selected={property.selected} showCheck />
      <Button
        type='button'
        variant='ghost'
        size='sm'
        aria-pressed={!property.selected}
        className={cn(
          rowFocus,
          'mx-2 mb-1 min-h-8 justify-start gap-2 whitespace-normal break-words px-2 text-start text-text-primary max-sm:min-h-10',
          !property.selected && 'bg-fill-theme-select'
        )}
        data-testid='template-use-saved-value'
        onClick={(event) => {
          event.stopPropagation();
          choose();
        }}
      >
        {t('grid.rowTemplate.fixedValue', { defaultValue: 'Use a fixed value' })}
        {!property.selected && <DropdownMenuItemTick aria-hidden />}
      </Button>
    </>
  );
}
