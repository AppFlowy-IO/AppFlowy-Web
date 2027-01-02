import isEqual from 'lodash-es/isEqual';
import {
  createContext,
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_meeting.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DragIcon } from '@/assets/icons/drag.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { notify } from '@/components/_shared/notify';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { MeetingDestinationOptions } from '@/components/app/settings/MeetingDestinationPicker';
import { useElementSize } from '@/components/database/chart/hooks/useElementSize';
import { PersonCellLabel } from '@/components/database/components/cell/person/PersonCellLabel';
import { RowPeekButton } from '@/components/database/components/database-row/RowPeekButton';
import { ColumnResizeHandle } from '@/components/database/components/grid/ColumnResizeHandle';
import { GridRowMenuContent } from '@/components/database/components/grid/controls/GridRowMenuContent';
import { GridGroupHeading } from '@/components/database/components/grid/grid-group/GridGroupHeading';
import { GridCellFrame, GridHeaderFrame, GridRowFrame } from '@/components/database/components/grid/GridFrames';
import { rowFocus, TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipGroupProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppLocale } from '@/i18n/useAppLocale';

import { meetingGridOptions } from './meeting-grid-options';
import { MeetingPeekOrder } from './meeting-peek-order';
import { columnWidth, visibleFields, type Field, type MeetingGroup } from './meeting-query';
import { meetingTimeFormatter } from './meeting-time';
import { MeetingFieldIcon, useFieldLabel } from './MeetingField';
import { focus, MeetingLabel } from './MeetingSection';
import { MeetingPageProgress, revealMeetingTableEnd } from './MeetingTableViewport';

import type { MeetingRecord, MeetingSource } from './meeting-source-rows';
import type { ViewProps } from './MeetingViewControls';

interface Props extends ViewProps {
  groups: MeetingGroup[];
  sources: MeetingSource[];
  searching: boolean;
  paging?: { more?: () => void; grouping: boolean; hasMore: boolean; loadingMore: boolean };
  peek: (row: MeetingRecord, order: MeetingPeekOrder) => Promise<void>;
  trash: (row: MeetingRecord) => Promise<void>;
  onMove: (row: MeetingRecord, destination: Extract<MeetingDestination, { kind: 'database' }>) => void;
  onCreateDatabase?: (row: MeetingRecord) => void;
  moveDisabled?: boolean;
}

// A cold peek otherwise downloads Grid after the permission check and the editor
// after opening the row. Warm code on intent, without touching any source data.
let editorCode: Promise<unknown> | undefined;

function preloadMeetingEditor() {
  editorCode ??= Promise.all([
    import('@/components/database/Database'),
    import('@/components/editor/Editor'),
  ]).catch(() => {
    // A failed speculative import must not block the normal open or a later retry.
    editorCode = undefined;
  });
}

// Wait for the pointer to settle on a title. Wheel events can cross many
// titles, and loading both bundles mid-scroll can stall the entire table.
function useEditorPreload() {
  const timer = useRef<number>();
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  const schedule = useCallback(() => {
    cancel();
    if (!editorCode) timer.current = window.setTimeout(preloadMeetingEditor, 150);
  }, [cancel]);

  useEffect(() => cancel, [cancel]);
  return {
    schedule,
    cancel,
    scrolling: () => {
      if (timer.current !== undefined) schedule();
    },
  };
}

const pageSize = 100;
// Split the header inset between the cell and the button so the hover
// background surrounds the icon without moving it out of alignment.
const actionFrame = 'px-0.5 py-0';
const cellLayout: Partial<Record<Field, string>> = { title: `${actionFrame} gap-1`, filedIn: actionFrame };
const cellAction = `min-h-[30px] min-w-0 shrink justify-start gap-1.5 px-1.5 py-1 text-left focus-visible:bg-fill-content-hover ${rowFocus}`;

