import { useMemo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useFieldSelector, useReadOnly } from '@/application/database-yjs';
import { useProjectedFieldName } from '@/application/database-yjs/field-projection';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as AIIndicatorSvg } from '@/assets/icons/database/ai.svg';
import GridFieldMenu from '@/components/database/components/grid/grid-column/GridFieldMenu';
import GridNewProperty from '@/components/database/components/grid/grid-column/GridNewProperty';
import { GridColumnType, RenderColumn } from '@/components/database/components/grid/grid-column/useRenderFields';
import { useGridRowContext } from '@/components/database/components/grid/grid-row/GridRowContext';
import { GridHeaderFrame } from '@/components/database/components/grid/GridFrames';
import { useGridOptions, useGridStickyHeaderShown } from '@/components/database/grid/useGridContext';
import { isFieldEditingDisabled } from '@/components/database/utils/field-editing';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { FieldDisplay } from 'src/components/database/components/field/FieldDisplay';

import { ResizeHandle } from './ResizeHandle';

const DASHBOARD_HEADER_ICON_CLASS = '!h-4 !w-4 shrink-0 text-dash-tool-icon';

export function GridHeaderColumn({
  column,
  rowKey,
  onResizeColumnStart,
}: {
  column: RenderColumn;
  /** The render key of the cell's header row: a grouped grid repeats the header row once per group. */
  rowKey: string;
  onResizeColumnStart?: (fieldId: string, element: HTMLElement) => void;
}) {
  const readOnly = useReadOnly();
  // A dashboard widget's grid draws its header glyphs as dashboard chrome:
  // 16px in the tool-icon colour, the same as desktop.
  const { headerIcons, fields } = useGridOptions();
  const fixed = fields?.structure === 'fixed';
  const iconClassName = headerIcons === 'dashboard' ? DASHBOARD_HEADER_ICON_CLASS : undefined;
  const fieldId = column.fieldId || '';
  const { t } = useTranslation();

  const showStickyHeader = useGridStickyHeaderShown();
  const { isSticky } = useGridRowContext();
  const { field } = useFieldSelector(fieldId);
  const type = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const isAIField = [FieldType.Summary, FieldType.Translate].includes(type);
  const isEditingDisabled = isFieldEditingDisabled(type);
  const isNewProperty = column.type === GridColumnType.NewProperty;
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useProjectedFieldName(fieldId) ?? field?.get(YjsDatabaseKey.name);
  const fieldName = typeof name === 'string' ? name : '';
  const tooltipContent = isEditingDisabled ? t('common.desktopOnly') : fieldName;
  // The field menu belongs to the header row in view: the sticky one while it shows, else the grid's own.
  const displayMenu = showStickyHeader === Boolean(isSticky);
  const children = useMemo(() => {
    const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
      // The other row's copy, focused before a pin or unpin, has no menu to open.
      if (readOnly || !displayMenu) return;
      e.stopPropagation();
      setMenuOpen(true);
    };

    const triggerProps = {
      'data-testid': `grid-field-header-${fieldId}`,
      onClick: handleClick,
      className: 'flex h-full flex-1 items-center overflow-hidden focus-visible:outline-none',
    };
    const triggerContent = (
      <>
        <FieldDisplay
          fieldId={fieldId}
          showRelationDatabaseName={!fixed}
          className={'flex-1 justify-start gap-[10px] overflow-hidden text-left'}
          iconClassName={iconClassName}
        />
        {isAIField && <AIIndicatorSvg className={'h-5 w-5 text-text-featured'} />}
      </>
    );

    return (
      <GridHeaderFrame style={{ cursor: readOnly ? 'default' : 'pointer' }}>
        <Tooltip disableHoverableContent delayDuration={500}>
          <TooltipTrigger {...triggerProps}>{triggerContent}</TooltipTrigger>
          <TooltipContent side={'right'}>{tooltipContent}</TooltipContent>
        </Tooltip>

        {onResizeColumnStart && !readOnly && fieldId && (
          <ResizeHandle fieldId={fieldId} onResizeStart={onResizeColumnStart} />
        )}
      </GridHeaderFrame>
    );
  }, [displayMenu, fieldId, fixed, iconClassName, isAIField, onResizeColumnStart, readOnly, tooltipContent]);

  if (isNewProperty) {
    return <GridNewProperty rowKey={rowKey} />;
  }

  // The menu sits beside the content, so moving it between the two header rows
  // as the sticky header pins or unpins mounts or unmounts only the menu.
  return (
    <>
      {children}
      {!readOnly && displayMenu && (
        <GridFieldMenu
          fixedColumns={fixed}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          fieldId={fieldId}
          rowKey={rowKey}
          isSticky={isSticky}
        />
      )}
    </>
  );
}

export default GridHeaderColumn;
