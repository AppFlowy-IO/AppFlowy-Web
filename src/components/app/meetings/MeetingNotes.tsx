import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMeetingAggregate } from '@/application/integrations/meeting-aggregate';
import {
  initializePrivateMeetingDatabase,
  openPrivateMeetingDatabase,
} from '@/application/integrations/meeting-settings';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_meeting.svg';
import { notify } from '@/components/_shared/notify';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { useAppOperations } from '@/components/app/app.hooks';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { MeetingDatabaseDialog } from '@/components/app/settings/MeetingDatabaseDialog';
import { DatabaseToolbarSearch } from '@/components/database/components/conditions/DatabaseSearchAction';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { RowPeekProjectionContext } from '@/components/database/row-peek/RowPeekProjection';
import { Button } from '@/components/ui/button';

import { meetingGridOptions } from './meeting-grid-options';
import { isField } from './meeting-query';
import { startMeetingRequest } from './meeting-request';
import { MeetingFieldIcon } from './MeetingField';
import { focus, MeetingError, MeetingLoading, MeetingSection, MeetingSectionSkeleton } from './MeetingSection';
import { MeetingTable } from './MeetingTable';
import { MeetingViewOptions, useMeetingConditions } from './MeetingViewControls';
import { useMeetingQuery } from './useMeetingQuery';
import { useMeetingSearch } from './useMeetingSearch';
import { type MeetingRecord, useMeetingSources } from './useMeetingSources';

type MeetingAddress = Pick<MeetingRecord, 'databaseId' | 'viewId' | 'rowId'>;

type Props = {
  workspaceId: string;
  busy: boolean;
  onCreate: () => void;
  onSettings?: () => void;
};

export function MeetingNotes(props: Props) {
  const { status, info } = useServerInfoState();
  const { t } = useTranslation();

  if (status === 'unsupported' || (status === 'available' && !info?.supports_meeting_grid)) {
    return <p className='px-4 py-3 text-text-secondary'>{t('meetings.unavailable')}</p>;
  }

  if (status === 'loading') return <MeetingLoading />;
  return (
    <MeetingNotesView
      key={props.workspaceId}
      {...props}
      canProvision={status === 'available' && !!info?.supports_meeting_grid}
    />
  );
}