function Location({
  row,
  display,
  sources,
  onMove,
  onCreate,
  moveDisabled,
}: {
  row: MeetingRecord;
  display?: MeetingSource['display'];
  sources: Record<string, string>;
  onMove: Props['onMove'];
  onCreate?: Props['onCreateDatabase'];
  moveDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const warningId = useId();
  const disabled = !row.canTrash || moveDisabled;

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const current: MeetingDestination = {
    kind: 'database',
    name: row.filedIn,
    id: row.viewId,
    databaseId: row.databaseId,
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant='ghost'
          type='button'
          disabled={disabled}
          className={`${cellAction} w-full text-text-secondary disabled:opacity-100`}
          data-testid={`meeting-filed-in-${row.rowId}`}
        >
          <DatabaseSourceIcon view={display} className='h-4 w-4 shrink-0 text-text-secondary' />
          <TemplateLabel>{row.filedIn || t('meetings.unavailableSource')}</TemplateLabel>
        </Button>
      </PopoverTrigger>
      {open && (
        <PopoverContent
          align='end'
          collisionPadding={8}
          aria-label={t('meetings.moveTo')}
          aria-describedby={warningId}
          className='flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[var(--radix-popover-content-available-width)] flex-col overflow-y-auto p-2 text-text-primary'
        >
          <p className='px-1 font-medium'>{t('meetings.moveTo')}</p>
          <p id={warningId} className='mb-2 mt-1 px-1 text-xs text-text-secondary'>
            {t('grid.row.moveWarning')}
          </p>
          <MeetingDestinationOptions
            value={current}
            sources={sources}
            purpose='move'
            onChange={(value) => {
              if (value?.kind !== 'database') return;
              setOpen(false);
              if (value.databaseId !== row.databaseId) onMove(row, value);
            }}
          />
          {onCreate && (
            <Button
              variant='ghost'
              className={`${rowFocus} mt-2 w-full justify-start`}
              onClick={() => {
                setOpen(false);
                onCreate(row);
              }}
            >
              <PlusIcon className='h-5 w-5 text-text-secondary' aria-hidden='true' />
              {t('settings.meetingNotes.createDatabase')}
            </Button>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}

function RowMenuButton({ row, onDelete }: { row: MeetingRecord; onDelete: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            asChild
            onPointerDownCapture={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (e.button === 0 && !e.ctrlKey) setOpen((o) => !o);
            }}
          >
            <Button
              size='icon-sm'
              variant='ghost'
              aria-label={t('tooltip.openMenu')}
              className={`${rowFocus} text-text-secondary opacity-0 group-focus-within/meeting-row:opacity-100 group-hover/meeting-row:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100`}
              data-testid={`meeting-row-more-${row.rowId}`}
            >
              <DragIcon aria-hidden='true' className='h-5 w-5' />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        {!open && <TooltipContent>{t('tooltip.openMenu')}</TooltipContent>}
      </Tooltip>
      {open && (
        <GridRowMenuContent
          menu={rowOptions.menu}
          onClose={() => setOpen(false)}
          actions={[
            {
              action: 'delete',
              label: t('meetings.moveToTrash'),
              icon: DeleteIcon,
              testId: `meeting-row-trash-${row.rowId}`,
              onSelect: onDelete,
            },
          ]}
        />
      )}
    </DropdownMenu>
  );
}

function Attendees({ names, width }: { names: string[]; width: number }) {
  if (!names.length) return null;
  const visible = names.slice(0, Math.max(1, Math.floor((width - 16) / 100)));
  const remaining = names.length - visible.length;

  return (
    <div className='flex min-w-0 items-center gap-1.5 text-text-primary' title={names.join(', ')}>
      <span className='sr-only'>{names.join(', ')}</span>
      {visible.map((name, index) => (
        <span key={index} aria-hidden='true' className='flex min-w-0 items-center gap-1.5'>
          <PersonCellLabel displayName={name} avatarSize='sm' />
        </span>
      ))}
      {remaining > 0 && (
        <span aria-hidden='true' className='shrink-0 text-text-secondary'>
          +{remaining}
        </span>
      )}
    </div>
  );
}

// Keep every loaded row searchable and keyboard-accessible. Fixed-height cells
// let the browser skip layout and paint for distant rows without moving the thumb.
const rowStyle: CSSProperties = {
  gridTemplateColumns: 'var(--meeting-columns)',
  contentVisibility: 'auto',
  containIntrinsicHeight: 'auto 36px',
};
const { viewport, rows: rowOptions } = meetingGridOptions;
const weight = (key: Field) => (key === 'title' ? 5 : 3);

const Clock = createContext<{ date: ReturnType<typeof meetingTimeFormatter>; now: number } | null>(null);

// Keep a single clock per table. Only timestamp cells subscribe to its ticks.
function MeetingClock({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const locale = useAppLocale();
  const [now, setNow] = useState(Date.now);
  const date = useMemo(() => enabled ? meetingTimeFormatter(locale) : null, [enabled, locale]);
  const value = useMemo(() => date && { date, now }, [date, now]);

  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);

    return () => window.clearInterval(timer);
  }, [enabled]);

  return (
    <Clock.Provider value={value}>
      <TooltipGroupProvider delayDuration={500}>{children}</TooltipGroupProvider>
    </Clock.Provider>
  );
}

function MeetingTime({ value }: { value: number }) {
  const { t } = useTranslation();
  const { date, now } = useContext(Clock)!;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time className={`truncate ${rowFocus}`} tabIndex={0} dateTime={new Date(value).toISOString()}>
          {date.label(value, now, t('time.justNow'))}
        </time>
      </TooltipTrigger>
      <TooltipContent sideOffset={4}>{date.exact(value)}</TooltipContent>
    </Tooltip>
  );
}

interface RowActions {
  open: (row: MeetingRecord) => void;
  hover: () => void;
  leave: () => void;
  onMove: Props['onMove'];
  onCreate?: Props['onCreateDatabase'];
  remove: (row: MeetingRecord) => void;
}

interface RowProps {
  row: MeetingRecord;
  columns: Field[];
  sources: Record<string, string>;
  display?: MeetingSource['display'];
  attendeeWidth: number;
  disabled: boolean;
  moveDisabled?: boolean;
  actions: RowActions;
}

// Page appends and worker responses recreate unchanged records. Compare the
// small row props by value, including action identities, before rebuilding cells.
const MeetingRow = memo(function MeetingRow({
  row, columns, sources, display, attendeeWidth, disabled, moveDisabled, actions,
}: RowProps) {
  const { t } = useTranslation();

  function cell(key: Field) {
    const value = row[key];

    switch (key) {
      case 'title':
        return (
          <>
            <Button
              variant='ghost'
              type='button'
              className={`${cellAction} flex-1 font-medium text-text-primary disabled:opacity-100`}
              disabled={disabled}
              onClick={() => actions.open(row)}
            >
              <NotesIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-text-secondary' />
              <TemplateLabel>{row.title || t('menuAppHeader.defaultNewPageName')}</TemplateLabel>
            </Button>
            <div className='hidden shrink-0 group-focus-within/meeting-row:flex group-hover/meeting-row:flex [@media(hover:none)]:flex'>
              <RowPeekButton
                side={rowOptions.openPagesIn === 'side_peek'}
                disabled={disabled}
                onOpen={() => actions.open(row)}
              />
            </div>
          </>
        );
      case 'filedIn':
        return (
          <Location
            row={row}
            display={display}
            sources={sources}
            onMove={actions.onMove}
            moveDisabled={moveDisabled}
            onCreate={actions.onCreate}
          />
        );
      case 'attendees':
        return <Attendees names={row.attendees} width={attendeeWidth} />;
      default:
        return typeof value === 'number' ? (
          <MeetingTime value={value} />
        ) : (
          <span className='truncate'>{row[key]}</span>
        );
    }
  }

  return (
    <GridRowFrame
      role='row'
      style={rowStyle}
      data-testid={`meeting-row-${row.rowId}`}
      data-meeting-row-id={row.rowId}
      data-database-id={row.databaseId}
      className='group/meeting-row grid items-center'
    >
      <div className='flex justify-center'>
        {row.canTrash && <RowMenuButton row={row} onDelete={() => actions.remove(row)} />}
      </div>
      {columns.map((key) => (
        <GridCellFrame
          role='cell'
          key={key}
          onPointerEnter={key === 'title' ? actions.hover : undefined}
          onPointerLeave={key === 'title' ? actions.leave : undefined}
          onFocusCapture={key === 'title' ? preloadMeetingEditor : undefined}
          className={`h-9 min-w-0 items-center border-b border-border-primary ${cellLayout[key] ?? 'py-1'}`}
        >
          {cell(key)}
        </GridCellFrame>
      ))}
    </GridRowFrame>
  );
}, isEqual);

export const MeetingTable = memo(function MeetingTable({
  groups, sources, paging, searching, snapshot, update, peek, trash, onMove, onCreateDatabase, moveDisabled,
}: Props) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const [deleting, setDeleting] = useState<MeetingRecord>();
  const [limit, setLimit] = useState(pageSize);
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const resizeFrame = useRef<number>();
  const [container, { width, height }] = useElementSize();
  const lastScrollTop = useRef(0);
  const displays = new Map(sources.map((source) => [source.databaseId, source.display]));
  const columns = useMemo(() => visibleFields(snapshot.settings.columns), [snapshot.settings.columns]);
  const unit = (width - viewport.paddingStart) / columns.reduce((sum, key) => sum + weight(key), 0);
  const widths = columns.map((key) =>
    columnWidth(key, snapshot.widths[key] ?? (width ? Math.floor(unit * weight(key)) : undefined))
  );
  const tracks = [
    viewport.paddingStart + 'px',
    ...columns.map((key, i) => `var(--meeting-resize-${key}, ${widths[i]}px)`),
  ];
  const attendeeWidth = widths[columns.indexOf('attendees')];
  // Serialize every visit, but only a click in the table owns a pending button.
  // Next and Previous already show progress inside the side peek.
  const opening = useRef(false);
  const [openingRowId, setOpeningRowId] = useState<string>();
  const folded = (id: string) => !searching && collapsed.has(id);
  const visibleLimit = paging ? Infinity : limit;
  const latest = useLatest({ peek, groups, folded, visibleLimit, onMove, onCreateDatabase, t });
  const canCreate = !!onCreateDatabase;
  const { schedule, cancel, scrolling } = useEditorPreload();

  const actions = useMemo<RowActions>(() => {
    const visit = async (row: MeetingRecord, order: MeetingPeekOrder) => {
      if (opening.current) return;
      opening.current = true;
      try {
        await latest.current.peek(row, order);
      } catch {
        notify.error(latest.current.t('meetings.actionError'));
      } finally {
        opening.current = false;
      }
    };

    return {
      hover: schedule,
      leave: cancel,
      open: (row) => {
        const current = latest.current;

        if (opening.current) return;
        // Give the new modal its own order. A failed open or a veto leaves the current peek untouched.
        const order = new MeetingPeekOrder(current.groups, current.folded, current.visibleLimit, (next) => {
          void visit(next, order);
        });

        setOpeningRowId(row.rowId);
        void visit(row, order).finally(() => setOpeningRowId(undefined));
      },
      onMove: (row, destination) => latest.current.onMove(row, destination),
      onCreate: canCreate ? (row) => latest.current.onCreateDatabase?.(row) : undefined,
      remove: setDeleting,
    };
  }, [canCreate, latest, schedule, cancel]);

  let remaining = visibleLimit;
  const count = groups.reduce((total, group) => total + (folded(group.id) ? 0 : group.rows.length), 0);
  const [revealing, reveal] = useTransition();
  const loadingMore = paging?.loadingMore ?? revealing;
  // A moved row can appear on both sides of a cursor. Only the query knows
  // when grouping has finished, since it also deduplicates overlapping pages.
  const hasMore = paging ? paging.hasMore : count > limit;
  const grouped = !paging?.grouping;
  const more = paging?.more;
  const canLoadMore = hasMore && grouped && (!paging || !!more);
  const loadAtEnd = useCallback(() => {
    const box = container.current;

    if (!canLoadMore || loadingMore || !box?.clientHeight) return;
    const { clientHeight, scrollHeight, scrollTop } = box;

    if (scrollHeight > clientHeight && (scrollTop <= 0 || scrollTop + clientHeight < scrollHeight - 120)) return;
    if (more) more();
    else reveal(() => setLimit(limit + pageSize));
  }, [canLoadMore, loadingMore, container, more, reveal, limit]);

  // A short page or a collapsed month can leave no scrollbar to reach older notes.
  // Recheck after layout changes and when a background refresh releases the request.
  useEffect(loadAtEnd, [loadAtEnd, height, count, collapsed, groups.length]);

  // All groups inherit the same preview. The handle clears it on commit,
  // cancellation and unmount, without rerendering cells on pointer movement.
  function previewWidth(key: Field, next: number | null) {
    const property = `--meeting-resize-${key}`;

    if (resizeFrame.current !== undefined) cancelAnimationFrame(resizeFrame.current);
    if (next === null) {
      resizeFrame.current = undefined;
      container.current?.style.removeProperty(property);
      return;
    }

    resizeFrame.current = requestAnimationFrame(() => {
      resizeFrame.current = undefined;
      container.current?.style.setProperty(property, columnWidth(key, next) + 'px');
    });
  }

  return (
    <>
      <div
        ref={container}
        className='appflowy-scroller max-h-[max(180px,72vh)] overflow-auto'
        data-testid='meeting-aggregate-table'
        role='region'
        aria-label={t('meetings.recent')}
        aria-busy={loadingMore}
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          const { scrollTop, scrollHeight, clientHeight } = currentTarget;
          const scrollingDown = scrollTop > lastScrollTop.current;

          scrolling();
          lastScrollTop.current = scrollTop;
          // A temporarily blocked or in-flight cursor is still an intermediate page.
          if (scrollingDown && !hasMore && !loadingMore && grouped && scrollHeight - clientHeight - scrollTop <= 1) {
            revealMeetingTableEnd(currentTarget);
          }

          loadAtEnd();
        }}
      >
        <MeetingClock enabled={columns.includes('createdTime') || columns.includes('editedTime')}>
          <div
            className='text-sm text-text-secondary'
            style={
              {
                '--meeting-columns': tracks.join(' '),
                minWidth: count > 0 ? `calc(${tracks.join(' + ')})` : undefined,
              } as CSSProperties
            }
          >
            {groups.map(({ id, label: groupLabel, rows }) => {
              // An insert can fill the page just before a collapsed group.
              // Keep that heading reachable so expanding it can reveal the next rows.
              const atLimit = remaining === 0;

              if (atLimit && count > limit) return null;
              const collapsedGroup = folded(id);
              const visible = collapsedGroup ? [] : rows.slice(0, remaining);

              remaining -= visible.length;
              return (
                <div key={id}>
                  {groupLabel && (
                    <div
                      className='sticky left-0'
                      style={{ width: width || undefined, paddingInlineStart: viewport.groupPaddingStart }}
                    >
                      <GridGroupHeading
                        groupId={id}
                        collapsed={collapsedGroup}
                        label={<span className='truncate font-medium'>{groupLabel}</span>}
                        toggleLabel={`${groupLabel} ${rows.length}`}
                        count={rows.length}
                        onToggle={
                          searching
                            ? undefined
                            : () => {
                                if (atLimit) setLimit((value) => value + pageSize);
                                setCollapsed((previous) => {
                                  const next = new Set(previous);

                                  if (next.has(id)) next.delete(id);
                                  else next.add(id);
                                  return next;
                                });
                              }
                        }
                      />
                    </div>
                  )}
                  {!collapsedGroup && (
                    <div role='table' aria-label={groupLabel || t('meetings.recent')}>
                      <GridRowFrame role='row' className='grid' style={rowStyle}>
                        <div aria-hidden='true' />
                        {columns.map((key, i) => (
                          <GridHeaderFrame
                            role='columnheader'
                            key={key}
                            className='h-9 min-w-0 gap-1.5 border-b border-border-primary font-medium hover:bg-transparent'
                          >
                            <MeetingFieldIcon field={key} />
                            <MeetingLabel title={label(key)} />
                            <ColumnResizeHandle
                              fieldId={key}
                              width={widths[i]}
                              minWidth={columnWidth(key, 0)}
                              label={label(key)}
                              data-testid={`meetings-resize-${key}`}
                              onResize={(_, width) => previewWidth(key, width)}
                              onCommit={(_, width) => update({ widths: { [key]: columnWidth(key, width) } })}
                            />
                          </GridHeaderFrame>
                        ))}
                      </GridRowFrame>
                      {visible.map((row) => (
                        <MeetingRow
                          key={row.rowId}
                          row={row}
                          columns={columns}
                          sources={snapshot.sources}
                          display={displays.get(row.databaseId)}
                          attendeeWidth={attendeeWidth}
                          disabled={openingRowId === row.rowId}
                          moveDisabled={moveDisabled}
                          actions={actions}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </MeetingClock>
        {loadingMore && <MeetingPageProgress label={t('meetings.recent')} />}
      </div>
      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent showCloseButton closeLabel={t('button.close')}>
          <AlertDialogHeader>
            <AlertDialogTitle className='pr-8'>{t('meetings.moveToTrash')}</AlertDialogTitle>
            <AlertDialogDescription className='break-words'>
              {t('meetings.moveToTrashPrompt')} {deleting?.title}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focus}>{t('button.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', className: focus })}
              data-testid='delete-row-confirm-button'
              onClick={() => {
                if (deleting) void trash(deleting).catch(() => notify.error(t('meetings.trashError')));
              }}
            >
              {t('meetings.moveToTrash')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});
