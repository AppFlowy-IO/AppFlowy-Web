/** Conditional color in the settings of a view: the row that opens it, and what it opens. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as ChevronIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as ConditionalColorIcon } from '@/assets/icons/conditional_color.svg';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { useSubmenuPointerGuard } from '@/components/_shared/hooks/useSubmenuPointerGuard';
import { MobileSheet } from '@/components/_shared/mobile-drawer/MobileSheet';
import {
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';

import { focusFirstRow } from './focus-first-row';
import { ColorRulesPanel, ColorRulesSheetPages, LazyColorRules, preloadColorRules } from './LazyColorRules';
import { useOffersColorRules } from './useOffersColorRules';

import type { SheetHeader } from './ColorRulesPanel';

/** The sheet of a narrow window. Its header shows what the page inside says. */
function ColorRulesSheet({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (isOpen: boolean) => void }) {
  const { t } = useTranslation();
  const [header, setHeader] = useState<SheetHeader | null>(null);

  return (
    <MobileSheet
      onBack={header?.back}
      onOpenChange={onOpenChange}
      open={isOpen}
      sheet='color-rules'
      title={header?.title ?? t('grid.conditionalColor.name')}
    >
      <LazyColorRules>
        <ColorRulesSheetPages isOpen={isOpen} onHeaderChange={setHeader} />
      </LazyColorRules>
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
          <LazyColorRules title={t('grid.conditionalColor.name')}>
            <ColorRulesPanel />
          </LazyColorRules>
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

  useEffect(() => {
    // The menu around this has just been opened.
    if (isOffered) preloadColorRules();
  }, [isOffered]);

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
