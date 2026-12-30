import { createContext, forwardRef, memo, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  Column,
  FieldVisibility,
  isAIFieldType,
  RowMeta,
  useDatabaseContext,
  useFieldsSelector,
  useReadOnly,
  useRowMetaSelector,
} from '@/application/database-yjs';
import { RowCoverType } from '@/application/types';
import ImageRender from '@/components/_shared/image-render/ImageRender';
import { useBoardActions, useBoardSelection } from '@/components/database/board/BoardProvider';
import CardToolbar from '@/components/database/components/board/card/CardToolbar';
import { BoardColumnHueContext } from '@/components/database/components/board/group/board-display-context';
import { useRowTint } from '@/components/database/components/conditional-color/useRowColors';
import CardField from '@/components/database/components/field/CardField';
import { useAIEnabled } from '@/components/app/app.hooks';
import { cn } from '@/lib/utils';
import { renderColor } from '@/utils/color';
import { coverOffsetToObjectPosition } from '@/utils/cover';

const CARD_INTERACTIVE_TARGET_SELECTOR =
  '.custom-icon, a, button, input, label, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="button"]';

export function isBoardCardInteractiveTarget(target: EventTarget | null, card: HTMLElement) {
  if (!(target instanceof Element)) return false;

  const interactiveTarget = target.closest(CARD_INTERACTIVE_TARGET_SELECTOR);

  // An embedded board sits inside the document's editable root. Only controls
  // inside this card should prevent its row from opening.
  return interactiveTarget !== null && card.contains(interactiveTarget);
}

export interface CardProps {
  groupFieldId: string;
  rowId: string;
  className?: string;

  columnId: string;
}

/** What a card needs of a field to decide whether it shows it. */
export type CardFieldInfo = Pick<Column, 'fieldId' | 'fieldType' | 'visibility'>;

/**
 * The fields of the view (shown or hidden when empty, in order), read once by
 * the board for all its cards. Without it, each card subscribes to the fields
 * itself and renders no field until its subscription answers, so a column
 * first measured its cards without their fields and mounted a dozen (W5).
 */
export const BoardCardFieldsContext = createContext<CardFieldInfo[] | null>(null);

