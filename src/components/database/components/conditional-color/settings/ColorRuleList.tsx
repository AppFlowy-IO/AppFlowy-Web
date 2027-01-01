import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, Edge, extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { getReorderDestinationIndex } from '@atlaskit/pragmatic-drag-and-drop-hitbox/util/get-reorder-destination-index';
import { KeyboardEvent, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { ReactComponent as ChevronIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as DragIcon } from '@/assets/icons/drag.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { registerSharedAutoScroll } from '@/components/_shared/reorder/sharedAutoScroll';
import { DropRowIndicator } from '@/components/database/components/drag-and-drop/DropRowIndicator';
import FieldDisplay from '@/components/database/components/field/FieldDisplay';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { isMac } from '@/utils/hotkeys';

import { ConditionSummary } from './ConditionSummary';
import { fieldName, fillTemplate, summaryText } from './rule-texts';
import { RuleColorIcon } from './RuleColorPalette';
import { RuleHint, ruleRowClassName, TwoLines } from './RuleRows';
import { ColorRules } from './useColorRules';
import { useRuleWords } from './useRuleWords';
import { useRuleField, useValueField } from './useValueField';

const ruleRowId = (ruleId: string) => `rule:${ruleId}`;

/** The rules by their places. Others can change them while somebody drags one. */
const orderOf = (rules: readonly ShownRule[]) => rules.map(({ id }) => id).join('\n');

function RuleName({ rule }: { rule: ShownRule }) {
  const { t } = useTranslation();
  const field = useRuleField(rule.field_id);

  if (!rule.field_id || !field) {
    return <TemplateLabel>{fillTemplate(rule.title ?? '{grid.conditionalColor.rule}', t)}</TemplateLabel>;
  }

  return (
    <span className='flex min-w-0 items-center gap-1.5'>
      <FieldDisplay className='shrink-0' fieldId={rule.field_id} showPropertyName={false} />
      <TemplateLabel>{fieldName(field)}</TemplateLabel>
    </span>
  );
}

function RuleSummary({ rule }: { rule: ShownRule }) {
  const text = summaryText(rule, useValueField(rule.field_id), useRuleWords());

  if (rule.conditions)
    return (
      <TwoLines>
        <ConditionSummary node={rule.conditions} />
      </TwoLines>
    );

  // What is wrong with a rule has to be read in full.
  return rule.hint ? <span>{text}</span> : <TwoLines>{text}</TwoLines>;
}

function RuleRow({
  rule,
  rules,
  instanceId,
  onOpen,
}: {
  rule: ShownRule;
  rules: ColorRules;
  instanceId: symbol;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { canEdit, move } = rules;
  const rowRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLSpanElement>(null);
  const orderRef = useRef('');
  const [isDragged, setDragged] = useState(false);
  const [edge, setEdge] = useState<Edge | null>(null);
  const { id } = rule;

  useLayoutEffect(() => {
    orderRef.current = orderOf(rules.rules);
  }, [rules]);

  useEffect(() => {
    const element = rowRef.current;
    const dragHandle = handleRef.current;

    if (!element || !dragHandle) return;
    return combine(
      draggable({
        element,
        dragHandle,
        getInitialData: () => ({ instanceId, id, order: orderRef.current }),
        onDragStart: () => setDragged(true),
        onDrop: () => setDragged(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data.instanceId === instanceId && source.data.id !== id,
        getIsSticky: () => true,
        getData: ({ input }) => attachClosestEdge({ id }, { element, input, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      })
    );
    // The handle comes and goes with the right to edit.
  }, [instanceId, id, canEdit]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    const isArrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';

    if (event.altKey && isArrow) {
      event.preventDefault();
      event.stopPropagation();
      if (canEdit) move(id, event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen();
    }
  };

  return (
    <div
      className={cn(ruleRowClassName, isDragged && 'opacity-40')}
      data-row-id={ruleRowId(id)}
      data-rule-id={id}
      data-testid='color-rule-row'
      onClick={onOpen}
      onKeyDown={onKeyDown}
      ref={rowRef}
      role='button'
      tabIndex={0}
    >
      {canEdit ? (
        <Tooltip delayDuration={500}>
          <TooltipTrigger asChild>
            <span
              className='flex shrink-0 cursor-grab items-center self-stretch text-icon-primary'
              data-testid='color-rule-drag-handle'
              onClick={(event) => event.stopPropagation()}
              ref={handleRef}
            >
              <DragIcon aria-hidden='true' />
            </span>
          </TooltipTrigger>
          <TooltipContent>{t('grid.conditionalColor.dragToReorder', { key: isMac() ? '⌥' : 'Alt' })}</TooltipContent>
        </Tooltip>
      ) : null}
      <RuleColorIcon rule={rule} />
      <span className='flex min-w-0 flex-1 flex-col'>
        <RuleName rule={rule} />
        <span className='text-xs text-text-secondary' data-testid='color-rule-summary'>
          <RuleSummary rule={rule} />
        </span>
      </span>
      <ChevronIcon aria-hidden='true' className='text-icon-tertiary' />
      <DropRowIndicator edge={edge} />
    </div>
  );
}

/** The color rules of a view, in their order. */
export function ColorRuleList({
  rules: colorRules,
  scroller,
  onAdd,
  onOpen,
}: {
  rules: ColorRules;
  /** What scrolls while a rule is dragged to its edge. */
  scroller: RefObject<HTMLElement>;
  onAdd: () => void;
  onOpen: (ruleId: string) => void;
}) {
  const { t } = useTranslation();
  const { rules, state, canEdit, canAdd, move } = colorRules;
  const [instanceId] = useState(() => Symbol('color-rules'));
  const latest = useRef({ rules, move });

  useLayoutEffect(() => {
    latest.current = { rules, move };
  }, [rules, move]);

  useEffect(() => {
    const isOwn = ({ source }: { source: { data: Record<string | symbol, unknown> } }) =>
      source.data.instanceId === instanceId;
    const element = scroller.current;

    return combine(
      monitorForElements({
        canMonitor: isOwn,
        onDrop: ({ source, location }) => {
          const target = location.current.dropTargets[0];
          const { rules, move } = latest.current;

          // A drag goes by places, so it does nothing if somebody else changed them meanwhile.
          if (!target || source.data.order !== orderOf(rules)) return;
          const startIndex = rules.findIndex(({ id }) => id === source.data.id);
          const finishIndex = getReorderDestinationIndex({
            startIndex,
            indexOfTarget: rules.findIndex(({ id }) => id === target.data.id),
            closestEdgeOfTarget: extractClosestEdge(target.data),
            axis: 'vertical',
          });

          move(String(source.data.id), finishIndex - startIndex);
        },
      }),
      element ? registerSharedAutoScroll({ element, canScroll: isOwn }) : () => undefined
    );
  }, [instanceId, scroller]);

  return (
    <>
      {state === 'loading' ? (
        <div className='flex items-center justify-center py-4'>
          <Progress variant='primary' />
        </div>
      ) : null}
      {state === 'ready' && rules.length === 0 ? (
        <RuleHint testId='color-rules-empty'>{t('grid.conditionalColor.empty')}</RuleHint>
      ) : null}
      <div data-testid='color-rule-list'>
        {rules.map((rule) => (
          <RuleRow instanceId={instanceId} key={rule.id} onOpen={() => onOpen(rule.id)} rule={rule} rules={colorRules} />
        ))}
      </div>
      {rules.length > 0 ? <DropdownMenuSeparator /> : null}
      <button
        className={ruleRowClassName}
        data-row-id='add'
        data-testid='color-rule-add'
        disabled={!canEdit || !canAdd}
        onClick={onAdd}
        type='button'
      >
        <PlusIcon aria-hidden='true' />
        {t('chart.numberColor.addRule')}
      </button>
      {rules.length > 1 ? <RuleHint>{t('grid.conditionalColor.order')}</RuleHint> : null}
    </>
  );
}
