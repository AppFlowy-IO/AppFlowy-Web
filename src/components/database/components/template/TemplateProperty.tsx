import { useCallback, useContext, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import {
  fieldsKey,
  templatePage,
  variableFields,
  type TemplatePropertyToken,
} from '@/application/database-yjs/template/variables';
import { ReactComponent as DocumentIcon } from '@/assets/icons/database-template/document.svg';
import { Button } from '@/components/ui/button';

import { type TemplateChoice, TemplateMentionItems, useTemplateChoices } from './TemplateMentionItems';
import { changeTemplateData, TemplateParentContext } from './TemplateParentContext';

export function useTemplateProperty(rowId: string | undefined, fieldId: string, relationTarget?: string) {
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
  const relation = relationTarget !== undefined;

  if (relation && (!relationTarget || relationTarget !== parent.databaseId)) return;
  return {
    relation,
    selected: (selected === '@this_page') === relation ? selected : undefined,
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
          label: t('grid.rowTemplate.thisPage', { defaultValue: 'This page' }),
          Icon: DocumentIcon,
        },
      ]
    : choices;
}

export function TemplatePropertyValue({ token }: { token: TemplatePropertyToken }) {
  const choice = usePropertyChoices(token === '@this_page').find(({ key }) => key === token);

  if (!choice) return null;
  return (
    <span className='inline-flex items-center gap-1.5 rounded-200 bg-fill-theme-select px-1.5 text-text-action'>
      <choice.Icon aria-hidden className='h-4 w-4' />
      {choice.label}
    </span>
  );
}

export function TemplatePropertyOptions({
  property,
  person = false,
  onOpenChange,
}: {
  property: NonNullable<ReturnType<typeof useTemplateProperty>>;
  person?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const choices = usePropertyChoices(property.relation).filter(({ key }) => (key === '@me') === person);
  const choose = (token?: TemplatePropertyToken) => {
    property.select(token);
    onOpenChange(false);
  };

  return (
    <>
      <TemplateMentionItems choices={choices} onSelect={choose} selected={property.selected} />
      {property.selected && (
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='mx-2 mb-1 justify-start text-text-secondary'
          data-testid='template-use-saved-value'
          onClick={(event) => {
            event.stopPropagation();
            choose();
          }}
        >
          {t('grid.rowTemplate.fixedValue', { defaultValue: 'Saved value' })}
        </Button>
      )}
    </>
  );
}
