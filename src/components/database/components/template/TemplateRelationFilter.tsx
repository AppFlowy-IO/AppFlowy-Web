import { ComponentProps, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabase, useDatabaseContext } from '@/application/database-yjs/context';
import { TEMPLATE_PARENT_ROW } from '@/application/database-yjs/template/metadata';
import type { TemplateParent } from '@/application/database-yjs/template/schedule';
import { YjsDatabaseKey } from '@/application/types';
import RelationCellMenuContent from '@/components/database/components/cell/relation/RelationCellMenuContent';

import { TemplateParentContext } from './TemplateParentContext';

type Props = ComponentProps<typeof RelationCellMenuContent> & { disabled?: boolean };

// Keep this pseudo-row out of ordinary relation cells, search, and row loading.
export function TemplateRelationFilter({ disabled, ...props }: Props) {
  const parent = useContext(TemplateParentContext);

  if (!parent || props.relatedDatabaseId !== parent.databaseId) return <RelationCellMenuContent {...props} />;

  return <ParentFilter {...props} disabled={disabled} parent={parent} />;
}

function ParentFilter({ parent, disabled, ...props }: Props & { parent: TemplateParent }) {
  const { t } = useTranslation();
  const { activeViewId, loadViewMeta } = useDatabaseContext();
  const [linkedView, setLinkedView] = useState<{ id: string; parent: string }>();
  const owned = linkedView?.id === activeViewId && linkedView?.parent === parent.documentId;
  const databaseId = useDatabase().get(YjsDatabaseKey.id);
  const selected = props.relationRowIds?.includes(TEMPLATE_PARENT_ROW) ?? false;

  useEffect(() => {
    if (!loadViewMeta || databaseId === parent.databaseId) return;
    let active = true;

    void loadViewMeta(activeViewId)
      .then((view) => {
        if (active && view?.parent_view_id === parent.documentId)
          setLinkedView({ id: activeViewId, parent: parent.documentId });
      })
      .catch(() => {
        /* Unknown ownership keeps the ordinary row picker available. */
      });
    return () => {
      active = false;
    };
  }, [loadViewMeta, activeViewId, databaseId, parent.databaseId, parent.documentId]);

  return (
    <>
      {(owned || databaseId === parent.databaseId || selected) && (
        <label className='flex items-center gap-2 p-2 text-sm text-text-primary'>
          <input
            type='checkbox'
            disabled={disabled}
            checked={selected}
            onChange={(event) => {
              if (disabled) return;
              const update = event.target.checked ? props.onAddRelationRowId : props.onRemoveRelationRowId;

              update(TEMPLATE_PARENT_ROW);
            }}
          />
          {t('grid.rowTemplate.thisPage', { defaultValue: 'This page' })}
        </label>
      )}
      <RelationCellMenuContent
        {...props}
        relationRowIds={props.relationRowIds?.filter((id) => id !== TEMPLATE_PARENT_ROW)}
      />
    </>
  );
}
