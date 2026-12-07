import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { isSpaceView } from '@/application/view-utils';
import { ReactComponent as PrivateIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as SelectedIcon } from '@/assets/icons/tick.svg';
import OutlineIcon from '@/components/_shared/outline/OutlineIcon';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import { useAppOperations, useAppOutline, useLoadViewChildren } from '@/components/app/app.hooks';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';
import { Separator } from '@/components/ui/separator';
import { getErrorMessage } from '@/utils/errors';

import { getMoveDestinations, getMoveSourceIds } from './move-page-destinations';

interface MovePageProps {
  viewId: string;
  onMoved?: () => void;
}

function MovePagePicker({ viewId, onMoved }: MovePageProps) {
  const outline = useAppOutline();
  const { movePage } = useAppOperations();
  const loadViewChildren = useLoadViewChildren();
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const query = search.trim().toLowerCase();
  const untitled = t('menuAppHeader.defaultNewPageName');
  const excluded = useMemo(() => getMoveSourceIds(outline ?? [], viewId), [outline, viewId]);
  const rows = useMemo(
    () => getMoveDestinations(outline ?? [], excluded, expanded, query, untitled),
    [outline, excluded, expanded, query, untitled]
  );
  const destination = rows.find(({ key, view }) => key === selectedKey && !view.extra?.is_hidden_space);

  async function handleMove() {
    if (!destination || !movePage || moving) return;
    setMoving(true);
    try {
      await movePage(viewId, destination.view.view_id);
      setSelectedKey(null);
      onMoved?.();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setMoving(false);
    }
  }

  return (
    <fieldset disabled={moving} className='folder-views flex w-full min-w-0 flex-1 flex-col gap-2 p-2'>
      <SearchInput
        value={search}
        onChange={(event) => {
          setSelectedKey(null);
          setSearch(event.target.value);
        }}
        autoFocus
        placeholder={t('disclosureAction.movePageTo')}
      />
      <div className='appflowy-custom-scroller max-h-[400px] flex-1 overflow-y-auto overflow-x-hidden'>
        {rows.map(({ key, view, name, depth, parentPath, canExpand }) => {
          const id = view.view_id;
          const space = isSpaceView(view);
          const isExpanded = expanded.has(key);
          const toggle = (open: boolean) => {
            if (!open && selectedKey?.startsWith(`${key}/`)) {
              setSelectedKey(null);
            }

            setExpanded((previous) => {
              const next = new Set(previous);

              if (open) next.add(key);
              else next.delete(key);
              return next;
            });
            if (open && !view.children?.length && view.has_children) {
              void loadViewChildren?.(id).catch((error) => toast.error(getErrorMessage(error)));
            }
          };

          return (
            <div key={key} className='flex items-center gap-1' style={{ paddingLeft: query ? 0 : depth * 16 }}>
              {!query && (
                <div className='flex w-5 shrink-0 justify-center'>
                  {canExpand && <OutlineIcon level={0} label={name} isExpanded={isExpanded} setIsExpanded={toggle} />}
                </div>
              )}
              <button
                type='button'
                data-testid={`${space ? 'space' : 'page'}-${id}`}
                aria-pressed={selectedKey === key}
                onClick={() => {
                  if (!query && canExpand) toggle(!isExpanded);
                  setSelectedKey(view.extra?.is_hidden_space ? null : key);
                }}
                className='flex min-h-[30px] min-w-0 flex-1 items-center gap-1.5 rounded-[8px] px-1 py-0.5 text-left text-sm hover:bg-fill-content-hover focus-visible:bg-fill-content-hover'
              >
                {space ? (
                  <SpaceIcon
                    value={view.extra?.space_icon || ''}
                    bgColor={view.extra?.space_icon_color}
                    char={name.slice(0, 1)}
                  />
                ) : (
                  <PageIcon view={view} className='h-5 w-5 shrink-0 text-text-secondary' />
                )}
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span data-testid={space ? 'space-name' : 'page-name'} className='truncate'>
                    {name}
                  </span>
                  {query && parentPath && <span className='truncate text-xs text-text-secondary'>{parentPath}</span>}
                </span>
                {space && view.is_private && <PrivateIcon className='h-5 w-5 text-text-secondary' />}
                {selectedKey === key && <SelectedIcon className='mx-2 shrink-0 text-text-action' />}
              </button>
            </div>
          );
        })}
        {query && rows.length === 0 && (
          <div className='px-2 py-1 text-sm text-text-secondary'>{t('noSearchResults')}</div>
        )}
      </div>
      <Separator className='mb-1' />
      <div className='flex items-center justify-end'>
        <Button disabled={!movePage || !destination} loading={moving} onClick={handleMove}>
          {t('disclosureAction.move')}
        </Button>
      </div>
    </fieldset>
  );
}

function MovePagePopover({
  viewId,
  onMoved,
  children,
  popoverContentProps,
  ...props
}: React.ComponentProps<typeof Popover> &
  MovePageProps & {
    children: React.ReactNode;
    popoverContentProps?: React.ComponentProps<typeof PopoverContent>;
  }) {
  return (
    <Popover modal {...props}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent onCloseAutoFocus={(e) => e.preventDefault()} {...popoverContentProps}>
        <MovePagePicker key={viewId} viewId={viewId} onMoved={onMoved} />
      </PopoverContent>
    </Popover>
  );
}

export default MovePagePopover;
