import { useTranslation } from 'react-i18next';

import { RuleTrigger } from '@/application/services/js-services/http/automation-api';
import { useNumberFilterDraft } from '@/components/database/components/filters/hooks/useNumberFilterDraft';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Input } from '@/components/ui/input';

import { RuleField } from './model';
import { propertyIdentityIds, propertyOperand, propertyOperators, supportsPropertyEvent } from './property-trigger';
import { Item, Select } from './Select';
import { IdentityValue } from './WorkflowFields';

export function PropertyEditedFields({
  trigger,
  fields,
  choices,
  change,
}: {
  trigger: RuleTrigger;
  fields: RuleField[];
  choices: Item[];
  change: (trigger: RuleTrigger) => void;
}) {
  const { t } = useTranslation();
  const property = fields.find((f) => f.id === trigger.field_id);
  // The comparison of an old type means nothing for the new one. Choosing the property again starts a new comparison.
  const stale = !!property && property.type !== trigger.ty;
  const ty = stale ? undefined : trigger.ty;
  const operators = propertyOperators(ty, t);
  const operand = propertyOperand(ty, trigger.condition);
  const content = trigger.content ?? '';
  const write = (content: string) => change({ ...trigger, content });
  const number = useNumberFilterDraft({ value: content, updateValue: write, percentAsFraction: true });

  return (
    <>
      <Select
        label={t('databaseAutomation.property')}
        value={(!stale && trigger.field_id) || ''}
        error={
          stale ? t('databaseAutomation.propertyTypeChanged', { name: property.name, ...RAW_INTERPOLATION }) : undefined
        }
        options={fields.filter((f) => supportsPropertyEvent(f.type))}
        change={([id]) => {
          const field = fields.find((f) => f.id === id);

          if (field)
            change({
              type: 'property_edited',
              field_id: id,
              ty: field.type,
              condition: propertyOperators(field.type, t)[0].value,
              content: '',
            });
        }}
      />
      {operators.length > 0 && (
        <Select
          label={t('databaseAutomation.operator')}
          value={String(trigger.condition)}
          options={operators.map((o) => ({ id: String(o.value), name: o.text }))}
          change={([id]) => {
            if (id) change({ ...trigger, condition: Number(id), content: '' });
          }}
        />
      )}
      {(operand === 'text' || operand === 'number') && (
        <label>
          {t('databaseAutomation.value')}
          {operand === 'number' ? (
            <Input {...number} />
          ) : (
            <Input value={content} onChange={(e) => write(e.target.value)} />
          )}
        </label>
      )}
      {operand === 'options' && (
        <Select
          label={t('databaseAutomation.value')}
          multiple
          value={content.split(',').filter(Boolean)}
          options={choices}
          change={(ids) => change({ ...trigger, content: ids.join(',') })}
        />
      )}
      {(operand === 'person' || operand === 'relation') && (
        <IdentityValue
          key={trigger.field_id + '/' + trigger.condition}
          definition
          value={{ kind: operand, value: propertyIdentityIds(content) }}
          change={(v) => change({ ...trigger, content: JSON.stringify(v.value) })}
        />
      )}
    </>
  );
}
