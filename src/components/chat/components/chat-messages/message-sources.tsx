import { ChevronDown, ExternalLink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDatabaseLayout } from '@/application/view-utils';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/grid.svg';
import { ReactComponent as DocumentIcon } from '@/assets/icons/page.svg';
import { useChatContext } from '@/components/chat/chat/context';
import { useViewLoader } from '@/components/chat/provider/view-loader-provider';
import { ChatMessage, ChatMessageMetadata } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const EMPTY_MESSAGE_SOURCES: ChatMessageMetadata[] = [];
const DATABASE_MEASUREMENTS = new Set(['database_view_count', 'database_field_values', 'database_field_sum']);

export interface ResolvedMessageSource {
  metadata: ChatMessageMetadata;
  label: string;
  viewName?: string;
  tabName?: string;
  databaseId?: string;
  isDatabase?: boolean;
}

function hasDatabaseMetadata(source: ChatMessageMetadata) {
  return Boolean(source.database_view_id || source.database_id || source.database_row_id ||
    source.name === 'database_row' || DATABASE_MEASUREMENTS.has(source.name));
}

export function getMessageSourceLabel(source: ChatMessageMetadata): string {
  return source.title?.trim() || source.name.trim() || source.id;
}

export function getSafeWebSourceUrl(source: ChatMessageMetadata): string | null {
  if (source.source !== 'web') return null;

  try {
    const url = new URL(source.id);

    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function isAppFlowySource(source: ChatMessageMetadata): boolean {
  // Empty and unknown source values are legacy AppFlowy document metadata.
  return source.source !== 'web' && source.source !== 'local_file';
}

export function getAppFlowySourceTarget(source: ChatMessageMetadata): { viewId: string; rowId?: string } {
  return {
    viewId: source.database_view_id || source.id,
    rowId: source.database_row_id || undefined,
  };
}

export function useResolvedMessageSources(sources?: ChatMessage['meta_data']): ResolvedMessageSource[] {
  const { getView } = useViewLoader();
  const { t } = useTranslation();
  const sourceList = useMemo(() => Array.isArray(sources)
    ? sources.filter((source) => source && typeof source.id === 'string' && typeof source.name === 'string' && source.cited !== false)
    : EMPTY_MESSAGE_SOURCES, [sources]);
  const [viewNames, setViewNames] = useState<Record<string, { name?: string; containerName?: string; databaseId?: string; isDatabase: boolean }>>({});

  const viewsToLoad = useMemo(() => {
    const views = new Map<string, boolean>();
    const firstRow = new Map<string, { viewId: string; rowId: string }>();

    for (const source of sourceList) {
      if (!isAppFlowySource(source)) continue;
      const { viewId, rowId } = getAppFlowySourceTarget(source);
      const isDatabase = hasDatabaseMetadata(source);
      const legacyView = !isDatabase && !source.citation_id && source.cited === undefined;
      const owner = source.database_id || viewId;
      const previous = firstRow.get(owner);

      // A database citation can have a saved tab title. Named rows retain their own titles.
      if (legacyView || (isDatabase && !rowId) || !source.title?.trim()) {
        views.set(viewId, isDatabase || views.get(viewId) === true);
      }

      if (rowId && !previous) firstRow.set(owner, { viewId, rowId });
      if (rowId && previous && (rowId !== previous.rowId || viewId !== previous.viewId)) {
        views.set(previous.viewId, true);
        views.set(viewId, true);
      }
    }

    return views;
  }, [sourceList]);

  useEffect(() => {
    let cancelled = false;

    if (viewsToLoad.size === 0) {
      setViewNames((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }

    const requests = new Map<string, ReturnType<typeof getView>>();
    const loadView = (id: string) => {
      const request = requests.get(id) ?? getView(id, false, 'silent');

      requests.set(id, request);
      return request;
    };

    void Promise.all(
      Array.from(viewsToLoad, async ([id, databaseHint]) => {
        const view = await loadView(id);
        const isDatabase = databaseHint || Boolean(view?.extra?.is_database_container || view?.extra?.database_id ||
          (view?.layout !== undefined && isDatabaseLayout(Number(view.layout))));
        const container = isDatabase && view?.parent_view_id && !view.extra?.is_database_container
          ? await loadView(view.parent_view_id)
          : view;
        const databaseId = view?.extra?.database_id;
        const containerName = container?.extra?.is_database_container &&
          (!databaseId || !container.extra.database_id || container.extra.database_id === databaseId)
          ? container.name.trim() : undefined;

        return [id, { name: view?.name?.trim(), containerName, databaseId, isDatabase }] as const;
      })
    ).then((entries) => {
      if (!cancelled) {
        setViewNames(Object.fromEntries(entries));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [viewsToLoad, getView]);

  return useMemo(
    () =>
      sourceList.map((metadata) => {
        const appflowyTarget = isAppFlowySource(metadata) ? getAppFlowySourceTarget(metadata) : undefined;
        const names = appflowyTarget && viewNames[appflowyTarget.viewId];
        const viewName = names?.containerName || names?.name;
        // Older database citations store the evidence kind in the name field.
        let fallback = getMessageSourceLabel(metadata);

        if (appflowyTarget && DATABASE_MEASUREMENTS.has(metadata.name)) {
          fallback = t('importPanel.database');
        } else if (appflowyTarget?.rowId && metadata.name === 'database_row') {
          fallback = t('grid.formula.untitledRow', { index: metadata.citation_id || '' }).trim();
        }

        const label = (!appflowyTarget?.rowId && names?.containerName) || metadata.title?.trim() || viewName || fallback;

        return {
          metadata, label, viewName, tabName: names?.name, databaseId: metadata.database_id || names?.databaseId,
          isDatabase: hasDatabaseMetadata(metadata) || Boolean(names?.isDatabase),
        };
      }),
    [sourceList, viewNames, t]
  );
}

// Rows can be cited through several tabs of one database. Keep the cited route on each item.
function groupSources(sources: ResolvedMessageSource[]) {
  const groups = new Map<string, Map<string, ResolvedMessageSource>>();
  const databasesByView = new Map<string, string>();

  for (const { metadata, databaseId } of sources) {
    const id = databaseId || metadata.database_id;

    if (id && isAppFlowySource(metadata)) databasesByView.set(getAppFlowySourceTarget(metadata).viewId, id);
  }

  for (const source of sources) {
    const { metadata } = source;
    let key = `${metadata.source}:${getSafeWebSourceUrl(metadata) ?? metadata.id}`;
    let destination = '';

    if (isAppFlowySource(metadata)) {
      const { viewId, rowId } = getAppFlowySourceTarget(metadata);
      const databaseId = source.databaseId || metadata.database_id || databasesByView.get(viewId);

      key = databaseId ? `database:${databaseId}` : `view:${viewId}`;
      destination = rowId ? `row:${rowId}` : `view:${viewId}`;
    }

    const destinations = groups.get(key);

    if (!destinations) groups.set(key, new Map([[destination, source]]));
    else if (!destinations.has(destination)) destinations.set(destination, source);
  }

  return groups;
}

function DatabaseSourceMenu({ destinations }: { destinations: Map<string, ResolvedMessageSource> }) {
  const { t } = useTranslation();
  const { onOpenView } = useChatContext();
  const selected = useRef<[viewId: string, rowId?: string]>();
  const targets = Array.from(destinations.values());
  const views = targets.filter(({ metadata }) => !metadata.database_row_id);
  const rows = targets.filter(({ metadata }) => metadata.database_row_id);
  const first = views[0] || targets[0];
  const label = views[0]?.label || targets.find((target) => target.viewName)?.viewName || t('importPanel.database');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={'ghost'} className={'max-w-[160px] overflow-hidden'} title={label}>
          <DatabaseIcon aria-hidden='true' data-testid='source-icon-database' />
          <span className={'truncate text-foreground'}>{label}</span>
          <ChevronDown className={'h-4 w-4 shrink-0'} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={'start'}
        // The menu hands the keyboard back to its button as it closes. A source opened from here takes it next.
        onCloseAutoFocus={() => {
          const target = selected.current;

          selected.current = undefined;
          if (target) onOpenView?.(...target);
        }}
      >
        {(views.length ? views : [first]).map(({ metadata, tabName }) => {
          const { viewId } = getAppFlowySourceTarget(metadata);

          return (
            <DropdownMenuItem
              key={viewId}
              onSelect={() => {
                selected.current = [viewId];
              }}
            >
              {views.length > 1 ? tabName || metadata.title || t('tooltip.viewDataBase') : t('tooltip.viewDataBase')}
            </DropdownMenuItem>
          );
        })}
        {rows.map(({ metadata }, index) => {
          const { viewId, rowId } = getAppFlowySourceTarget(metadata);
          const rowName = metadata.title?.trim() || (metadata.name !== 'database_row' && metadata.name.trim());

          return (
            <DropdownMenuItem
              key={rowId}
              onSelect={() => {
                selected.current = [viewId, rowId];
              }}
            >
              {rowName || t('grid.formula.untitledRow', { index: metadata.citation_id || index + 1 })}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ResolvedMessageSources({ sources }: { sources: ResolvedMessageSource[] }) {
  const { onOpenView } = useChatContext();
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const groups = useMemo(() => groupSources(sources), [sources]);

  if (groups.size === 0) return null;

  return (
    <div className={'flex flex-col pb-2 max-sm:hidden'}>
      <Button
        onClick={() => setExpanded((current) => !current)}
        variant={'link'}
        className={'w-full justify-start text-foreground !no-underline opacity-60 hover:text-primary'}
      >
        <span>
          {t('chat.sources.label', { count: groups.size })}
        </span>

        <ChevronDown className={`ml-1 h-4 w-4 ${expanded ? 'rotate-180 transform' : ''}`} />
      </Button>
      {expanded ? (
        <div className={'flex flex-wrap items-start gap-2'}>
          {Array.from(groups, ([key, destinations]) => {
            if (destinations.size > 1) return <DatabaseSourceMenu key={key} destinations={destinations} />;
            const [{ metadata: source, label, isDatabase }] = destinations.values();
            const webUrl = getSafeWebSourceUrl(source);
            const appflowyTarget = isAppFlowySource(source) ? getAppFlowySourceTarget(source) : undefined;
            const displayLabel = label || t('chat.view.placeholder');
            const isDatabaseSource = appflowyTarget && (isDatabase || hasDatabaseMetadata(source));
            const SourceIcon = source.source === 'web' ? ExternalLink : isDatabaseSource ? DatabaseIcon : DocumentIcon;
            const content = (
              <>
                <SourceIcon
                  className='h-4 w-4' aria-hidden='true'
                  data-testid={source.source === 'web' ? 'source-icon-web' : isDatabaseSource ? 'source-icon-database' : 'source-icon-document'}
                />
                <span className={'truncate text-foreground'}>{displayLabel}</span>
              </>
            );

            return (
              <Tooltip key={key}>
                <TooltipTrigger asChild>
                  {webUrl ? (
                    <Button asChild variant={'ghost'} className={'max-w-[160px] overflow-hidden'}>
                      <a href={webUrl} target={'_blank'} rel={'noopener noreferrer'}>
                        {content}
                      </a>
                    </Button>
                  ) : (
                    <Button
                      onClick={
                        appflowyTarget
                          ? () => {
                              if (appflowyTarget.rowId) {
                                onOpenView?.(appflowyTarget.viewId, appflowyTarget.rowId);
                              } else {
                                onOpenView?.(appflowyTarget.viewId);
                              }
                            }
                          : undefined
                      }
                      disabled={!isAppFlowySource(source)}
                      variant={'ghost'}
                      className={'max-w-[160px] overflow-hidden'}
                    >
                      {content}
                    </Button>
                  )}
                </TooltipTrigger>
                <TooltipContent>{displayLabel}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function MessageSources({ sources }: { sources: ChatMessage['meta_data'] }) {
  const resolvedSources = useResolvedMessageSources(sources);

  return <ResolvedMessageSources sources={resolvedSources} />;
}

export default MessageSources;
