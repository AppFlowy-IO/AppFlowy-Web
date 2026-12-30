import { useTranslation } from 'react-i18next';

import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { isRollupPercentCalculation } from '@/application/database-yjs/fields/rollup/visualization';
import { newRollupFilterMetadata } from '@/application/database-yjs/rollup/filter';
import type { ColorSettingsValue } from '@/application/services/js-services/http/conditional-color-api';
import { ReactComponent as ArrowDownIcon } from '@/assets/icons/arrow_down.svg';
import { ReactComponent as ArrowUpIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { FilterTextValueInput } from '@/components/database/components/filters/value-controls/FilterTextValueInput';
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';

import { fieldName, fillTemplate, valueLabel } from './rule-texts';
import { RuleColorPalette } from './RuleColorPalette';
import { destructiveRowClassName, RuleChoice, RuleHint, RulePartRow, ruleRowClassName, RuleSection } from './RuleRows';
import { ColorRules } from './useColorRules';
import { useRuleWords } from './useRuleWords';
import { useRuleField, useValueField } from './useValueField';

/** The pages of a rule that do not come from its parts. */
export const PROPERTY_PAGE = 'property';
export const VALUE_PAGE = 'value';

/** A value that is typed on the page of its rule, instead of being chosen on one of its own. */
type TypedValue = Extract<ColorSettingsValue, { control: 'text' | 'number' }>;

export function isTyped(value: ColorSettingsValue): value is TypedValue {
  return value.control === 'text' || value.control === 'number';
}

interface RuleProps {
  rule: ShownRule;
  rules: ColorRules;
}

interface EditableProps extends RuleProps {
  onOpen: (page: string) => void;
}

function TypedValueField({ rule, rules, value }: RuleProps & { value: TypedValue }) {
  const { t } = useTranslation();
  const { id, about, field_id: fieldId } = rule;
  const { control } = value;
  const isNumber = control === 'number';
  const field = useRuleField(fieldId);
  // None for a rollup that lists values, even if it calculated something before.
  const calculation = field && newRollupFilterMetadata(field).rollup_calculation_type;

  return (
    <label className='flex items-center gap-3 px-2 py-1 text-sm text-text-primary'>
      {fillTemplate(value.title, t)}
      <FilterTextValueInput
        content={value.content}
        data-testid='color-rule-value-input'
        disabled={rule.isChanging}
        fieldId={fieldId ?? ''}
        filterId={id}
        numeric={isNumber}
        onChange={(content) => {
          if (content === value.content) return;
          void rules.edit({ type: 'set_value', id, about, control, content });
        }}
        percentAsFraction={!isRollupPercentCalculation(calculation)}
      />
    </label>
  );
}

function Property({ rule, onOpen }: Pick<EditableProps, 'rule' | 'onOpen'>) {
  const { t } = useTranslation();
  const field = useRuleField(rule.field_id);

  return (
    <RulePartRow
      isOff={rule.isChanging}
      label={t('grid.field.label')}
      onSelect={() => onOpen(PROPERTY_PAGE)}
      part={PROPERTY_PAGE}
      value={field ? fieldName(field) : fillTemplate(rule.title ?? '', t)}
    />
  );
}

function ChosenValue({ rule, value, onOpen }: Pick<EditableProps, 'rule' | 'onOpen'> & { value: ColorSettingsValue }) {
  const words = useRuleWords();
  const field = useValueField(rule.field_id);

  return (
    <RulePartRow
      isOff={rule.isChanging}
      label={fillTemplate(value.title, words.t)}
      onSelect={() => onOpen(VALUE_PAGE)}
      part={VALUE_PAGE}
      value={valueLabel(value, field, words)}
    />
  );
}

function EditableRule({ rule, rules, onOpen }: EditableProps) {
  const { t } = useTranslation();
  const { edit } = rules;
  const { id, about, value, target } = rule;

  return (
    <>
      <Property onOpen={onOpen} rule={rule} />
      {rule.parts.map(({ id: part, title, text, choices }) => (
        <RulePartRow
          isOff={rule.isChanging}
          key={part}
          label={fillTemplate(title, t)}
          onSelect={() => (choices.length > 0 ? onOpen(part) : void edit({ type: 'choose', id, about, part }))}
          opensPage={choices.length > 0}
          part={part}
          value={fillTemplate(text, t)}
        />
      ))}
      {!value ? null : isTyped(value) ? (
        <TypedValueField rule={rule} rules={rules} value={value} />
      ) : (
        <ChosenValue onOpen={onOpen} rule={rule} value={value} />
      )}
      <RuleSection title={t('chart.settings.color')}>
        {rule.match_option === null ? null : (
          <label className={ruleRowClassName}>
            {fillTemplate(rule.match_option, t)}
            <Switch
              checked={rule.matches_option}
              className='ml-auto'
              data-testid='color-rule-match-option'
              onCheckedChange={(on) => void edit({ type: 'match_option', id, on })}
            />
          </label>
        )}
        <RuleColorPalette
          onSelect={(color) => void edit({ type: 'set_color', id, color })}
          selected={rule.matches_option ? undefined : rule.color}
        />
      </RuleSection>
      {target ? (
        <RuleSection title={fillTemplate(target.title, t)}>
          {target.choices.map(({ id: choice, label }) => (
            <RuleChoice
              isSelected={choice === target.choice}
              key={choice}
              onSelect={() => void edit({ type: 'choose', id, about, part: target.id, choice })}
              testId={`color-rule-target-${choice}`}
            >
              {fillTemplate(label, t)}
            </RuleChoice>
          ))}
        </RuleSection>
      ) : null}
    </>
  );
}

function Actions({ rule, rules }: RuleProps) {
  const { t } = useTranslation();
  const { length } = rules.rules;
  const place = rules.rules.indexOf(rule);

  return (
    <>
      {length > 1 ? (
        <>
          <button
            className={ruleRowClassName}
            data-testid='color-rule-move-up'
            disabled={place === 0}
            onClick={() => rules.move(rule.id, -1)}
            type='button'
          >
            <ArrowUpIcon aria-hidden='true' />
            {t('document.plugins.optionAction.moveUp')}
          </button>
          <button
            className={ruleRowClassName}
            data-testid='color-rule-move-down'
            disabled={place === length - 1}
            onClick={() => rules.move(rule.id, 1)}
            type='button'
          >
            <ArrowDownIcon aria-hidden='true' />
            {t('document.plugins.optionAction.moveDown')}
          </button>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <button
        className={destructiveRowClassName}
        data-testid='color-rule-delete'
        onClick={() => void rules.edit({ type: 'delete', id: rule.id })}
        type='button'
      >
        <DeleteIcon aria-hidden='true' />
        {t('chart.numberColor.deleteRule')}
      </button>
    </>
  );
}

/** Shows one color rule and changes it. */
export function ColorRulePage({ rule, rules, onOpen }: EditableProps) {
  const { t } = useTranslation();

  return (
    <>
      {rule.hint ? <RuleHint testId='color-rule-problem'>{fillTemplate(rule.hint, t)}</RuleHint> : null}
      {rule.about === null ? null : <EditableRule onOpen={onOpen} rule={rule} rules={rules} />}
      <DropdownMenuSeparator />
      <Actions rule={rule} rules={rules} />
    </>
  );
}
