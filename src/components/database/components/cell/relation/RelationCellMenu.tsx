import { useCallback, useEffect, useMemo, useState } from 'react';

import { RelationCell as RelationCellType } from '@/application/database-yjs/cell.type';
import { useDatabaseContext } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { useUpdateRelationCell } from '@/application/database-yjs/dispatch/relation';
import LoadingDots from '@/components/_shared/LoadingDots';
import NoDatabaseSelectedContent from '@/components/database/components/cell/relation/NoDatabaseSelectedContent';
import RelationCellMenuContent from '@/components/database/components/cell/relation/RelationCellMenuContent';
import { useRelationData } from '@/components/database/components/property/relation/useRelationData';
import {
  TemplatePropertyOptions,
  useTemplateProperty,
} from '@/components/database/components/template/TemplateProperty';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

function RelationCellMenu({
  cell,
  fieldId,
  rowId,
  open,
  onOpenChange,
}: {
  cell?: RelationCellType;
  fieldId: string;
  rowId: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { templateEditingRowId } = useDatabaseContext();
  // The selector emits a new cell on deep updates while Yjs mutates its array in place.
  const relationRowIds = useMemo(() => cell?.data?.toArray() ?? [], [cell]);

  // Delay hook activation to allow the popover to establish before data fetching
  const [hookEnabled, setHookEnabled] = useState(false);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        setHookEnabled(true);
      }, 100);

      return () => clearTimeout(timer);
    } else {
      setHookEnabled(false);
    }
  }, [open]);

  // Use the enabled option to control when data fetching starts
  const { loading, relations, selectedView, setSelectedView, onUpdateDatabaseId, views, relatedDatabaseId } =
    useRelationData(fieldId, { enabled: hookEnabled });

  const updateRelationCell = useUpdateRelationCell(rowId, fieldId);
  const property = useTemplateProperty(rowId, fieldId, FieldType.Relation, relatedDatabaseId);

  const onAddRelationRowId = useCallback(
    (rowId: string) => {
      property?.select();
      void updateRelationCell({ insertedRowIds: [rowId] });
    },
    [updateRelationCell, property]
  );

  const onRemoveRelationRowId = useCallback(
    (rowId: string) => {
      property?.select();
      void updateRelationCell({ removedRowIds: [rowId] });
    },
    [updateRelationCell, property]
  );

  const handleCloseMenu = useCallback(() => {
    onOpenChange?.(false);
  }, [onOpenChange]);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger className={'absolute left-0 top-0 z-[-1] h-full w-full'} />
      <PopoverContent
        side='bottom'
        align='start'
        className='w-80 p-0'
        onOpenAutoFocus={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
      >
        {/* Catalog refreshes keep the target's query and row bindings mounted.
            The content shows loading and blocks creation until they settle. */}
        {!hookEnabled || (loading && !relatedDatabaseId) ? (
          <div className='flex min-h-[100px] items-center justify-center'>
            <LoadingDots />
          </div>
        ) : !relatedDatabaseId ? (
          // Choosing a target changes field schema and may create reciprocal
          // fields. Isolated row editors only stage cell selections.
          <fieldset disabled={!!templateEditingRowId} className='min-w-0 disabled:opacity-50'>
            <NoDatabaseSelectedContent
              loading={loading}
              views={views}
              onSelect={(view) => {
                if (templateEditingRowId) return;
                setSelectedView(view);
                const databaseId = Object.entries(relations || []).find(([, id]) => id === view.view_id)?.[0];

                if (databaseId) {
                  void onUpdateDatabaseId(databaseId);
                }
              }}
            />
          </fieldset>
        ) : (
          <>
            {property && <TemplatePropertyOptions property={property} onOpenChange={handleCloseMenu} />}
            <RelationCellMenuContent
              relationRowIds={relationRowIds}
              selectedView={selectedView}
              relatedDatabaseId={relatedDatabaseId}
              loading={loading}
              onAddRelationRowId={onAddRelationRowId}
              onRemoveRelationRowId={onRemoveRelationRowId}
              onClose={handleCloseMenu}
            />
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

export default RelationCellMenu;