function MeetingNotesView({ workspaceId, busy, onCreate, onSettings, canProvision }: Props & { canProvision: boolean }) {
  const { t } = useTranslation();
  const { enabled: canCreate } = useMeetingDatabaseCreation();
  const { toView } = useAppOperations();
  const peekLayout = useRowPeekLayout();
  const { snapshot, update, ready, failed, synced } = useMeetingAggregate(workspaceId, true);
  const source = useMeetingSources(workspaceId, snapshot.sources, snapshot.settings.selected);
  const [peekOrder, setPeekOrder] = useState<MeetingAddress[]>([]);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const request = useRef<AbortController>();
  const [opening, setOpening] = useState(false);
  const needle = useDeferredValue(search);
  const indexed = useMeetingSearch(workspaceId, needle, source.searchScope, synced);
  const groups = useMeetingQuery(source.rows, snapshot, needle, indexed.matches);

  useEffect(() => () => request.current?.abort(), []);

  // Eligibility depends on the complete source map. Empty filtered results,
  // a slow database or an offline cache must never provision a private Grid.
  const filtered =
    !!search.trim() || snapshot.settings.selected !== undefined || Object.keys(snapshot.filters).some(isField);
  const needsSource = canProvision && !filtered && !failed && !Object.keys(snapshot.sources).length;
  const [setupFailed, setSetupFailed] = useState<'transient' | 'permanent'>();
  const setupPending = needsSource && !setupFailed && navigator.onLine !== false;
  const initialize = needsSource && setupFailed !== 'permanent' && navigator.onLine !== false && ready && synced;
  const loading = !ready || !groups || source.loading || indexed.loading || setupPending;
  const showPlaceholder = loading && !groups?.length;

  useEffect(() => {
    if (!initialize) return;
    return startMeetingRequest(
      (signal) => initializePrivateMeetingDatabase(workspaceId, signal),
      () => setSetupFailed(undefined),
      (_, retryable) => setSetupFailed(retryable ? 'transient' : 'permanent')
    );
  }, [workspaceId, initialize]);

  // A source can own a live editor. Hiding it or leaving Meetings must give
  // that editor the same chance to commit or veto as closing its peek.
  const afterSave = async (action: () => unknown) => {
    try {
      if (peekLayout && !(await peekLayout.prepareNavigation())) return;
      await action();
    } catch {
      notify.error(t('meetings.actionError'));
    }
  };

  const openDatabase = (id: string) => void afterSave(() => toView(id));

  // Keep the order at opening, as on Desktop. Resolve each address against
  // the current sources so a deleted row or revoked link cannot be reopened.
  const peekRows = useMemo(() => {
    if (!peekOrder.length) return [];
    const live = new Map(source.rows.map((row) => [row.rowId, row]));

    return peekOrder.flatMap(({ databaseId, viewId, rowId }) => {
      const row = live.get(rowId);

      return row?.databaseId === databaseId && row.viewId === viewId ? [row] : [];
    });
  }, [peekOrder, source.rows]);

  const peekActions = (viewId: string, rowId: string) => {
    const index = peekRows.findIndex((row) => row.viewId === viewId && row.rowId === rowId);

    // A retained editor may outlive its link while a draft is being saved.
    // Keep its navigation disabled instead of falling back to unrelated rows.
    if (index < 0) {
      return peekOrder.some((row) => row.viewId === viewId && row.rowId === rowId) ? {} : undefined;
    }

    const current = peekRows[index];
    const display = source.sources.find((item) => item.databaseId === current.databaseId)?.display;
    const step = (row?: MeetingRecord) => {
      if (row) return () => void source.peek(row).catch(() => notify.error(t('meetings.actionError')));
    };

    return {
      previous: step(peekRows[index - 1]),
      next: step(peekRows[index + 1]),
      property: current.filedIn && (
        <div className='row-property flex items-center gap-2 text-sm'>
          <div className='property-label flex items-center gap-1.5 text-text-secondary'>
            <MeetingFieldIcon field='filedIn' />
            <span className='truncate'>{t('meetings.filedIn')}</span>
          </div>
          <Button
            type='button'
            variant='ghost'
            className='h-8 min-w-0 justify-start gap-1.5 px-1 text-sm font-normal underline'
            data-testid='meeting-peek-source'
            onClick={() => openDatabase(viewId)}
          >
            <DatabaseSourceIcon view={display} className='h-4 w-4 shrink-0 text-text-secondary' />
            <span className='truncate'>{current.filedIn}</span>
          </Button>
        </div>
      ),
    };
  };

  // Only the explicit Open action navigates away from the aggregate.
  const openPrivate = async () => {
    if (request.current) return;
    const controller = new AbortController();

    request.current = controller;
    setOpening(true);
    try {
      const result = await openPrivateMeetingDatabase(workspaceId, controller.signal);

      if (!controller.signal.aborted)
        await afterSave(() => !controller.signal.aborted && toView(result.view_id));
    } catch {
      if (!controller.signal.aborted) notify.error(t('settings.meetingNotes.setupError'));
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setOpening(false);
    }
  };

  const controls = {
    snapshot,
    update,
    sources: source.sources,
    rows: source.rows,
    onSettings,
    onCreateDatabase: canCreate ? () => setCreating(true) : undefined,
    onPrivate: canProvision && !opening && !setupPending ? () => void openPrivate() : undefined,
  };

  const conditions = useMeetingConditions(controls);
  const actions = {
    filter: conditions.filter,
    sort: conditions.sort,
    search: <DatabaseToolbarSearch key='search' label={t('meetings.search')} query={search} setQuery={setSearch} />,
    settings: <MeetingViewOptions key='settings' {...controls} onSelectSources={(change) => void afterSave(() => update(change))} />,
    new: (
      <Button
        key='new'
        data-testid='meetings-new'
        disabled={busy || opening || setupPending || !canProvision}
        onClick={onCreate}
        className={`${focus} ml-1 px-4 font-medium`}
      >
        {t('meetings.newMeeting')}
      </Button>
    ),
  };

  return (
    <div data-testid='meetings-recent-notes' className='min-w-0'>
      <RowPeekProjectionContext.Provider value={peekActions}>{source.sourceHosts}</RowPeekProjectionContext.Provider>
      <MeetingSection
        title={t('meetings.recent')}
        icon={<NotesIcon aria-hidden='true' className='h-5 w-5' />}
        filters={conditions.bar}
        actions={
          <div
            className='ml-auto flex max-w-full flex-wrap items-center justify-end gap-0.5'
            data-testid='database-actions'
          >
            {meetingGridOptions.toolbar.tools.map((tool) => actions[tool])}
          </div>
        }
      >
        {failed && (
          <div data-testid='meetings-sync-error'>
            <MeetingError message={t('meetings.syncError')} />
          </div>
        )}
        {needsSource && setupFailed && <MeetingError message={t('meetings.setupError')} />}
        {source.failed && <MeetingError message={t('meetings.noteError')} />}
        {indexed.error && <MeetingError message={indexed.error} />}
        {groups && groups.length > 0 ? (
          <MeetingTable
            groups={groups}
            sources={source.sources}
            searching={!!needle.trim()}
            snapshot={snapshot}
            update={update}
            peek={(row, order) => {
              setPeekOrder(order.map(({ databaseId, viewId, rowId }) => ({ databaseId, viewId, rowId })));
              return source.peek(row);
            }}
            trash={source.trash}
            openDatabase={openDatabase}
            onCreateDatabase={controls.onCreateDatabase}
          />
        ) : (
          !loading &&
          !indexed.error &&
          !failed &&
          !source.failed &&
          !(needsSource && setupFailed) && (
            <p className='py-3 text-text-secondary'>
              {filtered || source.rows.length ? t('meetings.noResults') : t('meetings.emptyNotes')}
            </p>
          )
        )}
        {showPlaceholder ? (
          <MeetingSectionSkeleton section='notes' />
        ) : (
          (opening || indexed.loading) && <MeetingLoading />
        )}
      </MeetingSection>
      {creating && (
        <MeetingDatabaseDialog
          onCreated={(destination) => openDatabase(destination.id)}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}
