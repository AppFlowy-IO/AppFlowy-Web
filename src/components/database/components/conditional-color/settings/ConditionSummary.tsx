import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import type { ColorCondition, ColorSettingsRule } from '@/application/services/js-services/http/conditional-color-api';

import { fieldName, fillTemplate, summaryText } from './rule-texts';
import { useRuleWords } from './useRuleWords';
import { useRuleField, useValueField } from './useValueField';

function PredicateSummary({ rule }: { rule: ColorSettingsRule }) {
  const words = useRuleWords();
  const field = useRuleField(rule.field_id);
  const text = summaryText(rule, useValueField(rule.field_id), words);

  return (
    <>
      {field ? fieldName(field) : fillTemplate(rule.title ?? '', words.t)} {text}
    </>
  );
}

export function ConditionSummary({ node, nested }: { node: ColorCondition; nested?: boolean }) {
  const { t } = useTranslation();

  if (node.type === 'predicate') return <PredicateSummary rule={node.rule} />;

  return (
    <>
      {nested && '('}
      {node.children.map((child, index) => (
        <Fragment key={child.node_id}>
          {index > 0 && <strong className='font-medium'> {t(`grid.conditionalColor.${node.operator}`)} </strong>}
          <ConditionSummary nested node={child} />
        </Fragment>
      ))}
      {nested && ')'}
    </>
  );
}
