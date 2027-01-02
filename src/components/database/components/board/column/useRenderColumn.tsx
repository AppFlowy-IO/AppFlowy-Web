import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, parseSelectOptionTypeOptions, useFieldSelector } from '@/application/database-yjs';
import { type BoardColumnTint, resolveBoardColumnTint } from '@/application/database-yjs/board-column-color';
import { getChecked } from '@/application/database-yjs/fields/checkbox/utils';
import { VerificationStatus } from '@/application/page-verification/types';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as CheckboxCheckSvg } from '@/assets/icons/check_filled.svg';
import { ReactComponent as CheckboxUncheckSvg } from '@/assets/icons/uncheck.svg';
import { Tag, type TagProps } from '@/components/_shared/tag';
import { useBoardColumnDisplay } from '@/components/database/components/board/group/board-display-context';
import { SelectOptionColorMap, SelectOptionFgColorMap } from '@/components/database/components/cell/cell.const';
import { VerificationStatusLabel } from '@/components/page-verification/VerificationStatusIcon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

function ColumnTag({ label, ...colors }: Pick<TagProps, 'label' | 'textColor' | 'bgColor'>) {
  const text = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string>();

  return (
    <Tooltip
      delayDuration={1000}
      disableHoverableContent
      open={Boolean(label && shown === label)}
      onOpenChange={(open) => {
        const el = text.current;

        setShown(open && el && el.scrollWidth > el.clientWidth ? label : undefined);
      }}
    >
      <TooltipTrigger asChild>
        <div>
          <Tag label={label} labelRef={text} {...colors} />
        </div>
      </TooltipTrigger>
      <TooltipContent sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The tint of a board column (WP09 §1.5): its option colour while "Color
 * columns" is on, for the option columns of a select grouping only.
 */
export function useBoardColumnTint(id: string, fieldId: string): BoardColumnTint | undefined {
  const { field, clock } = useFieldSelector(fieldId);
  const { showColorColumns } = useBoardColumnDisplay();

  return useMemo(() => {
    void clock;
    if (!showColorColumns || !field) return undefined;
    const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;
    const isSelect = fieldType === FieldType.SingleSelect || fieldType === FieldType.MultiSelect;
    const option = isSelect ? parseSelectOptionTypeOptions(field)?.options.find((item) => item?.id === id) : undefined;

    return resolveBoardColumnTint({ showColorColumns, fieldType, fieldId, columnId: id, optionColor: option?.color });
  }, [clock, field, fieldId, id, showColorColumns]);
}

export function useRenderColumn(id: string, fieldId: string) {
  const { field, clock } = useFieldSelector(fieldId);
  const fieldType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const fieldName = field?.get(YjsDatabaseKey.name) || '';
  const { t } = useTranslation();
  const tint = useBoardColumnTint(id, fieldId);
  const header = useMemo(() => {
    if (!field) return null;
    if (fieldType === FieldType.Verification) return <VerificationStatusLabel status={id as VerificationStatus} />;
    if (fieldType === FieldType.Checkbox)
      return (
        <div className={'flex items-center gap-2'}>
          {getChecked(id) ? (
            <>
              <CheckboxCheckSvg className={'h-5 w-5'} />
              {t('button.checked')}
            </>
          ) : (
            <>
              {' '}
              <CheckboxUncheckSvg className={'h-5 w-5 text-border-primary hover:text-border-primary-hover'} />
              {t('button.unchecked')}
            </>
          )}
        </div>
      );
    if ([FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType)) {
      const option = parseSelectOptionTypeOptions(field)?.options.find((option) => option?.id === id);
      const isFieldId = fieldId === id;
      const label = isFieldId ? `${t('button.no')} ${fieldName}` : option?.name || '';

      return (
        <ColumnTag
          label={label}
          // `Tag` takes CSS variable names: a tinted column's tag uses the block border and text colours.
          textColor={
            tint
              ? `--block-text-color-${tint.index}`
              : option?.color
              ? SelectOptionFgColorMap[option?.color]
              : 'text-text-primary'
          }
          bgColor={
            tint
              ? `--block-border-color-${tint.index}`
              : option?.color
              ? SelectOptionColorMap[option?.color]
              : 'transparent'
          }
        />
      );
    }

    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, clock, fieldType, id, fieldName, t, tint]);

  const renameEnabled = useMemo(() => {
    return [FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType);
  }, [fieldType]);

  const deleteEnabled = !(fieldType === FieldType.Verification);

  const hideEnabled = useMemo(() => {
    return true;
  }, []);

  return {
    header,
    tint,
    renameEnabled,
    deleteEnabled,
    hideEnabled,
  };
}
