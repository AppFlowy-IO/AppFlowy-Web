import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  useCellSelector,
  useDatabaseContext,
  useFieldSelector,
  useReadOnly,
} from '@/application/database-yjs';
import { CellProps, Cell as CellType } from '@/application/database-yjs/cell.type';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as ChevronDown } from '@/assets/icons/alt_arrow_down.svg';
import ChecklistCell from '@/components/database/components/database-row/checklist/ChecklistCell';
import FileMediaCell from '@/components/database/components/database-row/file-media/FileMediaCell';
import { rowFocus } from '@/components/database/components/template/TemplateChoices';
import { TemplatePropertyValue, useTemplateProperty } from '@/components/database/components/template/TemplateProperty';
import { isFieldEditingDisabled } from '@/components/database/utils/field-editing';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import Cell from 'src/components/database/components/cell/Cell';

function RowPropertyCell({
  fieldId,
  rowId,
  onCellUpdated,
  templateStyle = false,
}: {
  fieldId: string;
  rowId: string;
  onCellUpdated?: (cell: CellType) => void;
  templateStyle?: boolean;
}) {
  const cell = useCellSelector({
    fieldId,
    rowId,
  });
  const { t } = useTranslation();

  const readOnly = useReadOnly();
  const { templateEditingRowId } = useDatabaseContext();
  const { field, clock } = useFieldSelector(fieldId);
  const fieldType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const isVerification = fieldType === FieldType.Verification;
  const relationTarget =
    templateStyle && fieldType === FieldType.Relation && field ? parseRelationTypeOption(field).database_id : undefined;
  const dynamic =
    templateStyle && (fieldType === FieldType.DateTime || fieldType === FieldType.Person || !!relationTarget);
  const property = useTemplateProperty(dynamic ? rowId : undefined, fieldId, fieldType, relationTarget);
  // A row template or a calendar draft is not a page that can be verified.
  const isReadOnlyCell =
    readOnly || isFieldEditingDisabled(fieldType) || (isVerification && templateEditingRowId === rowId);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fieldName = useMemo(() => field?.get(YjsDatabaseKey.name) || '', [field, clock]);
  const [hovering, setHovering] = React.useState<boolean>(false);
  const [editing, setEditing] = React.useState<boolean>(false);

  const isChecklist = fieldType === FieldType.Checklist;
  const isFileMedia = fieldType === FieldType.Media;
  const CellComponent = useMemo(() => {
    if (isChecklist) {
      return ChecklistCell;
    }

    if (isFileMedia) {
      return FileMediaCell;
    }

    return Cell;
  }, [isChecklist, isFileMedia]) as React.FC<CellProps<CellType>>;

  const placeholder = useMemo(() => {
    if (isVerification) return 'Click to verify';
    if (fieldType === FieldType.Rollup) return '';
    if (fieldType === FieldType.Formula) return t('grid.formula.editFormula', { defaultValue: 'Edit formula' });
    if (templateStyle) return t('grid.row.textPlaceholder', { defaultValue: 'Empty' });
    return `${t('button.add')} ${fieldName}`;
  }, [fieldName, t, fieldType, templateStyle, isVerification]);

  const pickerLabel =
    property && `${fieldName} · ${t('grid.rowTemplate.whenDuplicated', { defaultValue: 'When duplicated' })}`;
  const content =
    property?.selected && !editing ? (
      <TemplatePropertyValue token={property.selected} />
    ) : (
      <CellComponent
        cell={cell}
        placeholder={placeholder}
        fieldId={fieldId}
        rowId={rowId}
        readOnly={isReadOnlyCell}
        isHovering={hovering}
        editing={editing}
        setEditing={setEditing}
        wrap={true}
        onCellUpdated={onCellUpdated}
        {...([FieldType.LastEditedTime, FieldType.CreatedTime].includes(fieldType)
          ? {
              attrName:
                fieldType === FieldType.LastEditedTime ? YjsDatabaseKey.last_modified : YjsDatabaseKey.created_at,
            }
          : undefined)}
      />
    );

  return (
    <div
      data-testid={property ? 'template-variable-field-' + fieldId : undefined}
      data-template-token={property?.selected}
      onClick={() => {
        if (isReadOnlyCell) return;
        setEditing(true);
      }}
      onMouseEnter={() => {
        if (isReadOnlyCell) return;
        setHovering(true);
      }}
      onMouseLeave={() => {
        if (isReadOnlyCell) return;
        setHovering(false);
      }}
      className={cn(
        'relative flex h-fit min-h-[36px] flex-1 flex-wrap items-center overflow-x-hidden rounded-300 px-2 py-2 pr-1 text-sm',
        !isReadOnlyCell && !isChecklist && 'cursor-pointer',
        !isReadOnlyCell && !isChecklist && !isVerification && 'hover:bg-fill-content-hover',
        editing && fieldType === FieldType.RichText && !templateStyle &&
          'focus-within:[outline-style:solid] focus-within:outline-1 focus-within:-outline-offset-1 focus-within:outline-border-theme-thick',
        templateStyle && 'min-h-[30px] py-1.5',
        property && 'min-w-0 flex-nowrap gap-1 py-1'
      )}
    >
      {property && !isReadOnlyCell ? (
        <>
          <div className='relative min-w-0 flex-1'>{content}</div>
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                className={rowFocus}
                aria-label={pickerLabel}
                aria-expanded={editing}
                aria-haspopup='dialog'
              >
                <ChevronDown aria-hidden className='h-5 w-5 text-icon-secondary' />
              </Button>
            </TooltipTrigger>
            <TooltipContent sideOffset={4} className='max-w-xs break-words'>
              {pickerLabel}
            </TooltipContent>
          </Tooltip>
        </>
      ) : (
        content
      )}
    </div>
  );
}

export default RowPropertyCell;
