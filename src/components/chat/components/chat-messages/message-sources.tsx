import { ChevronDown, ExternalLink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DocumentIcon } from '@/assets/icons/page.svg';
import { useChatContext } from '@/components/chat/chat/context';
import { useViewLoader } from '@/components/chat/provider/view-loader-provider';
import { ChatMessage, ChatMessageMetadata } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const EMPTY_MESSAGE_SOURCES: ChatMessageMetadata[] = [];

export interface ResolvedMessageSource {
  metadata: ChatMessageMetadata;
  label: string;
  viewName?: string;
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
  const [viewNames, setViewNames] = useState<Record<string, string>>({});

  const appflowySourceIds = useMemo(() => {
    const viewIds = new Set<string>();
    const rowByView = new Map<string, string>();

    for (const source of sourceList) {
      if (!isAppFlowySource(source)) continue;
      const { viewId, rowId } = getAppFlowySourceTarget(source);
      const previousRow = rowByView.get(viewId);

      // Named rows need their parent view's title only when several rows share a chip.
      if (!source.title?.trim() || (rowId && previousRow && rowId !== previousRow)) viewIds.add(viewId);
      if (rowId) rowByView.set(viewId, rowId);
    }

    return Array.from(viewIds);
  }, [sourceList]);

  useEffect(() => {
    let cancelled = false;

    if (appflowySourceIds.length === 0) {
      setViewNames((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }

    void Promise.all(
      appflowySourceIds.map(async (sourceId) => {
        const view = await getView(sourceId, false, 'silent');

        return [sourceId, view?.name || ''] as const;
      })
    ).then((entries) => {
      if (!cancelled) {
        setViewNames(Object.fromEntries(entries));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [appflowySourceIds, getView]);

  return useMemo(
    () =>
      sourceList.map((metadata) => {
        const appflowyTarget = isAppFlowySource(metadata) ? getAppFlowySourceTarget(metadata) : undefined;
        const viewName = appflowyTarget && viewNames[appflowyTarget.viewId]?.trim();
        // Older database citations store the evidence kind in the name field.
        let fallback = getMessageSourceLabel(metadata);

        if (appflowyTarget && (metadata.name === 'database_view_count' || metadata.name === 'database_field_values')) {
          fallback = t('importPanel.database');
        } else if (appflowyTarget?.rowId && metadata.name === 'database_row') {
          fallback = t('grid.formula.untitledRow', { index: metadata.citation_id || '' }).trim();
        }

        const label = metadata.title?.trim() || viewName || fallback;

        return { metadata, label, viewName };
      }),
    [sourceList, viewNames, t]
  );
}

// Inline citations need every passage alias. Only the source list groups them by where a click opens.
function groupSources(sources: ResolvedMessageSource[]) {
  const groups = new Map<string, Map<string, ResolvedMessageSource>>();

  for (const source of sources) {
    const { metadata } = source;
    const target = isAppFlowySource(metadata) ? getAppFlowySourceTarget(metadata) : undefined;
    const key = target ? `view:${target.viewId}` : `${metadata.source}:${getSafeWebSourceUrl(metadata) ?? metadata.id}`;
    const row = target?.rowId ?? '';
    const destinations = groups.get(key);

    if (!destinations) groups.set(key, new Map([[row, source]]));
    else if (!destinations.has(row)) destinations.set(row, source);
  }

  return groups;
}

function DatabaseSourceMenu({ destinations }: { destinations: Map<string, ResolvedMessageSource> }) {
  const { t } = useTranslation();
  const { onOpenView } = useChatContext();
  const targets = Array.from(destinations.values());
  const label = destinations.get('')?.label || targets[0].viewName || t('importPanel.database');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={'ghost'} className={'max-w-[160px] overflow-hidden'} title={label}>
          <DocumentIcon />
          <span className={'truncate text-foreground'}>{label}</span>
          <ChevronDown className={'h-4 w-4 shrink-0'} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={'start'}>
        {targets.map(({ metadata }, index) => {
          const { viewId, rowId } = getAppFlowySourceTarget(metadata);
          const rowName = metadata.title?.trim() || (metadata.name !== 'database_row' && metadata.name.trim());
          const itemLabel = rowId
            ? rowName || t('grid.formula.untitledRow', { index: metadata.citation_id || index + 1 })
            : t('tooltip.viewDataBase');

          return (
            <DropdownMenuItem
              key={rowId || ''}
              onSelect={() => (rowId ? onOpenView?.(viewId, rowId) : onOpenView?.(viewId))}
            >
              {itemLabel}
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
            const [{ metadata: source, label }] = destinations.values();
            const webUrl = getSafeWebSourceUrl(source);
            const appflowyTarget = isAppFlowySource(source) ? getAppFlowySourceTarget(source) : undefined;
            const displayLabel = label || t('chat.view.placeholder');
            const content = (
              <>
                {source.source === 'web' ? <ExternalLink className={'h-4 w-4'} /> : <DocumentIcon />}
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
