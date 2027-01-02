import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useSortsSelector } from '@/application/database-yjs';
import type { FieldType } from '@/application/database-yjs/database.type';
import { ReactComponent as DragIcon } from '@/assets/icons/drag.svg';
import { ReactComponent as AddIcon } from '@/assets/icons/plus.svg';
import DeleteRowConfirm from '@/components/database/components/database-row/DeleteRowConfirm';
import {
  useHoverControlsActions,
  useHoverControlsDisplay,
} from '@/components/database/components/grid/controls/HoverControls.hooks';
import { HoverControlsProvider } from '@/components/database/components/grid/controls/HoverControlsContext';
import RowMenu from '@/components/database/components/grid/controls/RowMenu';
import { ItemState } from '@/components/database/components/grid/drag-and-drop/GridDragContext';
import ClearSortingConfirm from '@/components/database/components/sorts/ClearSortingConfirm';
import { useGridOptions } from '@/components/database/grid/useGridContext';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { isMac } from '@/utils/hotkeys';

/** An `icon-sm` button (`w-6`). */
const ACCESSORY_BUTTON_WIDTH = 24;
/** The controls' transparent border, one px per side. */
const CONTROLS_BORDER_WIDTH = 2;

/** Gutter that fits both row controls (add and menu). */
export const HOVER_CONTROLS_WIDTH = 2 * ACCESSORY_BUTTON_WIDTH + CONTROLS_BORDER_WIDTH;
/** Gutter that fits the compact controls (the menu / drag button alone). */
export const COMPACT_HOVER_CONTROLS_WIDTH = ACCESSORY_BUTTON_WIDTH + CONTROLS_BORDER_WIDTH;

/**
 * Tooltip texts render only while their tooltip shows: a row's controls
 * translate nothing for tooltips that never open (W8).
 */
function AddRowTooltipText() {
  const { t } = useTranslation();

  return (
    <>
      {t('tooltip.addNewRow')}
      <TooltipShortcut>{`${isMac() ? t('blockActions.addAboveMacCmd') : t('blockActions.addAboveCmd')} ${t(
        'blockActions.addAboveTooltip'
      )}`}</TooltipShortcut>
    </>
  );
}

function RowMenuTooltipText({ canDrag }: { canDrag: boolean }) {
  const { t } = useTranslation();

  return canDrag ? (
    <>
      {t('tooltip.dragRow')}
      <TooltipShortcut>{t('tooltip.openMenu')}</TooltipShortcut>
    </>
  ) : (
    <>{t('tooltip.openMenu')}</>
  );
}

