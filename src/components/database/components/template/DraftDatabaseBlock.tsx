import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { hasRowConditionData } from '@/application/database-yjs/condition-value-cache';
import { useDatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { viewRowOrderEntries } from '@/application/database-yjs/row-placements-doc';
import { getRowKey } from '@/application/database-yjs/row_meta';
import type { TemplateDraft } from '@/application/database-yjs/template/draft';
import type { DraftDatabase } from '@/application/database-yjs/template/draft-database';
import { getCachedRowDoc } from '@/application/services/js-services/cache';
import { YjsDatabaseKey, YjsEditorKey, type YDoc } from '@/application/types';
import { Database } from '@/components/database';
import { useDocumentLoader } from '@/components/editor/components/blocks/database/hooks/useDocumentLoader';
import { EmbeddedDatabasePermissionsResolver } from '@/components/editor/components/blocks/database/hooks/useEmbeddedDatabasePermissions';
import { getViewIds, replaceViewIds } from '@/components/editor/components/blocks/database/utils/databaseBlockUtils';
import type { DatabaseNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';

// An owned grid exposes only its private row loader to its editor. Keep the
// outer callbacks available to authorized links inside that grid's templates.
type LinkedRows = Pick<DatabaseContextState, 'createRow' | 'loadRowDocument' | 'getViewIdFromDatabaseId'>;
const LinkedRowsContext = createContext<LinkedRows | null>(null);

export function DraftDatabaseBlock({
  node,
  draft,
  readOnly,
}: {
  node: DatabaseNode;
  draft: TemplateDraft;
  readOnly: boolean;
}) {
  const context = useEditorContext();
  const { createRow, loadRowDocument, getViewIdFromDatabaseId } = useContext(LinkedRowsContext) ?? context;
  const linkedRows = useMemo(
    () => ({ createRow, loadRowDocument, getViewIdFromDatabaseId }),
    [createRow, loadRowDocument, getViewIdFromDatabaseId]
  );
  const editor = useSlateStatic();
  const { t } = useTranslation();
  const [selected, setSelected] = useState('');
  const ids = getViewIds(node.data);
  const primary = ids[0];
  const preview = draft.preview(primary);
  const initialRows = useMemo(() => (preview && !preview.linked ? { ...preview.rows } : undefined), [preview]);
  const active = ids.includes(selected) ? selected : primary;
  const source = preview?.permission(active);
  const { loadViewMeta } = context;
  const meta = useCallback(
    async (id: string) => preview?.view(id) ?? (await loadViewMeta?.(id)) ?? null,
    [preview, loadViewMeta]
  );
  const setIds = (next: string[]) => {
    if (readOnly || !next.length || next.some((id) => !preview?.view(id))) return;
    const path = ReactEditor.findPath(editor, node as unknown as Element);

    Transforms.setNodes(editor, { data: replaceViewIds(node.data, next) }, { at: path });
  };

  if (!preview || !preview.view(active)) return <div role='alert'>{t('error.generalError')}</div>;
  const content = (canWrite: boolean, rows = initialRows) => (
    <Database
      workspaceId={context.workspaceId}
      doc={preview.doc}
      initialRowMap={rows}
      shareResources={false}
      createRow={preview.linked ? createRow : preview.row}
      loadView={context.loadView}
      bindViewSync={context.bindViewSync}
      loadViewMeta={meta}
      databasePageId={primary}
      activeViewId={active}
      visibleViewIds={ids}
      databaseName={preview.view(primary)?.name ?? ''}
      onChangeView={setSelected}
      onViewAdded={(id) => {
        if (source) preview.setPermission(id, source);
        setIds([...ids, id]);
        setSelected(id);
      }}
      onViewIdsChanged={setIds}
      readOnly={!canWrite}
      canWrite={canWrite}
      canShare={false}
      loadReadOnlyRows={preview.linked}
      showActions
      isDocumentBlock
      embeddedHeight={600}
    />
  );

  if (!preview.linked)
    return <LinkedRowsContext.Provider value={linkedRows}>{content(!readOnly)}</LinkedRowsContext.Provider>;
  if (!source) return <div role='alert'>{t('error.generalError')}</div>;
  return (
    <EmbeddedDatabasePermissionsResolver
      sourceViewId={source}
      sourceDatabaseId={preview.id}
      variant={context.variant}
      inheritedReadOnly={readOnly}
      publishCanWrite={context.canWrite}
      publishCanShare={false}
    >
      {(permissions, { settled, canRead }) => {
        if (!settled) return null;
        if (!canRead) return <div role='alert'>{t('error.generalError')}</div>;
        return (
          <LinkedDraft preview={preview} source={source} services={linkedRows}>
            {(rows) => content(permissions.canWrite && !permissions.readOnly, rows)}
          </LinkedDraft>
        );
      }}
    </EmbeddedDatabasePermissionsResolver>
  );
}

function LinkedDraft({
  preview,
  source,
  services: { loadRowDocument, getViewIdFromDatabaseId },
  children,
}: {
  preview: DraftDatabase;
  source: string;
  services: LinkedRows;
  children: (rows?: Record<string, YDoc>) => ReactNode;
}) {
  const { t } = useTranslation();
  const { loadView, bindViewSync, scheduleDeferredCleanup, eventEmitter } = useEditorContext();
  const { doc, loading } = useDocumentLoader({
    viewId: source,
    databaseId: preview.id,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    eventEmitter,
  });
  // Consult live rows only after read access has been resolved. Seed a
  // bounded first viewport. The existing loader owns remaining rows and sync.
  const parent = useDatabaseContext();
  const [ready, setReady] = useState<{ doc: YDoc; rows?: Record<string, YDoc> }>();
  const parentRows = useRef(parent.rowMap);

  parentRows.current = parent.rowMap;

  useLayoutEffect(() => {
    if (!doc) return;
    try {
      const rows: Record<string, YDoc> = {};
      const database = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
      const orders = viewRowOrderEntries(database, database.get(YjsDatabaseKey.views).get(source));

      for (const { id } of orders?.slice(0, 64) ?? []) {
        const row =
          (doc === parent.databaseDoc && parentRows.current?.[id]) || getCachedRowDoc(getRowKey(preview.id, id));

        if (
          row &&
          hasRowConditionData(row) &&
          row.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row)?.get(YjsDatabaseKey.database_id) ===
            preview.id
        )
          rows[id] = row;
      }

      const release = preview.connectSource(doc, source, { loadRowDocument, getViewIdFromDatabaseId });

      setReady({ doc, rows: Object.keys(rows).length ? rows : undefined });
      return () => {
        release();
        setReady(undefined);
      };
    } catch {
      setReady(undefined);
    }
  }, [preview, source, doc, parent.databaseDoc, loadRowDocument, getViewIdFromDatabaseId]);
  if (loading) return null;
  if (!doc || ready?.doc !== doc) return <div role='alert'>{t('error.generalError')}</div>;
  return <>{children(ready.rows)}</>;
}
