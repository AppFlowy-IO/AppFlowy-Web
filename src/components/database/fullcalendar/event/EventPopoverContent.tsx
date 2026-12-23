import dayjs from 'dayjs';
import { uniqBy } from 'lodash-es';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  isAIFieldType,
  useDatabaseContextOptional,
  useFieldsSelector,
  useNavigateToRow,
  usePrimaryFieldId,
} from '@/application/database-yjs';
import { Cell } from '@/application/database-yjs/cell.type';
import { useReadOnly } from '@/application/database-yjs/context';
import { useDuplicateRowDispatch } from '@/application/database-yjs/dispatch';
import { ReactComponent as CenterPeekIcon } from '@/assets/icons/center_peek.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/copy.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as SidePeekIcon } from '@/assets/icons/side_peek.svg';
import { useAIEnabled } from '@/components/app/app.hooks';
import { PlainTextCellEditing } from '@/components/database/components/cell/text/PlainTextCellEditing';
import RowPropertyPrimitive from '@/components/database/components/database-row/RowPropertyPrimitive';
import { EventTitle } from '@/components/database/fullcalendar/event/EventTitle';
import { useRowPeekCanShow } from '@/components/database/row-peek/RowPeekLayout';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Log } from '@/utils/log';

import { useEventContext } from '../CalendarContent';

function EventPopoverContent({
  rowId,
  onCloseEvent,
  onGotoDate,
  onRequestDelete,
  onSubmit,
  onExpand,
  isDraft = false,
}: {
  rowId: string;
  isDraft?: boolean;
  onSubmit?: () => void;
  onExpand?: () => void;
  onCloseEvent: () => void;
  onGotoDate: (date: Date) => void;
  onRequestDelete: () => void;
}) {
  const readOnly = useReadOnly();
  const primaryFieldId = usePrimaryFieldId();
  const { setOpenEventRowId, markEventAsNew, markEventAsUpdate } = useEventContext();
  const duplicateRowDispatch = useDuplicateRowDispatch();
  const navigateToRow = useNavigateToRow();
  const { t } = useTranslation();
  const context = useDatabaseContextOptional();
  const canShowSidePeek = useRowPeekCanShow();
  const side = canShowSidePeek && !context?.openPageModalViewId;
  const openPeekLabel = t(side ? 'grid.rowPage.openAsSidePeekPanel' : 'grid.rowPage.openAsCenterPeekPanel');
  const [activePropertyId, setActivePropertyId] = useState<string | null>(null);

  const fields = useFieldsSelector();
  const aiEnabled = useAIEnabled();
  const filteredFields = useMemo(() => {
    return uniqBy(
      fields.filter((column) => column.fieldId !== primaryFieldId && (aiEnabled || !isAIFieldType(column.fieldType))),
      'fieldId'
    );
  }, [aiEnabled, fields, primaryFieldId]);

  // Handle delete action
  const handleDelete = useCallback(() => {
    Log.debug('[EventPopoverContent] Delete button clicked for row:', rowId);
    onRequestDelete();
  }, [onRequestDelete, rowId]);

  // Handle duplicate action
  const handleDuplicate = useCallback(async () => {
    Log.debug('[EventPopoverContent] Duplicate button clicked for row:', rowId);
    try {
      const newRowId = await duplicateRowDispatch(rowId);

      if (!newRowId) return;
      Log.debug('[EventPopoverContent] Row duplicated successfully. New row ID:', newRowId);

      // Mark the new event as new to trigger auto-open popover
      markEventAsNew(newRowId);

      // Close current popover
      setOpenEventRowId(null);

      Log.debug('[EventPopoverContent] New row marked as new and will auto-open popover');
    } catch (error) {
      console.error('[EventPopoverContent] Failed to duplicate row:', error);
    }
  }, [rowId, duplicateRowDispatch, setOpenEventRowId, markEventAsNew]);

  const handleCellUpdated = useCallback(
    (cell: Cell) => {
      if (cell.fieldType === FieldType.DateTime) {
        if (isDraft) return;
        markEventAsUpdate(rowId);
        if (cell.data) {
          onGotoDate(dayjs.unix(Number(cell.data)).toDate());
        }
      }
    },
    [isDraft, markEventAsUpdate, onGotoDate, rowId]
  );

  return (
    <div
      data-testid={isDraft ? 'calendar-event-draft-editor' : undefined}
      className={'appflowy-scroller max-h-[560px] w-full min-w-0 overflow-y-auto px-3 py-2'}
    >
      {/* Desktop's `EventEditorControls` order: delete, open as side peek,
          duplicate. Close is web-only; desktop dismisses the popover by
          clicking outside it. */}
      <div className={'sticky top-0 flex w-full items-center justify-end gap-1'}>
        {/* Delete button */}
        {!readOnly && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                data-testid='calendar-event-delete'
                variant='ghost'
                size='icon'
                className='hover:text-text-error'
                onClick={handleDelete}
              >
                <DeleteIcon className='h-5 w-5' />
              </Button>
            </TooltipTrigger>
            <TooltipContent side='top'>{t('button.delete')}</TooltipContent>
          </Tooltip>
        )}

        {/* Open the row; the database opens calendar rows in side peek and
            falls back to center peek when side peek is unavailable. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              data-testid='calendar-event-open-peek'
              size={'icon'}
              variant={'ghost'}
              aria-label={openPeekLabel}
              onClick={(e) => {
                e.stopPropagation();
                if (onExpand) {
                  onExpand();
                  return;
                }

                onCloseEvent();
                navigateToRow?.(rowId);
              }}
            >
              {side ? (
                <SidePeekIcon aria-hidden className='h-5 w-5' />
              ) : (
                <CenterPeekIcon aria-hidden className='h-5 w-5' />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side='top'>{openPeekLabel}</TooltipContent>
        </Tooltip>

        {/* Duplicate button */}
        {!readOnly && !isDraft && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button data-testid='calendar-event-duplicate' variant='ghost' size='icon' onClick={handleDuplicate}>
                <DuplicateIcon className='h-5 w-5' />
              </Button>
            </TooltipTrigger>
            <TooltipContent side='top'>{t('calendar.duplicateEvent')}</TooltipContent>
          </Tooltip>
        )}

        {/* Close button */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant='ghost' size='icon' onClick={onCloseEvent}>
              <CloseIcon className='h-4 w-4' />
            </Button>
          </TooltipTrigger>
          <TooltipContent side='top'>{t('button.close')}</TooltipContent>
        </Tooltip>
      </div>
      {/* This popover is a modal Radix layer, which blocks the rich text
          editor's own overlays (mention panel, link editor); Text
          properties here edit as plain text. */}
      <PlainTextCellEditing.Provider value>
        <div className={'event-properties flex w-full flex-1 flex-col overflow-y-auto px-0.5'}>
          {primaryFieldId && (
            <EventTitle onSubmit={onSubmit} onCloseEvent={onCloseEvent} rowId={rowId} fieldId={primaryFieldId} />
          )}
          {filteredFields.map((field) => {
            return (
              <RowPropertyPrimitive
                isActive={activePropertyId === field.fieldId}
                setActivePropertyId={setActivePropertyId}
                fieldId={field.fieldId}
                rowId={rowId}
                key={field.fieldId}
                onCellUpdated={handleCellUpdated}
                showPropertyName={false}
                disableFieldEditing={isDraft}
              />
            );
          })}
        </div>
      </PlainTextCellEditing.Provider>
    </div>
  );
}

export default EventPopoverContent;