function HoverControlsImpl({
  rowId,
  rowKey,
  groupFieldId,
  groupFieldType,
  groupId,
  dragHandleRef,
  canDrag = true,
  compact = false,
}: {
  rowId: string;
  rowKey: string;
  groupFieldId?: string;
  groupFieldType?: FieldType;
  groupId?: string;
  canDrag?: boolean;
  /**
   * Only the menu / drag button, for a gutter narrower than
   * `HOVER_CONTROLS_WIDTH` (a dashboard widget): the row menu offers
   * "insert above / below" too, so nothing is lost.
   */
  compact?: boolean;
  dragHandleRef?: (node: HTMLDivElement | null) => void;
  state: ItemState;
}) {
  const { ref } = useHoverControlsDisplay(rowKey);
  const { rows } = useGridOptions();

  // The controls outlive the menu and its sorting confirmation. Atomic row
  // creation must keep its owner mounted until the server commits.
  const actions = useHoverControlsActions(rowId, groupFieldId, groupId, groupFieldType);
  const { onAddRowBelow, onAddRowAbove, addAboveLoading, addBelowLoading } = actions;
  const { t } = useTranslation();

  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [openPrevented, setOpenPrevented] = useState<boolean>(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState<boolean>(false);
  // The delete confirm mounts the first time it opens and stays for its exit transition.
  const [deleteConfirmMounted, setDeleteConfirmMounted] = useState<boolean>(false);
  const sorts = useSortsSelector();
  const hasSorted = sorts.length > 0;
  const continueRef = useRef<(() => void) | null>(null);

  const showPreventDialog = useCallback(
    (continueFn: () => void) => {
      if (hasSorted) {
        setOpenPrevented(true);
        continueRef.current = continueFn;
      } else {
        continueFn();
      }
    },
    [hasSorted]
  );
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const openDeleteConfirm = useCallback(() => {
    setDeleteConfirmMounted(true);
    setDeleteConfirmOpen(true);
  }, []);
  const hoverControlsContext = useMemo(() => ({ showPreventDialog }), [showPreventDialog]);

  return (
    <HoverControlsProvider value={hoverControlsContext}>
      <div
        ref={ref}
        style={{
          minHeight: 34,
        }}
        className={cn(
          'relative left-0 flex w-full items-start justify-end border border-transparent focus-within:!pointer-events-auto focus-within:!opacity-100',
          // A widget row is 36px plus its divider (addendum A5.2): the handle
          // keeps its offset from the top but must not stretch the row to 38.
          compact ? 'pt-1.5' : 'py-1.5'
        )}
      >
        {compact || !actions.canInsert || rows?.showAddButtons === false ? null : (
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <Button
                loading={addBelowLoading || addAboveLoading}
                tabIndex={-1}
                variant={'ghost'}
                size={'icon-sm'}
                className={'text-icon-secondary'}
                data-testid='row-add-button'
                onClick={async (e) => {
                  e.stopPropagation();
                  const altKey = e.altKey;

                  showPreventDialog(() => {
                    if (altKey) {
                      void onAddRowAbove();
                    } else {
                      void onAddRowBelow();
                    }
                  });
                }}
              >
                {addBelowLoading || addAboveLoading ? (
                  <Progress variant={'primary'} />
                ) : (
                  <AddIcon className={'h-5 w-5'} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <AddRowTooltipText />
            </TooltipContent>
          </Tooltip>
        )}
        <div ref={dragHandleRef} className='flex shrink-0' data-parity-id='dash-widget-grid-row-controls'>
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger
                  asChild
                  onPointerDownCapture={(event) => {
                    // Radix opens on pointer-down and prevents the native drag.
                    // Keep the browser default and open only after a completed click.
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    if (event.button === 0 && !event.ctrlKey) setMenuOpen((open) => !open);
                  }}
                >
                  <Button
                    asChild
                    aria-label={canDrag ? `${t('tooltip.dragRow')}. ${t('tooltip.openMenu')}` : t('tooltip.openMenu')}
                    className='text-icon-secondary focus-visible:ring-1 focus-visible:ring-fill-theme-thick'
                    data-testid='row-accessory-button'
                    size='icon-sm'
                    variant='ghost'
                  >
                    {/* Firefox will not start an ancestor's native drag from a button. */}
                    <div role='button' tabIndex={0}>
                      <DragIcon aria-hidden='true' className='h-5 w-5' />
                    </div>
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              {!menuOpen && (
                <TooltipContent>
                  <RowMenuTooltipText canDrag={canDrag} />
                </TooltipContent>
              )}
            </Tooltip>
            {/* Mounted only while open: the menu has no exit animation (W8). */}
            {menuOpen && (
              <RowMenu
                rowId={rowId}
                actions={actions}
                onClose={closeMenu}
                onDelete={openDeleteConfirm}
              />
            )}
          </DropdownMenu>
        </div>
      </div>
      {openPrevented && (
        <ClearSortingConfirm
          open={openPrevented}
          onClose={() => {
            setOpenPrevented(false);
          }}
          onRemoved={() => {
            continueRef.current?.();
            continueRef.current = null;
          }}
        />
      )}
      {deleteConfirmMounted && (
        <DeleteRowConfirm
          open={deleteConfirmOpen}
          confirmation={rows?.deleteConfirmation}
          onClose={() => {
            setDeleteConfirmOpen(false);
          }}
          rowIds={[rowId]}
        />
      )}
    </HoverControlsProvider>
  );
}

/**
 * Memoized: a row re-renders whenever a sideways scroll changes the columns it
 * renders, and its controls (two tooltips, a menu, buttons) have nothing new then.
 */
export const HoverControls = memo(HoverControlsImpl);

export default HoverControls;
