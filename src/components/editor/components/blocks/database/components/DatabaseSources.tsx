import { type ReactElement, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Transforms } from 'slate';
import { useSlateStatic } from 'slate-react';

import { createLinkedDefaultDatabaseView } from '@/application/database-yjs/creation/create-linked-default-view';
import {
  getDatabaseContainerEntries,
  getWorkspaceDatabaseCatalog,
  refreshWorkspaceDatabaseCatalog,
} from '@/application/services/domains/view';
import type { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { DatabaseViewLayout, type LinkedDatabaseSource, UIVariant } from '@/application/types';
import { findAncestors } from '@/components/_shared/outline/utils';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { LinkDatabaseContext } from '@/components/database/components/tabs/LinkDatabaseContext';
import type { DatabaseNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import {
  captureBlockCreationTarget,
  captureExistingDatabaseBlock,
} from '@/components/editor/utils/block-creation-target';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';

import { EmbeddedDatabasePermissionsResolver } from '../hooks/useEmbeddedDatabasePermissions';
import { detachLinkedSource, getLinkedSources, getViewIds } from '../utils/databaseBlockUtils';

type Entry = ReturnType<typeof getDatabaseContainerEntries>[number];
type Props = {
  node: DatabaseNode;
  readOnly: boolean;
  children: (source?: LinkedDatabaseSource) => ReactElement;
};

export function DatabaseSources({ node, readOnly, children }: Props) {
  const context = useEditorContext();
  const { workspaceId, viewId, variant } = context;
  const primary = node.data.database_id;
  const first = getViewIds(node.data)[0];

  // Public documents have no independent grants for other databases.
  if (!primary || !first || variant === UIVariant.Publish || !workspaceId || !viewId) return children();

  return (
    <SourceTabs key={JSON.stringify([workspaceId, viewId, primary])} node={node} readOnly={readOnly} primary={primary}>
      {children}
    </SourceTabs>
  );
}

function SourceTabs({ node, readOnly, primary, children }: Props & { primary: string }) {
  const context = useEditorContext();
  const { workspaceId, viewId, loadView, bindViewSync, scheduleDeferredCleanup, navigateToView } = context;
  const outline = useContext(AppOutlineContext);
  const editor = useSlateStatic() as YjsEditor;
  const { t } = useTranslation();
  const [selected, select] = useState(primary);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<LinkedDatabaseSource>();
  const [removeFailed, setRemoveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, search] = useState('');
  const [layout, setLayout] = useState(DatabaseViewLayout.Grid);
  const [failure, setFailure] = useState(false);
  const [catalog, setCatalog] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const editable =
    !readOnly &&
    context.canWrite !== false &&
    node.data.parent_id === viewId &&
    !!loadView &&
    !!bindViewSync &&
    !!scheduleDeferredCleanup &&
    !!outline?.ensureViewVisibleInOutline;
  const live = useRef(false);

  useLayoutEffect(() => {
    live.current = editable;
    return () => {
      live.current = false;
    };
  }, [editable]);

  const linked = getLinkedSources(node.data);
  const seen = new Set([primary, ...linked.map((entry) => entry.database_id)]);
  const active = linked.find((source) => source.database_id === selected);
  const current = active?.database_id ?? primary;
  const hasLinks = linked.length > 0;

  useEffect(() => {
    if (!open && !hasLinks) return;
    let cancelled = false;

    setLoading(true);
    setFailure(false);
    const load = open ? refreshWorkspaceDatabaseCatalog : getWorkspaceDatabaseCatalog;

    void load(workspaceId)
      .then((databases) => {
        if (!cancelled) setCatalog(getDatabaseContainerEntries(databases, { includeStandalone: true }));
      })
      .catch(() => {
        if (!cancelled) {
          setCatalog([]);
          setFailure(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, open, hasLinks]);

  function editableBlock() {
    const currentBlock = findSlateEntryByBlockId(editor, node.blockId);
    const latest = currentBlock?.[0] as DatabaseNode | undefined;

    if (
      !live.current ||
      !currentBlock ||
      !latest ||
      latest.type !== node.type ||
      latest.data.database_id !== primary ||
      latest.data.parent_id !== viewId ||
      editor.isElementReadOnly(latest)
    ) {
      throw new Error('The database block changed');
    }

    return { latest, path: currentBlock[1] };
  }

  function removeSource(source: LinkedDatabaseSource) {
    try {
      const { latest, path } = editableBlock();
      const data = detachLinkedSource(latest.data, source);

      if (!data) throw new Error('The linked views changed');
      // Document undo needs these view IDs to stay valid. Never delete a
      // database or a folder view when removing a reference from this block.
      Transforms.setNodes(editor, { data }, { at: path });
      select(primary);
      setRemoving(undefined);
    } catch {
      setRemoveFailed(true);
    }
  }

  async function add(entry: Entry) {
    if (!live.current || saving || seen.has(entry.databaseId)) return;
    setSaving(true);
    setFailure(false);
    try {
      const target = captureBlockCreationTarget(editor, node.blockId);
      const assertCurrent = () => {
        target.assertCurrent();
        if (!live.current) throw new Error('The containing document is no longer editable');
      };

      const databaseId = entry.databaseId;

      await createLinkedDefaultDatabaseView({
        workspaceId,
        requestViewId: viewId,
        sourceViewId: entry.primaryView.view_id,
        layout,
        payload: { parent_view_id: viewId, database_id: databaseId, name: entry.container.name, embedded: true },
        loadView,
        bindViewSync,
        scheduleDeferredCleanup,
        assertCurrent,
        findExistingActivation: (id) => captureExistingDatabaseBlock(editor, viewId, databaseId, id),
        activate: async (id) => {
          const ancestors = await outline?.ensureViewVisibleInOutline?.(id);

          assertCurrent();
          if (!ancestors?.length) throw new Error('The linked view is unavailable');
          const { latest, path } = editableBlock();

          const sources = getLinkedSources(latest.data);

          if (latest.data.linked_sources && latest.data.linked_sources.length !== sources.length)
            throw new Error('Invalid source list');

          if (sources.some((source) => source.database_id === databaseId)) throw new Error('Source already linked');
          const data = { ...latest.data, linked_sources: [...sources, { database_id: databaseId, view_ids: [id] }] };

          Transforms.setNodes(editor, { data }, { at: path });
        },
      });
      if (live.current) {
        select(databaseId);
        setOpen(false);
      }
    } catch {
      if (live.current) setFailure(true);
    } finally {
      if (live.current) setSaving(false);
    }
  }

  function location(entry: Entry) {
    const parent = entry.container.parent_view_id;
    const path = parent && findAncestors(outline?.outline ?? [], parent);

    return path ? path.map((view) => view.name).join(' / ') : '';
  }

  const candidates = catalog.filter(
    ({ databaseId, container }) =>
      !seen.has(databaseId) && container.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const link = editable
    ? {
        viewId: getViewIds(active ?? node.data)[0],
        open: () => {
          search('');
          setOpen(true);
        },
      }
    : undefined;

  return (
    <LinkDatabaseContext.Provider value={link}>
      {hasLinks && (
        <div
          data-testid='database-source-tabs'
          contentEditable={false}
          className='relative flex flex-wrap items-center gap-2 py-1 text-sm'
        >
          {[...seen].map((databaseId, index) => {
            const entry = catalog.find((item) => item.databaseId === databaseId);
            const source = linked.find((item) => item.database_id === databaseId);

            return (
              <EmbeddedDatabasePermissionsResolver
                key={databaseId}
                sourceViewId={getViewIds(source ?? node.data)[0]}
                sourceDatabaseId={databaseId}
                variant={context.variant}
                inheritedReadOnly={readOnly}
                permissionOptions={{ eventEmitter: context.eventEmitter }}
              >
                {(_, access) => {
                  const available = entry && access.settled && access.canRead;

                  return (
                    <>
                      <button
                        type='button'
                        aria-pressed={current === databaseId}
                        onClick={() => select(databaseId)}
                        className='rounded px-2 py-1 hover:bg-fill-list-hover aria-pressed:bg-fill-list-active aria-pressed:font-medium'
                      >
                        {available
                          ? entry.container.name
                          : t('document.inlineDatabase.source', 'Source') + ' ' + (index + 1)}
                      </button>
                      {available && current === databaseId && navigateToView && (
                        <button
                          type='button'
                          className='text-text-caption hover:underline'
                          onClick={() => void navigateToView(entry.container.view_id)}
                        >
                          {t('document.inlineDatabase.openOriginal', 'Open original')}
                        </button>
                      )}
                      {editable && source && current === databaseId && (
                        <button
                          type='button'
                          className='text-text-caption hover:underline'
                          onClick={() => {
                            setRemoveFailed(false);
                            setRemoving(source);
                          }}
                        >
                          {t('document.inlineDatabase.removeSource')}
                        </button>
                      )}
                    </>
                  );
                }}
              </EmbeddedDatabasePermissionsResolver>
            );
          })}
        </div>
      )}
      {children(active)}
      {editable && removing && (
        <Dialog open onOpenChange={(value) => !value && setRemoving(undefined)}>
          <DialogContent contentEditable={false} className='max-w-md p-5' onKeyDown={(event) => event.stopPropagation()}>
            <DialogTitle>{t('document.inlineDatabase.removeSourceTitle')}</DialogTitle>
            <DialogDescription>{t('document.inlineDatabase.removeSourceDescription')}</DialogDescription>
            {removeFailed && <p role='alert'>{t('document.inlineDatabase.removeSourceFailed')}</p>}
            <DialogFooter>
              <Button variant='outline' onClick={() => setRemoving(undefined)}>
                {t('button.cancel')}
              </Button>
              <Button variant='destructive' disabled={removeFailed} onClick={() => removeSource(removing)}>
                {t('document.inlineDatabase.removeSource')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {editable && open && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!saving) setOpen(value);
          }}
        >
          <DialogContent contentEditable={false} className='max-w-md p-5' onKeyDown={(event) => event.stopPropagation()}>
            <DialogTitle>{t('document.inlineDatabase.linkAnother', 'Link another database')}</DialogTitle>
            <p className='text-sm text-text-caption'>
              {t(
                'document.inlineDatabase.sharedFields',
                'Rows and properties are shared with the original. Filters and sorting belong to this view.'
              )}
            </p>
            <input
              autoFocus
              className='my-2 rounded border border-line-divider bg-transparent px-3 py-2'
              placeholder={t('document.inlineDatabase.search', 'Search databases')}
              value={query}
              onChange={(event) => search(event.target.value)}
            />
            <select
              aria-label={t('document.inlineDatabase.layout', 'Layout')}
              disabled={saving}
              className='rounded bg-background-primary p-2'
              value={layout}
              onChange={(event) => setLayout(Number(event.target.value))}
            >
              <option value={DatabaseViewLayout.Grid}>{t('document.inlineDatabase.layoutGrid', 'Grid')}</option>
              <option value={DatabaseViewLayout.Board}>{t('document.inlineDatabase.layoutBoard', 'Board')}</option>
              <option value={DatabaseViewLayout.List}>{t('document.inlineDatabase.layoutList', 'List')}</option>
            </select>
            <div className='max-h-60 overflow-y-auto'>
              {loading && <p role='status'>{t('button.loading', 'Loading…')}</p>}
              {failure && (
                <p role='alert'>
                  {t(
                    'document.inlineDatabase.linkFailed',
                    'Could not link the database. Check your access and try again.'
                  )}
                </p>
              )}
              {!loading && !failure && !candidates.length && (
                <p>{t('document.inlineDatabase.noMatch', 'No matching databases')}</p>
              )}
              {!loading &&
                candidates.map((entry) => (
                  <button
                    type='button'
                    key={entry.databaseId}
                    disabled={saving}
                    onClick={() => void add(entry)}
                    data-testid='link-source-option'
                    className='flex w-full rounded px-3 py-2 text-left hover:bg-fill-list-hover'
                  >
                    <span className='truncate'>{entry.container.name}</span>
                    <span className='ml-auto truncate pl-3 text-text-caption'>{location(entry)}</span>
                  </button>
                ))}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </LinkDatabaseContext.Provider>
  );
}
