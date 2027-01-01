import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { isRollupPercentCalculation } from '@/application/database-yjs/fields/rollup/visualization';
import { newRollupFilterMetadata } from '@/application/database-yjs/rollup/filter';
import type { ColorCondition, ColorSettingsValue } from '@/application/services/js-services/http/conditional-color-api';
import { ReactComponent as ArrowDownIcon } from '@/assets/icons/arrow_down.svg';
import { ReactComponent as ArrowUpIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { FilterInputFlushContext } from '@/components/database/components/filters/hooks/FilterInputFlushContext';
import { FilterTextValueInput } from '@/components/database/components/filters/value-controls/FilterTextValueInput';
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';

import { ColorGroupAction } from './ColorGroupAction';
import {
  ADD_CONDITION,
  ADD_GROUP,
  countNodes,
  editPredicate,
  MAX_FILTER_DEPTH,
  MAX_FILTER_NODES,
  targetFields,
} from './conditions';
import { ConditionSummary } from './ConditionSummary';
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
  nodeId?: string;
  onOpen: (page: string, nodeId?: string) => void;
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

function Property({ rule, onOpen, nodeId }: Pick<EditableProps, 'rule' | 'onOpen' | 'nodeId'>) {
  const { t } = useTranslation();
  const field = useRuleField(rule.field_id);

  return (
    <RulePartRow
      isOff={rule.isChanging}
      label={t('grid.field.label')}
      onSelect={() => onOpen(PROPERTY_PAGE)}
      nodeId={nodeId}
      part={PROPERTY_PAGE}
      value={field ? fieldName(field) : fillTemplate(rule.title ?? '', t)}
    />
  );
}

function ChosenValue({
  rule,
  value,
  onOpen,
  nodeId,
}: Pick<EditableProps, 'rule' | 'onOpen' | 'nodeId'> & { value: ColorSettingsValue }) {
  const words = useRuleWords();
  const field = useValueField(rule.field_id);

  return (
    <RulePartRow
      isOff={rule.isChanging}
      label={fillTemplate(value.title, words.t)}
      onSelect={() => onOpen(VALUE_PAGE)}
      nodeId={nodeId}
      part={VALUE_PAGE}
      value={valueLabel(value, field, words)}
    />
  );
}

function Predicate({ rule, rules, onOpen, nodeId }: EditableProps) {
  const { t } = useTranslation();
  const { edit } = rules;
  const { id, about, value } = rule;

  return (
    <>
      <Property nodeId={nodeId} onOpen={onOpen} rule={rule} />
      {rule.parts.map(({ id: part, title, text, choices }) => (
        <RulePartRow
          isOff={rule.isChanging}
          key={part}
          label={fillTemplate(title, t)}
          onSelect={() => (choices.length > 0 ? onOpen(part) : void edit({ type: 'choose', id, about, part }))}
          opensPage={choices.length > 0}
          nodeId={nodeId}
          part={part}
          value={fillTemplate(text, t)}
        />
      ))}
      {!value ? null : isTyped(value) ? (
        <TypedValueField rule={rule} rules={rules} value={value} />
      ) : (
        <ChosenValue nodeId={nodeId} onOpen={onOpen} rule={rule} value={value} />
      )}
    </>
  );
}

function AddConditions({
  rules,
  onOpen,
  parentId,
  available = 2,
}: Pick<EditableProps, 'rules' | 'onOpen'> & { parentId?: string; available?: number }) {
  const { t } = useTranslation();

  return (
    <>
      <ColorGroupAction
        label={t('grid.conditionalColor.addCondition')}
        onSelect={() => onOpen(ADD_CONDITION, parentId)}
        rules={rules}
        testId='color-add-condition'
      />
      {available >= 2 && ['free', 'allowed'].includes(rules.groupAccess) && (
        <ColorGroupAction
          label={t('grid.conditionalColor.addGroup')}
          onSelect={() => onOpen(ADD_GROUP, parentId)}
          rules={rules}
          testId='color-add-group'
        />
      )}
    </>
  );
}

function Conditions({
  node,
  rules,
  onOpen,
  rule,
  depth = 1,
  remaining = MAX_FILTER_NODES - countNodes(node),
}: EditableProps & { node: ColorCondition; depth?: number; remaining?: number }) {
  const nested = depth > 1;
  const available = Math.min(remaining, MAX_FILTER_DEPTH - depth);
  const { t } = useTranslation();
  const { node_id } = node;
  const { id } = rule;
  const remove = nested && (
    <button
      className={ruleRowClassName}
      data-testid='color-remove-condition'
      onClick={() => void rules.edit({ type: 'remove_condition', id, node_id })}
      type='button'
    >
      <DeleteIcon aria-hidden='true' />
      {t(node.type === 'group' ? 'grid.conditionalColor.removeGroup' : 'grid.conditionalColor.removeCondition')}
    </button>
  );

  if (node.type === 'predicate') {
    return (
      <div className='border-l border-border-primary pl-1'>
        {node.rule.hint && <RuleHint>{fillTemplate(node.rule.hint, t)}</RuleHint>}
        <Predicate
          nodeId={node_id}
          onOpen={(part) => onOpen(part, node_id)}
          rule={node.rule}
          rules={{ ...rules, edit: editPredicate(rules.edit, node_id) }}
        />
        {remove}
      </div>
    );
  }

  return (
    <div className={nested ? 'ml-1 border-l border-border-primary pl-1' : undefined}>
      <div className='flex gap-1 p-1'>
        {(['and', 'or'] as const).map((operator) => (
          <button
            aria-pressed={operator === node.operator}
            className='aria-pressed:bg-fill-theme-light flex-1 rounded-300 py-1 text-xs hover:bg-fill-content-hover aria-pressed:text-text-action'
            data-testid={`color-match-${operator}`}
            key={operator}
            onClick={() => {
              if (operator !== node.operator) void rules.edit({ type: 'set_operator', id, node_id, operator });
            }}
            type='button'
          >
            {t(operator === 'and' ? 'grid.conditionalColor.all' : 'grid.conditionalColor.any')}
          </button>
        ))}
      </div>
      {node.children.map((child) => (
        <Conditions
          key={child.node_id}
          depth={depth + 1}
          remaining={remaining}
          node={child}
          onOpen={onOpen}
          rule={rule}
          rules={rules}
        />
      ))}
      {available > 0 && <AddConditions available={available} onOpen={onOpen} parentId={node_id} rules={rules} />}
      {((!nested && remaining <= 0) || depth >= MAX_FILTER_DEPTH) && (
        <RuleHint>{t('grid.conditionalColor.conditionLimit')}</RuleHint>
      )}
      {remove}
    </div>
  );
}

function TargetField({ fieldId, rule, rules }: RuleProps & { fieldId: string }) {
  const field = useRuleField(fieldId);

  if (!field) return null;
  return (
    <RuleChoice
      isSelected={rule.target?.choice === 'cell' && rule.field_id === fieldId}
      onSelect={() => void rules.edit({ type: 'set_target_field', id: rule.id, field_id: fieldId })}
      testId={`color-target-${fieldId}`}
    >
      {fieldName(field)}
    </RuleChoice>
  );
}

function EditableRule({ rule, rules, onOpen }: EditableProps) {
  const { t } = useTranslation();
  const { id, about, target, conditions } = rule;
  const { edit } = rules;
  const primary = useRuleField(rule.field_id);

  return (
    <>
      {conditions ? (
        <Conditions node={conditions} onOpen={onOpen} rule={rule} rules={rules} />
      ) : (
        <>
          <Predicate onOpen={onOpen} rule={rule} rules={rules} />
          <AddConditions onOpen={onOpen} rules={rules} />
        </>
      )}
      <RuleSection title={t('chart.settings.color')}>
        {!primary || rule.match_option === null ? null : (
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
          {target.choices
            .filter(({ id }) => id !== 'cell' || (!conditions && primary))
            .map(({ id: choice, label }) => (
              <RuleChoice
                isSelected={choice === target.choice}
                key={choice}
                onSelect={() => void edit({ type: 'choose', id, about, part: target.id, choice })}
                testId={`color-rule-target-${choice}`}
              >
                {fillTemplate(label, t)}
              </RuleChoice>
            ))}
          {conditions &&
            targetFields(conditions).map((fieldId) => (
              <TargetField fieldId={fieldId} key={fieldId} rule={rule} rules={rules} />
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
export function ColorRulePage({ rule, rules: source, onOpen }: EditableProps) {
  const { t } = useTranslation();
  const [drafts] = useState(() => new Set<() => void>());
  const rules: ColorRules = {
    ...source,
    edit: (next) => {
      // Removing a sibling can retire this input's node ID. Always enqueue
      // its draft before a collapse or a copy takes a snapshot.
      if (next.type === 'remove_condition' || next.type === 'duplicate') drafts.forEach((flush) => flush());
      return source.edit(next);
    },
  };

  return (
    <>
      {rule.hint ? <RuleHint testId='color-rule-problem'>{fillTemplate(rule.hint, t)}</RuleHint> : null}
      {rule.conditions && rules.groupAccess !== 'allowed' ? (
        <>
          <p className='break-words px-2 py-1 text-sm text-text-primary'>
            <ConditionSummary node={rule.conditions} />
          </p>
          <ColorGroupAction
            label={t('grid.conditionalColor.locked')}
            onSelect={rules.refreshAccess}
            rules={rules}
            testId='color-group-locked'
          />
        </>
      ) : (
        (rule.about !== null || rule.conditions) && (
          <FilterInputFlushContext.Provider value={drafts}>
            <EditableRule onOpen={onOpen} rule={rule} rules={rules} />
          </FilterInputFlushContext.Provider>
        )
      )}
      {rules.canAdd &&
        (rule.about !== null || rule.conditions) &&
        (rule.conditions && rules.groupAccess !== 'allowed' ? (
          rules.groupAccess === 'free' && (
            <ColorGroupAction
              label={t('grid.conditionalColor.duplicateRule')}
              onSelect={rules.refreshAccess}
              rules={rules}
              testId='color-duplicate'
            />
          )
        ) : (
          <button
            className={ruleRowClassName}
            data-testid='color-duplicate'
            type='button'
            onClick={() => void rules.edit({ type: 'duplicate', id: rule.id })}
          >
            {t('grid.conditionalColor.duplicateRule')}
          </button>
        ))}
      <DropdownMenuSeparator />
      <Actions rule={rule} rules={rules} />
    </>
  );
}
