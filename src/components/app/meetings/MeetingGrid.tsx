import { type CSSProperties, memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs/database.type';
import type { MeetingNote } from '@/application/integrations/meeting-history';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_meeting.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as TitleIcon } from '@/assets/icons/text.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { useElementSize } from '@/components/database/chart/hooks/useElementSize';
import { PersonCellLabel } from '@/components/database/components/cell/person/PersonCellLabel';
import { RowPeekButton } from '@/components/database/components/database-row/RowPeekButton';
import { FieldTypeIcon } from '@/components/database/components/field/FieldTypeIcon';
import { ColumnResizeHandle } from '@/components/database/components/grid/ColumnResizeHandle';
import { GridGroupHeading } from '@/components/database/components/grid/grid-group/GridGroupHeading';
import { GridCellFrame, GridHeaderFrame, GridRowFrame } from '@/components/database/components/grid/GridFrames';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { MeetingRowMenu } from './MeetingRowMenu';
import { useMeetingDateTime } from './MeetingSection';
import { type Column, toggled, type MeetingGridState } from './useMeetingGrid';

import type { MeetingPerson, MeetingRow } from './meeting-grid-view';

interface RowActions {
  onOpen: (note: MeetingNote) => void;
  onPeek?: (note: MeetingNote) => void;
  onMoveToTrash?: (note: MeetingNote) => void;
}

interface Props extends RowActions {
  grid: MeetingGridState;
  busy: boolean;
  searching: boolean;
}

function Attendees({ people, limit }: { people: MeetingPerson[]; limit: number }) {
  if (!people.length) return null;
  const shown = people.slice(0, limit);
  const remaining = people.length - shown.length;
  const names = people.map((person) => person.name).join(', ');

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span
          className='flex min-w-0 items-center gap-1.5 text-text-primary'
          tabIndex={people.length > 1 ? 0 : undefined}
        >
          <span className='sr-only'>{names}</span>
          {shown.map((person) => (
            <span key={person.id} aria-hidden='true' className='flex min-w-0 items-center gap-1.5'>
              <PersonCellLabel displayName={person.name} avatarUrl={person.avatar} avatarSize='sm' />
            </span>
          ))}
          {remaining > 0 && (
            <span aria-hidden='true' className='shrink-0 text-text-secondary'>
              +{remaining}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} collisionPadding={8} className='max-w-xs break-words'>
        {names}
      </TooltipContent>
    </Tooltip>
  );
}

const types = { attendees: FieldType.Person, createdTime: FieldType.CreatedTime };
const minimum = { title: 136, attendees: 100, createdTime: 72, location: 64 };
const columnsVariable = '--meeting-columns';
const rowStyle = { gridTemplateColumns: `var(${columnsVariable})` };

interface RowProps extends RowActions {
  row: MeetingRow;
  columns: Column[];
  compact: boolean;
  busy: boolean;
  attendeeLimit: number;
  formatCreated: (timestamp: number) => string;
}

// Widths come from the CSS variable, so dragging a column doesn't render every row.
const MeetingGridRow = memo(function MeetingGridRow({
  row,
  columns,
  compact,
  busy,
  attendeeLimit,
  formatCreated,
  onOpen,
  onPeek,
  onMoveToTrash,
}: RowProps) {
  function cell(column: Column) {
    switch (column) {
      case 'title':
        return (
          <div className={cn('relative flex w-full min-w-0 items-center', onMoveToTrash && 'pl-6')}>
            <button
              type='button'
              disabled={busy}
              onClick={() => onOpen(row.note)}
              title={row.title}
              className='flex min-w-0 flex-1 items-center gap-2 rounded-200 py-1 text-left font-medium text-text-primary outline-none hover:text-text-action focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick disabled:text-text-tertiary'
            >
              <NotesIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
              <span className={compact ? 'min-w-0 break-words' : 'truncate'}>{row.title}</span>
            </button>
            {onPeek && (
              <div className='ml-1 hidden shrink-0 group-focus-within/meeting:flex group-hover/meeting:flex [@media(hover:none)]:flex'>
                <RowPeekButton side disabled={busy} onOpen={() => onPeek(row.note)} />
              </div>
            )}
            {onMoveToTrash && row.note.target?.row_id && (
              <MeetingRowMenu busy={busy} onMoveToTrash={() => onMoveToTrash(row.note)} />
            )}
          </div>
        );
      case 'attendees':
        return <Attendees people={row.people} limit={attendeeLimit} />;
      case 'createdTime': {
        const date = formatCreated(row.createdAt);

        return (
          <time className='block truncate' dateTime={new Date(row.createdAt).toISOString()} title={date}>
            {date}
          </time>
        );
      }

      case 'location':
        return (
          <span className={compact ? 'break-all' : 'block truncate'} title={row.note.filing_label}>
            {row.note.filing_label}
          </span>
        );
    }
  }

  if (compact) {
    return (
      <li className='group/meeting space-y-1.5 px-2 py-2'>
        {cell('title')}
        {columns.includes('attendees') && cell('attendees')}
        <div className='flex flex-wrap items-center gap-x-3 text-text-secondary'>
          {columns.includes('createdTime') && cell('createdTime')}
          {columns.includes('location') && cell('location')}
        </div>
      </li>
    );
  }

  return (
    <GridRowFrame
      role='row'
      className='group/meeting grid min-h-10 items-center hover:bg-fill-content-hover'
      style={rowStyle}
    >
      {columns.map((column) => (
        <GridCellFrame role='cell' key={column} className='min-w-0 items-center py-1.5'>
          {cell(column)}
        </GridCellFrame>
      ))}
    </GridRowFrame>
  );
});

