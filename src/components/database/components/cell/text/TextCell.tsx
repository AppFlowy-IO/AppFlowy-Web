import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs';
import { Cell, CellProps, TextCell as TextCellType } from '@/application/database-yjs/cell.type';
import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { notifyRichTextNewer } from '@/application/database-yjs/fields/text/rich-text-notice';
import { useCameBackOpen } from '@/components/database/components/cell/Cell.hooks';
import { usePlainTextCellEditing } from '@/components/database/components/cell/text/PlainTextCellEditing';
import { RichTextCellEditor } from '@/components/database/components/cell/text/rich-text/load';
import RichTextCellContent from '@/components/database/components/cell/text/rich-text/RichTextCellContent';
import TextCellEditing from '@/components/database/components/cell/text/TextCellEditing';
import UrlActions from '@/components/database/components/cell/text/UrlActions';
import { CellMentionContext, type PendingDate } from '@/components/editor/components/leaf/mention/CellMentionContext';
import { cn } from '@/lib/utils';
import { openUrl, processUrl } from '@/utils/url';

export function TextCell({
  cell,
  style,
  placeholder,
  readOnly,
  fieldId,
  rowId,
  editing,
  setEditing,
  wrap,
  isHovering,
  fieldType,
  fieldName,
}: CellProps<Cell>) {
  const ref = useRef<HTMLDivElement>(null);
  const databaseContext = useDatabaseContextOptional();
  const templateEditingRowId = databaseContext?.templateEditingRowId;
  // The field decides, not the cell: an empty URL cell has no cell yet. Its
  // live type comes from the renderer that picked this component, which
  // already observes the field (see CellProps).
  const cellType = fieldType ?? cell?.fieldType ?? FieldType.RichText;
  // Text fields, including the primary (title) field, are rich; URL cells
  // share this component but stay plain. So does a row template's source
  // row: templates store plain values, so formatting typed there would be
  // dropped when the template is applied.
  const isRichText = cellType === FieldType.RichText && templateEditingRowId !== rowId;
  const richText = isRichText ? (cell as TextCellType | undefined)?.richText : undefined;
  // Formatting saved by a newer version of AppFlowy is shown, never edited:
  // a request to edit shows the update notice instead (rich text spec R53).
  const requiresNewerClient = cellType === FieldType.RichText && Boolean((cell as TextCellType | undefined)?.richTextReadOnly);
  const editsAsPlainText = usePlainTextCellEditing();
  const cameBack = useCameBackOpen(editing);
  const { t } = useTranslation();

  const middleware = useCallback((data: unknown) => {
    if (typeof data !== 'string' && typeof data !== 'number') {
      return '';
    }

    return (data as string) || '';
  }, []);

  const value = middleware(cell?.data);

  const isValidUrl = useCallback((url: string) => {
    return !!processUrl(url);
  }, []);

  const showUrlActions = useMemo(() => {
    return cellType === FieldType.URL && value && isValidUrl(value) && !editing && isHovering;
  }, [value, isValidUrl, editing, isHovering, cellType]);

  const focusToEnd = useCallback((el: HTMLTextAreaElement) => {
    if (el) {
      const length = el.value.length;

      el.setSelectionRange(length, length);
      el.focus({ preventScroll: cameBack });
    }
  }, [cameBack]);

  const pending = useRef<PendingDate | null>(null);
  const mentions = useMemo(() => ({
    pending,
    edit: !readOnly && !requiresNewerClient && !editsAsPlainText && setEditing ? () => setEditing(true) : undefined,
  }), [readOnly, requiresNewerClient, editsAsPlainText, setEditing]);

  const exitEditing = useCallback(() => {
    pending.current = null;
    setEditing?.(false);
  }, [setEditing]);

  const blocked = Boolean(editing && requiresNewerClient);

  useEffect(() => {
    if (!blocked) return;
    notifyRichTextNewer();
    exitEditing();
  }, [blocked, exitEditing]);

  const plainTextEditor = editing ? (
    <TextCellEditing
      templateStyle={cellType === FieldType.RichText && templateEditingRowId === rowId}
      ref={focusToEnd}
      defaultValue={value}
      placeholder={placeholder}
      fieldId={fieldId}
      rowId={rowId}
      onExit={exitEditing}
    />
  ) : null;

  return (
    <CellMentionContext.Provider value={mentions}>
      <div
        ref={ref}
        style={style}
        onClick={(e) => {
          if (readOnly) {
            // Formatted text opens its own links and chips.
            if (!richText && value && isValidUrl(value)) {
              e.stopPropagation();
              void openUrl(value, '_blank');
            }

            return;
          }
        }}
        className={cn(
          `text-cell w-full text-sm ${readOnly ? 'select-auto' : 'cursor-pointer'}`,
          !value && placeholder ? 'text-text-tertiary' : '',
          // A link only once there is one: the placeholder stays a hint.
          cellType === FieldType.URL && value ? '!text-text-action underline hover:text-text-action-hover' : '',
          wrap ? ' whitespace-pre-wrap break-words' : 'whitespace-nowrap'
        )}
      >
        {!editing || blocked ? (
          <>
            {richText ? (
              <RichTextCellContent rowId={rowId} delta={richText} text={value} wrap={wrap} />
            ) : (
              <div className={wrap ? undefined : 'truncate'} title={!wrap && value ? value : undefined}>
                {value || placeholder || ''}
              </div>
            )}
            {requiresNewerClient && !readOnly && isHovering ? (
              <span
                data-testid={'rich-text-read-only-badge'}
                title={t('grid.row.richTextRequiresNewerVersion')}
                className={'absolute right-1 top-1 rounded bg-fill-content-hover px-1 text-xs text-text-tertiary'}
              >
                {t('grid.row.richTextReadOnlyBadge')}
              </span>
            ) : null}
          </>
        ) : isRichText && !editsAsPlainText ? (
          <ErrorBoundary
            key={JSON.stringify([databaseContext?.workspaceId, rowId, fieldId])}
            fallback={plainTextEditor}
          >
            <RichTextCellEditor
              value={value}
              richText={richText}
              placeholder={placeholder}
              // The property's name, or the hint where there is none to show.
              ariaLabel={fieldName || placeholder}
              fieldId={fieldId}
              rowId={rowId}
              cameBack={cameBack}
              onExit={exitEditing}
            />
          </ErrorBoundary>
        ) : (
          plainTextEditor
        )}
        {showUrlActions && (
          <div className={'absolute right-1 top-1'}>
            <UrlActions url={value} />
          </div>
        )}
      </div>
    </CellMentionContext.Provider>
  );
}
