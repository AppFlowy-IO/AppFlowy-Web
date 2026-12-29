import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, Row, useFieldType, useReadOnly } from '@/application/database-yjs';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as AddIcon } from '@/assets/icons/plus.svg';
import { BoardColumnAggregate } from '@/components/database/components/board/column/BoardColumnAggregate';
import { useBoardSelection } from '@/components/database/board/BoardProvider';
import { ColumnMenu } from '@/components/database/components/board/column/ColumnMenu';
import { useRenderColumn } from '@/components/database/components/board/column/useRenderColumn';
import { RowCreationSpinner } from '@/components/database/hooks/useRowCreationAction';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

function ColumnHeaderPrimitive(
  {
    id,
    fieldId,
    className,
    rowCount,
    addCardBefore,
    getCards,
    groupId,
    ...props
  }: {
    id: string;
    fieldId: string;
    rowCount: number;
    getCards: (id: string) => Row[];
    addCardBefore: (id: string) => void;
    groupId: string;
  } & React.HTMLAttributes<HTMLDivElement>,
  ref: React.Ref<HTMLDivElement>
) {
  const { header, tint, renameEnabled, deleteEnabled, hideEnabled } = useRenderColumn(id, fieldId);
  const { t } = useTranslation();
  const readOnly = useReadOnly();
  const fieldType = useFieldType(fieldId);
  const { pendingColumnId } = useBoardSelection();
  const pending = pendingColumnId === id;

  return (
    <div
      ref={ref}
      className={cn(
        'column-header relative flex h-[26px] w-[240px] select-none items-center justify-start gap-2 overflow-hidden whitespace-nowrap text-sm font-medium leading-[16px]',
        className
      )}
      {...props}
    >
      <div className={'flex flex-1 items-center gap-2'}>
        <div data-testid={'board-column-name'} className={'w-auto max-w-[170px] overflow-hidden'}>{header}</div>
        <BoardColumnAggregate columnId={id} rowCount={rowCount} tint={tint} />
      </div>
      {!readOnly && (
        <div className={'flex items-center'}>
          <ColumnMenu
            groupId={groupId}
            id={id}
            fieldId={fieldId}
            renameEnabled={renameEnabled}
            deleteEnabled={deleteEnabled}
            hideEnabled={hideEnabled}
            getCards={getCards}
          >
            <Button
              variant={'ghost'}
              size={'icon-sm'}
              className={'text-icon-secondary'}
              data-testid={'board-column-menu-trigger'}
            >
              <MoreIcon className={'h-5 w-5'} />
            </Button>
          </ColumnMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={t('board.column.addToColumnTopTooltip')}
                loading={pending}
                disabled={pendingColumnId !== null}
                data-testid='board-add-card'
                variant={'ghost'}
                size={'icon-sm'}
                onClick={(e) => {
                  e.preventDefault();
                  addCardBefore(id);
                }}
                className={cn(
                  'text-icon-secondary',
                  fieldType === FieldType.Verification && id !== 'unverified' && 'hidden'
                )}
              >
                {pending ? <RowCreationSpinner className='h-5 w-5' /> : <AddIcon className={'h-5 w-5'} />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('board.column.addToColumnTopTooltip')}</TooltipContent>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

export default forwardRef(ColumnHeaderPrimitive);
