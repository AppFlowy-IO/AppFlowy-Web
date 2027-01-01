import { useContext, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useMeetingAggregate } from '@/application/integrations/meeting-aggregate';
import {
  initializePrivateMeetingDatabase,
  type MeetingDestination,
  openPrivateMeetingDatabase,
} from '@/application/integrations/meeting-settings';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_meeting.svg';
import { notify } from '@/components/_shared/notify';
import { useAppOperations } from '@/components/app/app.hooks';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { MeetingDatabaseDialog } from '@/components/app/settings/MeetingDatabaseDialog';
import { DatabaseToolbarSearch } from '@/components/database/components/conditions/DatabaseSearchAction';
import { GridRowMove } from '@/components/database/components/grid/controls/grid-row-move';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { RowPeekOrderContext, type RowPeekOrder } from '@/components/database/row-peek/RowPeekOrder';
import { MeetingRecorderContext } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext';
import { Button } from '@/components/ui/button';

import { meetingGridOptions } from './meeting-grid-options';
import { isField, sortSetting } from './meeting-query';
import { isOnline, startMeetingRequest, subscribeOnline } from './meeting-request';
import { focus, MeetingError, MeetingLoading, MeetingSection, MeetingSectionSkeleton } from './MeetingSection';
import { MeetingTable } from './MeetingTable';
import { MeetingViewOptions, useMeetingConditions } from './MeetingViewControls';
import { useMeetingQuery } from './useMeetingQuery';
import { useMeetingSearch } from './useMeetingSearch';
import { type MeetingRecord, useMeetingSources } from './useMeetingSources';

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
  const { toView, loadViewMeta } = useAppOperations();
  const peekLayout = useRowPeekLayout();
  const { snapshot, update, ready, failed, synced } = useMeetingAggregate(workspaceId, true);
  const [peekOrder, setPeekOrder] = useState<RowPeekOrder>();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<MeetingRecord | 'open'>();
  const [moving, setMoving] = useState(false);
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const recorder = useContext(MeetingRecorderContext);
  const request = useRef<AbortController>();
  const [opening, setOpening] = useState(false);
  const needle = useDeferredValue(search);
  const [pickingFilter, setPickingFilter] = useState(false);
  const { field, descending } = sortSetting(snapshot.settings);
  // A partial chronological page cannot answer a global filter, keyword search,
  // a different sort, or grouping by source. Use the complete local query for those.
  const chronological = field === 'createdTime' && descending && snapshot.settings.group !== 'filedIn';
  const local = !chronological || pickingFilter || !!needle.trim() || Object.keys(snapshot.filters).some(isField);
  const source = useMeetingSources(
    workspaceId,
    snapshot.sources,
    snapshot.settings.selected,
    local || failed || !canProvision ? 'local' : synced ? 'paged' : 'waiting'
  );
  const indexed = useMeetingSearch(workspaceId, needle, source.searchScope, synced);
  const { groups, grouping } = useMeetingQuery(source.rows, snapshot, needle, indexed.matches);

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

  const move = async (row: MeetingRecord, destination: Extract<MeetingDestination, { kind: 'database' }>) => {
    // Both operations require a writable, unlocked source. A move also needs Cloud.
    if (!row.canTrash || row.databaseId === destination.databaseId || request.current) return;
    const operation = new GridRowMove();
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && operation.isCurrent();

    request.current = controller;
    setMoving(true);
    try {
      if (peekLayout && !(await peekLayout.prepareNavigation())) return;
      if (!current()) return;
      if (!loadViewMeta) {
        notify.error(t('meetings.moveError'));
        return;
      }

      // The peek commits locally. Grid drains those edits and rechecks the
      // source tab, container, permissions and recorder before dispatch.
      const result = await operation.submit(
        { workspaceId, databaseId: row.databaseId, viewId: row.viewId, rowId: row.rowId, loadViewMeta },
        destination,
        controller.signal,
        (documentId) => recorder?.getSnapshot().active?.viewId === documentId
      );

      if (!current()) return;
      if (result === 'failed' || result === 'unconfirmed') {
        // A lost HTTP response can still mean Cloud committed the move.
        if (result === 'unconfirmed') source.refreshMove(row.databaseId, destination.databaseId);
        notify.error(t('meetings.moveError'));
        return;
      }

      // Preserve selected sources and any existing tab for the destination.
      update(({ sources }) => sources[destination.databaseId] ? {} : { sources: { [destination.databaseId]: destination.id } });
      source.refreshMove(row.databaseId, destination.databaseId);
      if (result === 'omitted') notify.warning(t('meetings.moveOmitted'));
    } catch {
      if (current()) notify.error(t('meetings.moveError'));
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setMoving(false);
    }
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
    onCreateDatabase: canCreate ? () => setCreating('open') : undefined,
    onPrivate: canProvision && !opening && !setupPending ? () => void openPrivate() : undefined,
  };

  const conditions = useMeetingConditions(controls, setPickingFilter);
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
      <RowPeekOrderContext.Provider value={peekOrder}>{source.sourceHosts}</RowPeekOrderContext.Provider>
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
        {source.failed && (
          <MeetingError message={t('meetings.noteError')} retry={source.paging ? source.retry : undefined} />
        )}
        {indexed.error && <MeetingError message={indexed.error} />}
        {groups && groups.length > 0 ? (
          <MeetingTable
            groups={groups}
            paging={source.paging && { ...source.paging, grouping }}
            sources={source.sources}
            searching={!!needle.trim()}
            snapshot={snapshot}
            update={update}
            peek={source.peek}
            onPeekOrder={setPeekOrder}
            trash={source.trash}
            onMove={(row, destination) => void move(row, destination)}
            moveDisabled={!canProvision || !online || moving || opening}
            onCreateDatabase={canCreate ? setCreating : undefined}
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
          (opening || moving || indexed.loading) && <MeetingLoading />
        )}
      </MeetingSection>
      {creating && (
        <MeetingDatabaseDialog
          onCreated={(destination) => {
            if (creating === 'open') void afterSave(() => toView(destination.id));
            else void move(creating, destination);
          }}
          onClose={() => setCreating(undefined)}
        />
      )}
    </div>
  );
}
