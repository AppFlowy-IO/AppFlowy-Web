import {
  memo,
  type ReactElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { DatabaseViewLayout, type LinkedDatabaseSource, UIVariant, ViewLayout } from '@/application/types';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { ViewIcon } from '@/components/_shared/view-icon';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { isWidgetViewInOutline } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { indexViews } from '@/components/database/components/property/relation/relationDatabaseCandidates';
import { LinkDatabaseContext } from '@/components/database/components/tabs/LinkDatabaseContext';
import { rowFocus, TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import type { DatabaseNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import {
  captureBlockCreationTarget,
  captureExistingDatabaseBlock,
} from '@/components/editor/utils/block-creation-target';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';

import { EmbeddedDatabasePermissionsResolver } from '../hooks/useEmbeddedDatabasePermissions';
import { detachLinkedSource, getLinkedSources, getViewIds } from '../utils/databaseBlockUtils';

type Entry = ReturnType<typeof getDatabaseContainerEntries>[number];
type Props = {
  node: DatabaseNode;
  readOnly: boolean;
  children: (source?: LinkedDatabaseSource) => ReactElement;
};

/** Layouts a linked view can start with. */
const LINK_LAYOUTS = [
  { value: DatabaseViewLayout.Grid, icon: ViewLayout.Grid, labelKey: 'grid.menuName' },
  { value: DatabaseViewLayout.Board, icon: ViewLayout.Board, labelKey: 'board.menuName' },
  { value: DatabaseViewLayout.List, icon: ViewLayout.List, labelKey: 'list.menuName' },
] as const;

/** Memoized, so that a search only renders the rows it brings back. */
const SourceOption = memo(function SourceOption({
  entry,
  name,
  location,
  disabled,
  onSelect,
}: {
  entry: Entry;
  name: string;
  location: string;
  disabled: boolean;
  onSelect: (entry: Entry) => void;
}) {
  return (
    <button
      type='button'
      disabled={disabled}
      data-disabled={disabled ? '' : undefined}
      onClick={() => onSelect(entry)}
      data-testid='link-source-option'
      className={cn(dropdownMenuItemVariants(), rowFocus, 'group w-full text-left')}
    >
      <DatabaseIcon aria-hidden='true' className='text-icon-primary group-disabled:text-icon-tertiary' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <TemplateLabel>{name}</TemplateLabel>
        {location && (
          <span className='truncate text-xs text-text-secondary group-disabled:text-text-tertiary'>{location}</span>
        )}
      </span>
    </button>
  );
});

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
  const latestOutline = useLatest(outline);
  const editor = useSlateStatic() as YjsEditor;
  const { t } = useTranslation();
  const [selected, select] = useState(primary);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<LinkedDatabaseSource>();
  const [removeFailed, setRemoveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, search] = useState('');
  const [layout, setLayout] = useState(DatabaseViewLayout.Grid);
  const [linkFailed, setLinkFailed] = useState(false);
  const [catalog, setCatalog] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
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

  // Unlocking the page later must not bring the dialog back on its own.
  if (open && !editable) setOpen(false);

  const linked = getLinkedSources(node.data);
  const seen = new Set([primary, ...linked.map((entry) => entry.database_id)]);
  const active = linked.find((source) => source.database_id === selected);
  const current = active?.database_id ?? primary;
  const hasLinks = linked.length > 0;

  useEffect(() => {
    if (!open && !hasLinks) return;
    let cancelled = false;

    setLoading(true);
    setLoadFailed(false);
    const load = open ? refreshWorkspaceDatabaseCatalog : getWorkspaceDatabaseCatalog;

    void load(workspaceId)
      .then((databases) => {
        if (cancelled) return;
        const isWidgetView = (id: string) => isWidgetViewInOutline(latestOutline.current?.outline, id);

        setCatalog(getDatabaseContainerEntries(databases, { includeStandalone: true, isWidgetView }));
      })
      .catch(() => {
        // The tabs keep the names they already have.
        if (!cancelled) setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, open, hasLinks, loadAttempt, latestOutline]);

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
    setLinkFailed(false);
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
      setLinkFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const latestAdd = useLatest(add);
  const choose = useCallback((entry: Entry) => void latestAdd.current(entry), [latestAdd]);

  function nameOf(view: { name: string }) {
    return view.name || t('menuAppHeader.defaultNewPageName');
  }

  // Index the pages once. Searching for each row's parents walks the whole outline again.
  const pages = useMemo(() => (open ? indexViews(outline?.outline ?? []) : undefined), [open, outline?.outline]);

  function locationOf({ container }: Entry) {
    const parent = container.parent_view_id && pages?.get(container.parent_view_id);

    return parent ? parent.ancestry.map(nameOf).join(' / ') : '';
  }

  const needle = query.trim().toLowerCase();
  const candidates = catalog.filter(
    (entry) => !seen.has(entry.databaseId) && nameOf(entry.container).toLowerCase().includes(needle)
  );
  const activeViewId = getViewIds(active ?? node.data)[0];
  const link = useMemo(
    () =>
      editable
        ? {
            viewId: activeViewId,
            open: () => {
              search('');
              setLinkFailed(false);
              setOpen(true);
            },
          }
        : undefined,
    [activeViewId, editable]
  );

  // Every key in the search and every sidebar change renders this component.
  // The embedded database only has to follow its own source.
  const database = useMemo(() => children(active), [children, active]);

  return (
    <LinkDatabaseContext.Provider value={link}>
      {hasLinks && (
        <div
          data-testid='database-source-tabs'
          contentEditable={false}
          className='relative flex flex-wrap items-center gap-2 py-1'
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
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        aria-pressed={current === databaseId}
                        onClick={() => select(databaseId)}
                        className='max-w-[200px] justify-start aria-pressed:bg-fill-theme-select'
                      >
                        <DatabaseIcon aria-hidden='true' className='h-5 w-5 text-icon-primary' />
                        <TemplateLabel>
                          {available
                            ? nameOf(entry.container)
                            : t('document.inlineDatabase.source', 'Source') + ' ' + (index + 1)}
                        </TemplateLabel>
                      </Button>
                      {available && current === databaseId && navigateToView && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-text-secondary'
                          onClick={() => void navigateToView(entry.container.view_id)}
                        >
                          {t('document.inlineDatabase.openOriginal', 'Open original')}
                        </Button>
                      )}
                      {editable && source && current === databaseId && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-text-secondary'
                          onClick={() => {
                            setRemoveFailed(false);
                            setRemoving(source);
                          }}
                        >
                          {t('document.inlineDatabase.removeSource')}
                        </Button>
                      )}
                    </>
                  );
                }}
              </EmbeddedDatabasePermissionsResolver>
            );
          })}
        </div>
      )}
      {database}
      {editable && removing && (
        <Dialog open onOpenChange={(value) => !value && setRemoving(undefined)}>
          <DialogContent
            contentEditable={false}
            size='sm'
            closeLabel={t('button.close')}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <DialogHeader>
              <DialogTitle className='pr-10'>{t('document.inlineDatabase.removeSourceTitle')}</DialogTitle>
              <DialogDescription>{t('document.inlineDatabase.removeSourceDescription')}</DialogDescription>
            </DialogHeader>
            {removeFailed && (
              <p role='alert' className='text-sm text-text-error'>
                {t('document.inlineDatabase.removeSourceFailed')}
              </p>
            )}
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
          <DialogContent
            contentEditable={false}
            size='sm'
            className='flex flex-col'
            closeLabel={t('button.close')}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <DialogHeader>
              <DialogTitle className='pr-10'>
                {t('document.inlineDatabase.linkAnother', 'Link another database')}
              </DialogTitle>
              <DialogDescription className='text-text-secondary'>
                {t(
                  'document.inlineDatabase.sharedFields',
                  'Rows and properties are shared with the original. Filters and sorting belong to this view.'
                )}
              </DialogDescription>
            </DialogHeader>
            {/* A short window shrinks the list to two rows. Below that everything under the heading scrolls. */}
            <div className='-m-1 flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-1'>
              <SearchInput
                autoFocus
                className='shrink-0'
                aria-label={t('document.inlineDatabase.search', 'Search databases')}
                placeholder={t('document.inlineDatabase.search', 'Search databases')}
                value={query}
                onChange={(event) => search(event.target.value)}
              />
              <div role='group' aria-label={t('grid.settings.layout')} className='flex flex-wrap gap-2'>
                {LINK_LAYOUTS.map(({ value, icon, labelKey }) => (
                  <Button
                    type='button'
                    key={value}
                    variant='outline'
                    size='sm'
                    aria-pressed={layout === value}
                    disabled={saving}
                    onClick={() => setLayout(value)}
                    className='aria-pressed:border-border-theme-thick aria-pressed:bg-fill-theme-select'
                  >
                    <ViewIcon aria-hidden='true' layout={icon} size='small' />
                    {t(labelKey)}
                  </Button>
                ))}
              </div>
              {linkFailed && (
                <p role='alert' className='text-sm text-text-error'>
                  {t(
                    'document.inlineDatabase.linkFailed',
                    'Could not link the database. Check your access and try again.'
                  )}
                </p>
              )}
              <div className='appflowy-scroller max-h-60 min-h-24 overflow-y-auto'>
                {loading && (
                  <div role='status' className='flex items-center justify-center gap-2 py-2 text-sm text-text-secondary'>
                    <Progress aria-hidden='true' variant='primary' />
                    {t('button.loading', 'Loading…')}
                  </div>
                )}
                {!loading && loadFailed && (
                  <div role='alert' className='flex flex-col items-center gap-2 py-2 text-sm text-text-error'>
                    {t('grid.rowTemplate.failedToLoadDatabase', 'Failed to load database')}
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => setLoadAttempt((attempt) => attempt + 1)}
                    >
                      {t('button.retry', 'Retry')}
                    </Button>
                  </div>
                )}
                {!loading && !loadFailed && !candidates.length && (
                  <p className='py-2 text-center text-sm text-text-secondary'>
                    {t('document.inlineDatabase.noMatch', 'No matching databases')}
                  </p>
                )}
                {!loading &&
                  !loadFailed &&
                  candidates.map((entry) => (
                    <SourceOption
                      key={entry.databaseId}
                      entry={entry}
                      name={nameOf(entry.container)}
                      location={locationOf(entry)}
                      disabled={saving}
                      onSelect={choose}
                    />
                  ))}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </LinkDatabaseContext.Provider>
  );
}
