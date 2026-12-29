import { lazy, Suspense, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { CellProps, FormulaCell as FormulaCellType } from '@/application/database-yjs/cell.type';
import { formatFormulaText, FormulaTextValue, FormulaValue } from '@/application/database-yjs/fields/formula';
import { formatFormulaIssue } from '@/application/database-yjs/fields/formula/errors';
import { RollupShowAsType } from '@/application/database-yjs/fields/rollup/rollup.type';
import { DateFormat, TimeFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { ReactComponent as CheckboxCheckSvg } from '@/assets/icons/check_filled.svg';
import { ReactComponent as CheckboxUncheckSvg } from '@/assets/icons/uncheck.svg';
import { ReactComponent as WarningSvg } from '@/assets/icons/warning.svg';
import { ShowAsVisualization } from '@/components/database/components/cell/rollup/ShowAsVisualization';
import { getRollupVisualizationColor } from '@/components/database/components/property/rollup/visualization';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { FormulaTextContent } from './FormulaTextContent';

const FormulaEditorPopover = lazy(() =>
  import('@/components/database/components/property/formula/FormulaEditorPopover').then(
    ({ FormulaEditorPopover: Component }) => ({ default: Component })
  )
);

function containsDate(value: FormulaValue): boolean {
  return value.type === 'date' || (value.type === 'list' && value.items.some(containsDate));
}

/** Styled result text with dates in the viewer's formats; only formula cells read the user. */
function useFormulaDisplayText(cell?: FormulaCellType): FormulaTextValue {
  // Optional: cells also render in embeds and tests without the app shell.
  const currentUser = useCurrentUserOptional();
  const dateFormat = currentUser?.metadata?.[MetadataKey.DateFormat] as DateFormat | undefined;
  const timeFormat = currentUser?.metadata?.[MetadataKey.TimeFormat] as TimeFormat | undefined;

  return useMemo(() => {
    if (!cell) return { type: 'text', value: '' };
    if (cell.error || !cell.value || !containsDate(cell.value)) {
      return { type: 'text', value: cell.data ?? '', runs: cell.runs };
    }

    return formatFormulaText(cell.value, { numberFormat: cell.numberFormat, dateFormat, timeFormat });
  }, [cell, dateFormat, timeFormat]);
}

export function formulaVisualizationRatio(rawNumeric: number, divisor: number) {
  if (!Number.isFinite(rawNumeric) || rawNumeric <= 0) return 0;
  return Math.min(rawNumeric / (divisor > 0 ? divisor : 100), 1);
}

// Radix mounts this child when the tooltip opens. A single broken formula can affect every row.
function FormulaErrorDetails({ cell }: { cell: FormulaCellType }) {
  const { t } = useTranslation();

  return (
    <>
      {cell.missingPropertyRef !== undefined ? (
        <span>
          {t('grid.formula.missingPropertyDescription', {
            defaultValue: 'A property used by this formula is missing. It may have been deleted.',
          })}
        </span>
      ) : null}
      {cell.issue ? formatFormulaIssue(cell.issue, t) : cell.error}
    </>
  );
}

export function FormulaCell({
  cell,
  style,
  placeholder,
  rowId,
  fieldId,
  wrap,
  editing,
  setEditing,
  readOnly,
  isCardCell,
}: CellProps<FormulaCellType>) {
  const { t } = useTranslation();
  const display = useFormulaDisplayText(cell);
  const value = display.value;
  const isMissingProperty = cell?.missingPropertyRef !== undefined;
  const isBoolean = cell?.resultType === 'boolean' && !cell.error;
  const visualization = cell?.visualization;
  const canVisualize =
    !isCardCell &&
    !cell?.error &&
    cell?.resultType === 'number' &&
    cell.rawNumeric !== undefined &&
    visualization !== undefined &&
    visualization.type !== RollupShowAsType.Number;
  const isEmpty = !value && !isBoolean && !cell?.error;
  const handleOpenChange = useCallback(
    (open: boolean) => {
      setEditing?.(open);
    },
    [setEditing]
  );

  let content: React.ReactNode;

  if (cell?.error) {
    content = (
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <span
            className={'flex min-w-0 items-center gap-1 text-text-error'}
            data-testid={`formula-cell-error-${rowId}-${fieldId}`}
            tabIndex={0}
          >
            <WarningSvg className={'h-4 w-4 shrink-0'} />
            <span className={'truncate'}>
              {isMissingProperty
                ? t('grid.formula.missingProperty', { defaultValue: 'Missing property' })
                : t('grid.formula.error', { defaultValue: 'Error' })}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent side={'top'} className={'max-w-[320px] whitespace-pre-wrap break-words'}>
          <FormulaErrorDetails cell={cell} />
        </TooltipContent>
      </Tooltip>
    );
  } else if (isBoolean) {
    content = cell?.rawBoolean ? (
      <CheckboxCheckSvg className={'h-5 w-5 text-text-action'} data-testid={'formula-checked-icon'} />
    ) : (
      <CheckboxUncheckSvg className={'h-5 w-5 text-border-primary'} data-testid={'formula-unchecked-icon'} />
    );
  } else if (canVisualize && cell && visualization) {
    content = (
      <ShowAsVisualization
        type={visualization.type}
        ratio={formulaVisualizationRatio(cell.rawNumeric ?? 0, visualization.divisor)}
        color={getRollupVisualizationColor(visualization.color)}
        value={value}
        showValue={Boolean(visualization.showNumber && value)}
        testIdPrefix={'formula'}
      />
    );
  } else {
    content = <FormulaTextContent text={value || (cell?.isBlank ? placeholder : '') || ''} runs={display.runs} />;
  }

  return (
    <div
      style={style}
      data-testid={`formula-cell-${rowId}-${fieldId}`}
      data-result-type={cell?.resultType}
      className={cn(
        // Not positioned: the editor anchors to the host cell (grid cell or row page value) around it.
        'formula-cell flex w-full items-center gap-1',
        isEmpty && placeholder ? 'text-text-tertiary' : '',
        cell?.resultType === 'number' && !canVisualize ? 'justify-end text-right' : '',
        wrap
          ? 'flex-wrap overflow-x-hidden whitespace-pre-wrap break-words'
          : 'appflowy-hidden-scroller h-full w-full flex-nowrap overflow-x-auto overflow-y-hidden whitespace-nowrap'
      )}
    >
      {content}
      {cell?.error && isMissingProperty && !readOnly && setEditing ? (
        <button
          type={'button'}
          className={'shrink-0 text-xs text-text-action underline'}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            setEditing(true);
          }}
        >
          {t('grid.formula.editFormula', { defaultValue: 'Edit formula' })}
        </button>
      ) : null}
      {editing && !readOnly ? (
        <Suspense fallback={null}>
          <FormulaEditorPopover fieldId={fieldId} rowId={rowId} open={editing} onOpenChange={handleOpenChange} />
        </Suspense>
      ) : null}
    </div>
  );
}

export default FormulaCell;
