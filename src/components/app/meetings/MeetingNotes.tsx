import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingNote } from '@/application/integrations/meeting-history';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_meeting.svg';
import { ReactComponent as SettingsIcon } from '@/assets/icons/settings.svg';
import { ReactComponent as SortIcon } from '@/assets/icons/sort.svg';
import { DatabaseToolbarSearch } from '@/components/database/components/conditions/DatabaseSearchAction';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { MeetingGrid } from './MeetingGrid';
import { MeetingGridSettings } from './MeetingGridSettings';
import { MeetingLocationChip, MeetingLocationFilter } from './MeetingLocationFilter';
import { focus, MeetingLoading, MeetingRetry, MeetingSection } from './MeetingSection';
import { useMeetingGrid } from './useMeetingGrid';

interface ToolProps {
  label: string;
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
}

function Tool({ label, children, onClick, active }: ToolProps) {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          className={cn(focus, active && 'text-icon-info-thick')}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}

interface Props {
  workspaceId: string;
  supported: boolean;
  refresh: number;
  revalidate: number;
  busy: boolean;
  onOpen: (note: MeetingNote) => void;
  onPeek?: (note: MeetingNote) => void;
  onMoveToTrash?: (note: MeetingNote) => void;
  onCreate: () => void;
  onSettings?: () => void;
}

export function MeetingNotes({
  workspaceId,
  supported,
  refresh,
  revalidate,
  busy,
  onOpen,
  onPeek,
  onMoveToTrash,
  onCreate,
  onSettings,
}: Props) {
  const { t } = useTranslation();
  const [showFilter, setShowFilter] = useState(false);
  const [query, setQuery] = useState('');
  const grid = useMeetingGrid({ workspaceId, supported, refresh, revalidate }, query);
  const { history, view, update, visibleGroups } = grid;
  const { notes, loading, failed, hasMore, loadMore, retry } = history;
  const newest = view.order === 'newest';
  const showTools = supported && (notes.length > 0 || !!query || view.location !== undefined || hasMore || loading);
  const empty = notes.length
    ? t('meetings.groupsHidden')
    : grid.filtered
    ? t('meetings.noResults')
    : t('meetings.noNotes');

  function setLocation(location?: string) {
    update({ location });
    setShowFilter(location !== undefined);
  }

  return (
    <MeetingSection
      title={t('meetings.recent')}
      icon={<NotesIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />}
      actions={
        <div className='ml-auto flex flex-wrap items-center justify-end gap-x-0.5 gap-y-1.5'>
          {showTools ? (
            <>
              <MeetingLocationFilter
                active={view.location !== undefined}
                visible={showFilter}
                toggle={() => setShowFilter((visible) => !visible)}
              />
              <Tool
                label={t(newest ? 'meetings.newest' : 'meetings.oldest')}
                active={!newest}
                onClick={() => update({ order: newest ? 'oldest' : 'newest' })}
              >
                <SortIcon aria-hidden='true' className='h-5 w-5' />
              </Tool>
              <DatabaseToolbarSearch
                label={t('meetings.search')}
                query={query}
                setQuery={setQuery}
                debounceMs={0}
                collapseOnClear={false}
              />
              <MeetingGridSettings grid={grid} onSettings={onSettings} onFilter={setLocation} />
            </>
          ) : (
            onSettings && (
              <Tool label={t('meetings.settings')} onClick={onSettings}>
                <SettingsIcon aria-hidden='true' className='h-5 w-5' />
              </Tool>
            )
          )}
          <Button
            disabled={busy}
            onClick={onCreate}
            className='ml-1 px-4 font-medium focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
          >
            {t('meetings.newMeeting')}
          </Button>
        </div>
      }
      filters={
        showTools &&
        showFilter && <MeetingLocationChip locations={grid.locations} value={view.location} onChange={setLocation} />
      }
    >
      {!supported ? (
        <p className='py-3 text-text-secondary'>{t('meetings.unsupported')}</p>
      ) : failed ? (
        <MeetingRetry message={t('meetings.noteError')} retry={retry} />
      ) : (
        <>
          <div className='-mx-2'>
            <MeetingGrid
              grid={grid}
              onOpen={onOpen}
              onPeek={onPeek}
              onMoveToTrash={onMoveToTrash}
              busy={busy}
              searching={!!query}
            />
          </div>
          {!visibleGroups.length && !loading && !hasMore && (
            <p role='status' className='py-3 text-text-secondary'>
              {empty}
            </p>
          )}
          {loading && !history.refreshing && <MeetingLoading />}
          {hasMore && (
            <div className='flex justify-center'>
              <Button variant='ghost' className={focus} onClick={loadMore}>
                {t('grid.row.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </MeetingSection>
  );
}
