/** What the menu and the sheet of the color rules show. `LazyColorRules` loads it when it is needed. */
import { RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useLatest } from '@/components/_shared/hooks/useLatest';
import { DropdownMenuLabel } from '@/components/ui/dropdown-menu';

import { focusFirstRow } from './focus-first-row';
import { RulePageHeader } from './RuleRows';
import { useColorRulePages } from './useColorRulePages';
import { useColorRules } from './useColorRules';

/** Escape leaves a page. In the list it closes the menu or sheet around the settings, as everywhere. */
function useEscape(rootRef: RefObject<HTMLElement>, back: (() => void) | undefined) {
  const backRef = useRef(back);

  useEffect(() => {
    backRef.current = back;
  }, [back]);

  useEffect(() => {
    // The menu and the sheet around this listen on the document, and began earlier. The window gets the key first.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const root = rootRef.current;

      if (event.key !== 'Escape' || !root || !backRef.current) return;
      // It belongs to the input method that somebody types with. The menu around the page must not get it either.
      if (event.isComposing || event.keyCode === 229) {
        event.stopImmediatePropagation();
        return;
      }

      const scope = root.closest('[role="menu"], [role="dialog"]') ?? root;
      const { activeElement } = document;

      // A menu that is open above the page closes first.
      if (activeElement && activeElement !== document.body && !scope.contains(activeElement)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      backRef.current();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [rootRef]);
}

export function ColorRulesPanel() {
  const { t } = useTranslation();
  const rules = useColorRules();
  const { title, back, content, rootProps } = useColorRulePages(rules);
  const isLoading = rules.state === 'loading';
  const { ref } = rootProps;

  useEscape(ref, back);

  useLayoutEffect(() => {
    const menu = ref.current?.closest('[role="menu"]');

    // Somebody opened it with a key, before it had a row that could take the focus.
    if (!isLoading && menu && menu === document.activeElement) focusFirstRow(menu);
  }, [ref, isLoading]);

  return (
    <div
      {...rootProps}
      aria-label={title}
      className='appflowy-scroller flex max-h-[min(560px,calc(100vh-32px))] w-full flex-col overflow-y-auto overflow-x-hidden p-2 outline-none'
      data-testid='color-rules-panel'
      role='group'
    >
      {back ? (
        <RulePageHeader backLabel={t('button.back')} onBack={back} title={title} />
      ) : (
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
      )}
      {content}
    </div>
  );
}

/** What a page puts into the header of the sheet. */
export interface SheetHeader {
  title: string;
  back: (() => void) | undefined;
}

interface SheetPagesProps {
  isOpen: boolean;
  onHeaderChange: (header: SheetHeader | null) => void;
}

/** The content of the sheet. It outlives `isOpen` for as long as the sheet takes to close. */
export function ColorRulesSheetPages({ isOpen, onHeaderChange }: SheetPagesProps) {
  const scrollerRef = useRef<HTMLElement | null>(null);
  const { title, back, content, rootProps } = useColorRulePages(useColorRules(isOpen), scrollerRef);
  const backRef = useLatest(back);
  const hasBack = back !== undefined;

  useEscape(rootProps.ref, back);

  useLayoutEffect(() => {
    onHeaderChange({ title, back: hasBack ? () => backRef.current?.() : undefined });
    return () => onHeaderChange(null);
  }, [title, hasBack, backRef, onHeaderChange]);

  return (
    <div
      {...rootProps}
      // The sheet scrolls its body, which is around this.
      ref={(root) => {
        (rootProps.ref as { current: HTMLDivElement | null }).current = root;
        scrollerRef.current = root?.parentElement ?? null;
      }}
      className='-mx-2 outline-none'
      data-testid='color-rules-panel'
    >
      {content}
    </div>
  );
}