const CardBody = forwardRef<HTMLDivElement, CardProps & { fields: CardFieldInfo[] }>(
  ({ groupFieldId, rowId, className, columnId, fields }, ref) => {
    const aiEnabled = useAIEnabled();
    const meta = useRowMetaSelector(rowId);
    const rowTint = useRowTint(rowId);
    const columnHue = useContext(BoardColumnHueContext);
    const tint = rowTint?.index === columnHue ? undefined : rowTint;
    const { selectedCardIds, editingCardId } = useBoardSelection();
    const { setEditingCardId, setSelectedCardIds } = useBoardActions();

    const selected = useMemo(() => {
      return selectedCardIds.includes(`${columnId}/${rowId}`);
    }, [selectedCardIds, columnId, rowId]);
    const cover = meta?.cover;
    const showFields = useMemo(
      () =>
        fields.filter(
          (field) =>
            field.fieldId !== groupFieldId &&
            field.visibility !== FieldVisibility.AlwaysHidden &&
            (aiEnabled || !isAIFieldType(field.fieldType))
        ),
      [aiEnabled, fields, groupFieldId]
    );
    const readOnly = useReadOnly();
    const [hovered, setHovered] = useState(false);

    const dataCardId = `${columnId}/${rowId}`;
    const editing = useMemo(() => {
      return editingCardId === dataCardId;
    }, [dataCardId, editingCardId]);

    const setEditing = useCallback(
      (editing: boolean) => {
        if (editing) {
          setEditingCardId(dataCardId);
          setSelectedCardIds([]);
        } else {
          setEditingCardId(null);
          setSelectedCardIds([dataCardId]);
        }
      },
      [dataCardId, setEditingCardId, setSelectedCardIds]
    );

    const { navigateToRow, bindRowSync } = useDatabaseContext();

    useEffect(() => {
      if (bindRowSync && rowId) {
        bindRowSync(rowId);
      }
    }, [bindRowSync, rowId]);

    const renderCoverImage = useCallback((cover: RowMeta['cover']) => {
      if (!cover) return null;

      if (cover.cover_type === RowCoverType.GradientCover || cover.cover_type === RowCoverType.ColorCover) {
        return (
          <div
            style={{
              background: renderColor(cover.data),
            }}
            className={`h-full w-full`}
          />
        );
      }

      let url: string | undefined = cover.data;

      if (cover.cover_type === RowCoverType.AssetCover) {
        url = {
          1: '/covers/m_cover_image_1.png',
          2: '/covers/m_cover_image_2.png',
          3: '/covers/m_cover_image_3.png',
          4: '/covers/m_cover_image_4.png',
          5: '/covers/m_cover_image_5.png',
          6: '/covers/m_cover_image_6.png',
        }[Number(cover.data)];
      }

      if (!url) return null;

      const objectPosition = coverOffsetToObjectPosition(cover.offset);

      return (
        <>
          <ImageRender
            draggable={false}
            src={url}
            alt={''}
            decodeAtDisplaySize='cover'
            className={'h-full w-full object-cover'}
            style={{
              objectPosition,
            }}
          />
        </>
      );
    }, []);

    const onEdit = useCallback(() => {
      setEditing(true);
    }, [setEditing]);

    return (
      <div
        onClick={(e) => {
          const target = e.target as HTMLElement;

          if (target.closest('.custom-icon')) {
            e.stopPropagation();
            return;
          }

          if (isBoardCardInteractiveTarget(target, e.currentTarget)) return;

          if (editing) setEditing(false);
          navigateToRow?.(rowId);
        }}
        onMouseEnter={() => {
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
        ref={ref}
        data-card-id={dataCardId}
        className={cn(
          'board-card relative flex flex-col overflow-hidden rounded-[6px] text-xs shadow-card',
          navigateToRow &&
            'cursor-pointer hover:bg-fill-content-hover hover:[--row-tint-hover:var(--fill-content-hover)]',
          selected && 'ring-1 ring-border-theme-thick',
          className
        )}
        {...tint?.props}
      >
        {cover && <div className={'h-[100px] w-full bg-cover bg-center'}>{renderCoverImage(cover)}</div>}
        <div
          className={cn(
            'flex flex-col gap-2 truncate px-3 py-2',
            // Without a cover the toolbar sits over the first visible field. Reserve its width before hover.
            !readOnly && !cover && !editing && '[&>:first-child]:pr-12'
          )}
        >
          {showFields.map((field, index) => {
            return (
              <CardField
                editing={editing}
                setEditing={setEditing}
                index={index}
                key={field.fieldId}
                rowId={rowId}
                fieldId={field.fieldId}
              />
            );
          })}
        </div>

        {!readOnly && (
          <CardToolbar onEdit={onEdit} rowId={rowId} tintStyle={tint?.props.style} visible={hovered && !editing} />
        )}
      </div>
    );
  }
);

/** A card outside a board that provides its fields reads them itself. */
const CardWithOwnFields = forwardRef<HTMLDivElement, CardProps>((props, ref) => {
  const fields = useFieldsSelector();

  return <CardBody {...props} fields={fields} ref={ref} />;
});

/**
 * Memoized: a card re-renders through its parent on every board drag-context
 * or column change, and its fields only need to when its own props change.
 */
export const CardPrimitive = memo(
  forwardRef<HTMLDivElement, CardProps>((props, ref) => {
    const boardFields = useContext(BoardCardFieldsContext);

    return boardFields ? (
      <CardBody {...props} fields={boardFields} ref={ref} />
    ) : (
      <CardWithOwnFields {...props} ref={ref} />
    );
  })
);

export default CardPrimitive;
