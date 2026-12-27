/** Conditional color in the settings of a view: the row that opens it, and what it opens. */
import {
  createContext,
  ReactNode,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as ChevronIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as ConditionalColorIcon } from '@/assets/icons/conditional_color.svg';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { useSubmenuPointerGuard } from '@/components/_shared/hooks/useSubmenuPointerGuard';
import { MobileSheet } from '@/components/_shared/mobile-drawer';
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';

import { RulePageHeader } from './RuleRows';
import { useColorRulePages } from './useColorRulePages';
import { useColorRules } from './useColorRules';
import { useOffersColorRules } from './useOffersColorRules';

/** Escape leaves a page. In the list it closes the menu or sheet around the settings, as everywhere. */
function useEscape(rootRef: RefObject<HTMLElement>, back: (() => void) | undefined) {
  const backRef = useRef(back);

  useEffect(() => {
    backRef.current = back;
  }, [back]);

  useEffect(() => {
    // The menu and the sheet listen in the same way, but after this: they are around it.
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

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [rootRef]);
}

const focusFirstRow = (menu: Element) => menu.querySelector<HTMLElement>('[data-row-id]:not(:disabled)')?.focus();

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

function ColorRulesSheet({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (isOpen: boolean) => void }) {
  const scrollerRef = useRef<HTMLElement | null>(null);
  const { title, back, content, rootProps } = useColorRulePages(useColorRules(isOpen), scrollerRef);

  useEscape(rootProps.ref, back);

  return (
    <MobileSheet onBack={back} onOpenChange={onOpenChange} open={isOpen} sheet='color-rules' title={title}>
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
    </MobileSheet>
  );
}

const OpenSheetContext = createContext<(() => void) | null>(null);

/** Holds the sheet of a narrow window. It outlives the menu that opens it, so it belongs to the view. */
export function ColorRulesSheetHost({ children }: { children: ReactNode }) {
  const [sheet, setSheet] = useState({ openings: 0, isOpen: false });
  const open = useCallback(() => setSheet(({ openings }) => ({ openings: openings + 1, isOpen: true })), []);
  const onOpenChange = useCallback((isOpen: boolean) => setSheet((current) => ({ ...current, isOpen })), []);

  return (
    <OpenSheetContext.Provider value={open}>
      {children}
      {sheet.openings > 0 ? (
        <ColorRulesSheet isOpen={sheet.isOpen} key={sheet.openings} onOpenChange={onOpenChange} />
      ) : null}
    </OpenSheetContext.Provider>
  );
}

function ColorRulesSubmenu() {
  const { t } = useTranslation();
  const { contentRef, onTriggerPointerLeave } = useSubmenuPointerGuard();

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid='color-rules-trigger' onPointerLeave={onTriggerPointerLeave}>
        <ConditionalColorIcon aria-hidden='true' />
        {t('grid.conditionalColor.name')}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          className='w-[300px] p-0'
          onFocusCapture={(event) => {
            // The rows are no items of the menu, which gives the focus only to its own box.
            if (event.target === event.currentTarget) focusFirstRow(event.currentTarget);
          }}
          ref={contentRef}
        >
          <ColorRulesPanel />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

/** **Conditional color** in the settings of a view. */
export function ColorRulesSettings() {
  const { t } = useTranslation();
  const isOffered = useOffersColorRules();
  const isNarrow = useMobileContext();
  const openSheet = useContext(OpenSheetContext);

  if (!isOffered) return null;
  if (!isNarrow || !openSheet) return <ColorRulesSubmenu />;

  return (
    <DropdownMenuItem data-testid='color-rules-trigger' onSelect={openSheet}>
      <ConditionalColorIcon aria-hidden='true' />
      {t('grid.conditionalColor.name')}
      <ChevronIcon aria-hidden='true' className='ml-auto text-icon-tertiary' />
    </DropdownMenuItem>
  );
}