// A single scroll container and width map keep every expanded group aligned during a drag.
export function MeetingGrid({ grid, busy, searching, onOpen, onPeek, onMoveToTrash }: Props) {
  const { t } = useTranslation();
  const formatCreated = useMeetingDateTime('note');
  const { visibleGroups, visibleColumns, view } = grid;
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [drag, setDrag] = useState<{ id: string; width: number }>();
  const [container, { width }] = useElementSize();
  const compact = width < (visibleColumns.length === 4 ? 620 : 480);
  const unit = width / (5 + (visibleColumns.length - 1) * 3);
  const widths = visibleColumns.map((column) =>
    drag?.id === column ? drag.width : sizes[column] ?? Math.max(minimum[column], unit * (column === 'title' ? 5 : 3))
  );
  const attendeeWidth = compact ? width : widths[visibleColumns.indexOf('attendees')] ?? 0;
  // Reserve an avatar and a short name per person, excluding the cell's horizontal padding.
  const attendeeLimit = Math.max(1, Math.floor((attendeeWidth - 16) / 100));
  const total = widths.reduce((sum, w) => sum + w, 0);
  const latest = useLatest({ onOpen, onPeek, onMoveToTrash });
  const openNote = useCallback((note: MeetingNote) => latest.current.onOpen(note), [latest]);
  const peekNote = useCallback((note: MeetingNote) => latest.current.onPeek?.(note), [latest]);
  const trashNote = useCallback((note: MeetingNote) => latest.current.onMoveToTrash?.(note), [latest]);
  const grouped = view.groupBy !== 'none';
  const folded = (id: string) => grouped && !searching && collapsed.has(id);
  const scroll = !compact && visibleGroups.some((group) => group.rows.length > 0 && !folded(group.id));
  const labels = {
    title: t('title'),
    attendees: t('meetings.attendees'),
    createdTime: t('grid.field.createdAtFieldName'),
    location: t('meetings.filedIn'),
  };

  return (
    <div ref={container} className={cn('min-w-0 overflow-x-auto', !visibleGroups.length && 'h-0')}>
      <div
        style={
          {
            [columnsVariable]: widths.map((w) => w + 'px').join(' '),
            width: scroll ? Math.max(total, width) : undefined,
          } as CSSProperties
        }
      >
        {visibleGroups.map(({ id, label, rows }) => {
          const legacy = rows.some((row) => !Number.isFinite(row.note.created_at_ms));

          return (
            <div key={id}>
              {grouped && (
                <div className='sticky left-0' style={{ width: width || undefined }}>
                  <GridGroupHeading
                    label={label}
                    toggleLabel={label}
                    count={rows.length}
                    collapsed={folded(id)}
                    onToggle={searching ? undefined : () => setCollapsed((old) => toggled(old, id))}
                  />
                </div>
              )}
              {rows.length > 0 &&
                !folded(id) &&
                (compact ? (
                  <ul className='divide-y divide-border-primary'>
                    {rows.map((row) => (
                      <MeetingGridRow
                        key={row.note.meeting_id}
                        row={row}
                        compact
                        columns={visibleColumns}
                        busy={busy}
                        attendeeLimit={attendeeLimit}
                        formatCreated={formatCreated}
                        onOpen={openNote}
                        onPeek={onPeek && peekNote}
                        onMoveToTrash={onMoveToTrash && trashNote}
                      />
                    ))}
                  </ul>
                ) : (
                  <div
                    role='table'
                    aria-label={label || t('meetings.recent')}
                    className='divide-y divide-border-primary text-sm text-text-secondary'
                  >
                    <GridRowFrame role='row' className='grid min-h-8' style={rowStyle}>
                      {visibleColumns.map((column, i) => {
                        const isDate = column === 'createdTime' && legacy;
                        const name = isDate ? t('meetings.date') : labels[column];

                        return (
                          <GridHeaderFrame role='columnheader' key={column} className='h-8 min-w-0 gap-1.5 font-medium'>
                            {column === 'title' ? (
                              <TitleIcon
                                className={cn('h-4 w-4 shrink-0 text-text-secondary', onMoveToTrash && 'ml-6')}
                                aria-hidden='true'
                              />
                            ) : column === 'location' ? (
                              <DatabaseIcon className='h-4 w-4 shrink-0 text-text-secondary' aria-hidden='true' />
                            ) : (
                              <FieldTypeIcon
                                className='h-4 w-4 shrink-0 text-text-secondary'
                                type={isDate ? FieldType.DateTime : types[column]}
                              />
                            )}
                            <span className='truncate' title={name}>
                              {name}
                            </span>
                            <ColumnResizeHandle
                              fieldId={column}
                              width={widths[i]}
                              minWidth={minimum[column]}
                              label={t('meetings.resize', { column: name })}
                              onResize={(id, width) => setDrag(width === null ? undefined : { id, width })}
                              onCommit={(id, width) => setSizes((prev) => ({ ...prev, [id]: width }))}
                            />
                          </GridHeaderFrame>
                        );
                      })}
                    </GridRowFrame>
                    {rows.map((row) => (
                      <MeetingGridRow
                        key={row.note.meeting_id}
                        row={row}
                        compact={false}
                        columns={visibleColumns}
                        busy={busy}
                        attendeeLimit={attendeeLimit}
                        formatCreated={formatCreated}
                        onOpen={openNote}
                        onPeek={onPeek && peekNote}
                        onMoveToTrash={onMoveToTrash && trashNote}
                      />
                    ))}
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
