import { KeyboardEvent, ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';

import { ColorRuleList } from './ColorRuleList';
import { ColorRulePage, isTyped, PROPERTY_PAGE, VALUE_PAGE } from './ColorRulePage';
import { ADD_CONDITION, ADD_GROUP, editPredicate, findCondition, partRowId } from './conditions';
import { fillTemplate } from './rule-texts';
import { RulePropertyPage } from './RulePropertyPage';
import { RuleChoice, RuleHint } from './RuleRows';
import { RuleValuePage } from './RuleValuePage';
import { ColorRules } from './useColorRules';

/** What the settings show: the list of rules, the property of a new rule, a rule, or a part of one. */
interface Page {
  isNewRule?: boolean;
  ruleId?: string;
  part?: string;
  nodeId?: string;
}

const LIST: Page = {};

const isList = ({ isNewRule, ruleId }: Page) => !isNewRule && ruleId === undefined;

/** The row that led to the page `left`, if it is on the page `next`. */
function rowBehind(left: Page, next: Page): string | null {
  if (isList(next)) return left.isNewRule ? 'add' : left.ruleId ? `rule:${left.ruleId}` : null;
  return left.part && !next.part && left.ruleId === next.ruleId ? partRowId(left.part, left.nodeId) : null;
}

function hasPart({ about, value, parts }: ShownRule, part: string): boolean {
  if (about === null) return false;
  if (part === PROPERTY_PAGE) return true;
  if (part === VALUE_PAGE) return value !== null && !isTyped(value);
  return parts.some(({ id, choices }) => id === part && choices.length > 0);
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [role="button"][tabindex="0"]';

/** What the up and down arrows change themselves: the day of a calendar, and a number. */
const KEEPS_ARROWS = '[role="grid"], input[type="number"]';

/** The arrow keys go through the rows, as in every menu. */
function focusNeighbor(root: HTMLElement, event: KeyboardEvent) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  const { activeElement } = document;
  // An input method goes through its suggestions with them.
  const isComposing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;

  if (step === 0 || event.altKey || event.defaultPrevented || isComposing) return;
  if (activeElement?.closest(KEEPS_ARROWS)) return;
  const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((stop) => !stop.closest('[role="grid"]'));
  const place = stops.indexOf(activeElement as HTMLElement);

  event.preventDefault();
  stops[place === -1 ? (step === 1 ? 0 : stops.length - 1) : place + step]?.focus();
}

export interface ColorRulePages {
  title: string;
  /** Leads from a part to its rule, and from there to the list. Undefined in the list. */
  back: (() => void) | undefined;
  content: ReactNode;
  /** For the element around `content`. */
  rootProps: {
    ref: RefObject<HTMLDivElement>;
    tabIndex: number;
    onKeyDown: (event: KeyboardEvent) => void;
    onKeyDownCapture: (event: KeyboardEvent) => void;
    onPointerDownCapture: () => void;
  };
}

/**
 * The pages of the color rules, for the menu and the sheet that show them.
 *
 * Every choice is made on a page instead of in another menu, so that the
 * settings work the same everywhere. `scroller` is what scrolls a page.
 */
export function useColorRulePages(colorRules: ColorRules, scroller?: RefObject<HTMLElement>): ColorRulePages {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = scroller ?? rootRef;
  const [chosen, setPage] = useState<Page>(LIST);
  const { rules, state, fieldIds, canEdit, isOnline, edit } = colorRules;
  const rule = chosen.ruleId === undefined ? undefined : rules.find(({ id }) => id === chosen.ruleId);

  // Others can take away what a page is about.
  const isRuleGone = chosen.ruleId !== undefined && !rule;
  const node = chosen.nodeId ? findCondition(rule?.conditions, chosen.nodeId) : undefined;
  const selected = node?.type === 'predicate' ? node.rule : rule;
  const adding = chosen.part === ADD_CONDITION || chosen.part === ADD_GROUP;
  const locked = (adding || !!rule?.conditions) && colorRules.groupAccess !== 'allowed';
  const isPartGone =
    !!selected &&
    !!chosen.part &&
    (locked ||
      (!!chosen.nodeId && !node) ||
      (adding ? (node ? node.type !== 'group' : selected.about === null) : !hasPart(selected, chosen.part)));
  const page = isRuleGone ? LIST : isPartGone ? { ruleId: chosen.ruleId } : chosen;

  const pageRef = useRef(page);
  const usesKeys = useRef(false);
  const listOffset = useRef(0);
  const returnRow = useRef<string | null>(null);
  const isFirst = useRef(true);
  const { isNewRule, ruleId, part, nodeId } = page;

  const open = (next: Page) => {
    returnRow.current = usesKeys.current ? rowBehind(pageRef.current, next) : null;
    if (isList(pageRef.current)) listOffset.current = scrollerRef.current?.scrollTop ?? 0;
    setPage(next);
  };

  useEffect(() => {
    if (isRuleGone || isPartGone) setPage((current) => (isRuleGone ? LIST : { ruleId: current.ruleId }));
  }, [isRuleGone, isPartGone]);

  useLayoutEffect(() => {
    pageRef.current = { isNewRule, ruleId, part, nodeId };
    const root = rootRef.current;

    if (isFirst.current) {
      isFirst.current = false;
      return;
    }

    if (!root) return;
    if (scrollerRef.current) scrollerRef.current.scrollTop = isList(pageRef.current) ? listOffset.current : 0;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-row-id]')];
    // The mark of the focus is for people who use keys. For others, the page itself takes it: keys must reach it.
    const row = returnRow.current && rows.find(({ dataset }) => dataset.rowId === returnRow.current);

    returnRow.current = null;
    if (row) row.focus();
    else if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
  }, [isNewRule, ruleId, part, nodeId, scrollerRef]);

  // A row keeps the focus when it gets another place, or another content. The browser takes it away then.
  const focusedRow = useRef<string | null>(null);

  useLayoutEffect(() => {
    const id = focusedRow.current;
    const row = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? [])].find(
      ({ dataset }) => dataset.rowId === id
    );

    focusedRow.current = null;

    if (row) {
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: 'nearest' });
      return;
    }

    const { activeElement } = document;

    // "Move up" is turned off once the rule is the first one. The next key has to reach the page all the same.
    if (usesKeys.current && (activeElement === document.body || activeElement?.matches(':disabled')))
      rootRef.current?.focus({ preventScroll: true });
  }, [rules]);

  const back = isList(page) ? undefined : () => open(part ? { ruleId } : LIST);

  const addRule = async (fieldId: string) => {
    // A second click can come before the page is gone.
    if (!pageRef.current.isNewRule) return;
    open(LIST);
    pageRef.current = LIST;
    const id = await edit({ type: 'add', field_id: fieldId });

    // The answer takes a moment. By then, another page may be open.
    if (id && isList(pageRef.current) && rootRef.current) open({ ruleId: id });
  };

  const shownPart = selected?.parts.find(({ id }) => id === part);

  const titleOf = (): string => {
    if (isNewRule || part === PROPERTY_PAGE || (part && adding)) return t('grid.filter.selectProperty');
    if (!rule) return t('grid.conditionalColor.name');
    if (part === VALUE_PAGE && selected?.value) return fillTemplate(selected.value.title, t);
    if (shownPart) return fillTemplate(shownPart.title, t);
    // Rules have no names, so their places tell them apart.
    const name = t('grid.conditionalColor.rule');

    return rules.length > 1 ? `${name} ${rules.indexOf(rule) + 1}` : name;
  };

  const renderPage = () => {
    if (isNewRule) return <RulePropertyPage fieldIds={fieldIds} onSelect={(id) => void addRule(id)} selectedId={null} />;

    if (!rule) {
      return (
        <ColorRuleList
          onAdd={() => open({ isNewRule: true })}
          onOpen={(id) => open({ ruleId: id })}
          rules={colorRules}
          scroller={scrollerRef}
        />
      );
    }

    const predicate = selected ?? rule;
    const { id, about, value } = predicate;
    const editLeaf = editPredicate(edit, chosen.nodeId);

    if (part && adding) {
      return (
        <RulePropertyPage
          fieldIds={fieldIds}
          selectedId={null}
          onSelect={(fieldId) => {
            void edit({
              type: 'add_condition',
              id,
              field_id: fieldId,
              as_group: part === ADD_GROUP,
              parent_id: chosen.nodeId,
            });
            open({ ruleId: id });
          }}
        />
      );
    }

    if (part === PROPERTY_PAGE) {
      return (
        <RulePropertyPage
          fieldIds={fieldIds}
          onSelect={(fieldId) => {
            void editLeaf({ type: 'set_field', id, field_id: fieldId });
            open({ ruleId: id });
          }}
          selectedId={predicate.field_id}
        />
      );
    }

    if (part === VALUE_PAGE && value)
      return <RuleValuePage canEdit={canEdit} edit={editLeaf} rule={predicate} value={value} />;

    if (!shownPart) {
      return (
        <ColorRulePage
          onOpen={(next, nodeId) => open({ ruleId: id, part: next, nodeId })}
          rule={rule}
          rules={colorRules}
        />
      );
    }

    return shownPart.choices.map(({ id: choice, label }) => (
      <RuleChoice
        isSelected={choice === shownPart.choice}
        key={choice}
        onSelect={() => {
          if (choice !== shownPart.choice) void editLeaf({ type: 'choose', id, about, part: shownPart.id, choice });
          open({ ruleId: id });
        }}
        testId='color-rule-choice'
      >
        {fillTemplate(label, t)}
      </RuleChoice>
    ));
  };

  return {
    title: titleOf(),
    back,
    content: (
      <>
        {isOnline ? null : <RuleHint testId='color-rules-offline'>{t('dashboard.widget.offline')}</RuleHint>}
        {isOnline && state === 'failed' ? (
          <RuleHint testId='color-rules-failed'>{t('error.generalError')}</RuleHint>
        ) : null}
        {isList(page) ? (
          renderPage()
        ) : (
          <fieldset className='min-w-0' disabled={!canEdit}>
            {renderPage()}
          </fieldset>
        )}
        <span className='sr-only' role='status'>
          {colorRules.announcement}
        </span>
      </>
    ),
    rootProps: {
      ref: rootRef,
      tabIndex: -1,
      onKeyDown: (event) => {
        if (event.key === 'Escape') return;
        // Keys stay in the settings: a menu around them would search its rows, or close.
        event.stopPropagation();
        if (rootRef.current) focusNeighbor(rootRef.current, event);
      },
      onKeyDownCapture: ({ key, altKey }) => {
        usesKeys.current = true;
        const changesRow = key === 'Enter' || key === ' ' || (altKey && (key === 'ArrowUp' || key === 'ArrowDown'));

        focusedRow.current = (changesRow && (document.activeElement as HTMLElement | null)?.dataset.rowId) || null;
      },
      onPointerDownCapture: () => {
        usesKeys.current = false;
        focusedRow.current = null;
      },
    },
  };
}
