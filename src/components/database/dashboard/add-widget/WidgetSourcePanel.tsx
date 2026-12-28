import { KeyboardEvent, RefObject, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { findDashboardWidget } from '@/application/database-yjs/dashboard-layout';
import { ONLINE_DASHBOARD_VIEW_CREATION_REQUIRED } from '@/application/view-online-policy';

import { useDashboardLayout } from '../DashboardContext';
import { useDashboardUi } from '../DashboardUiContext';
import { useDashboardCreationOnline } from '../hooks/useDashboardCreationOnline';

import { DockPanelHeader } from './DockPanelHeader';
import { matchWidgetSourceDatabases, WidgetSourceDatabase } from './source-databases';
import { useWidgetSourceDatabases } from './useWidgetSourceDatabases';
import { PickerSearchField } from './WidgetAddPicker';
import { WidgetDatabaseList } from './WidgetDatabaseList';
import { movePickerFocus } from './WidgetSourceList';

interface DatabaseSearchFieldProps {
  query: string;
  onChange: (query: string) => void;
  /** Enter picks the first database, if one can be picked. */
  onPickFirst?: () => void;
  /** The arrow down key goes on in this list. */
  listRef: RefObject<HTMLDivElement>;
}

function DatabaseSearchField({ query, onChange, onPickFirst, listRef }: DatabaseSearchFieldProps) {
  const { t } = useTranslation();

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The input method needs these keys while a word is being composed.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      movePickerFocus(listRef.current, null, 1);
      return;
    }

    if (event.key !== 'Enter' || !onPickFirst) return;
    event.preventDefault();
    onPickFirst();
  };

  return (
    <PickerSearchField
      onChange={onChange}
      onKeyDown={handleKeyDown}
      placeholder={t('databaseSearch.placeholder')}
      value={query}
    />
  );
}

/** Why no database can be picked at the moment. */
function OfflineHint() {
  const { t } = useTranslation();

  return (
    <p className='px-2 py-1 text-xs text-text-secondary' role='status'>
      {t('databaseViewCreation.dashboardOnlineRequired', { defaultValue: ONLINE_DASHBOARD_VIEW_CREATION_REQUIRED })}
    </p>
  );
}

interface WidgetSourcePanelProps {
  widgetId: string;
  onClose: () => void;
}

/**
 * Settings › Source: the databases of the workspace, the widget's current one
 * first and checked. A pick closes the panel and shows the database in a new
 * view with the layout of the widget (one undo step). Back returns to the
 * widget's settings.
 */
export function WidgetSourcePanel({ widgetId, onClose }: WidgetSourcePanelProps) {
  const { t } = useTranslation();
  const { rows } = useDashboardLayout();
  const { ownedViews, addWidget, hostDatabaseId } = useDashboardUi();
  const currentDatabaseId = findDashboardWidget(rows, widgetId)?.widget.databaseId ?? hostDatabaseId;
  const { databases, ...listState } = useWidgetSourceDatabases(currentDatabaseId);
  const [query, setQuery] = useState('');
  const matches = useMemo(() => matchWidgetSourceDatabases(databases, query), [databases, query]);
  const online = useDashboardCreationOnline();
  const listRef = useRef<HTMLDivElement>(null);

  const back = useCallback(() => {
    onClose();
    addWidget.requestWidgetSettings(widgetId);
  }, [addWidget, onClose, widgetId]);
  const pick = useCallback(
    ({ databaseId, viewId, containerViewId }: WidgetSourceDatabase) => {
      void ownedViews.selectWidgetDatabase({ widgetId, databaseId, viewId, containerViewId });
      onClose();
    },
    [onClose, ownedViews, widgetId]
  );

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <DockPanelHeader
        onBack={back}
        onClose={onClose}
        testIdPrefix='dashboard-widget-picker'
        title={t('dashboard.picker.source', { defaultValue: 'Source' })}
      />
      <DatabaseSearchField
        listRef={listRef}
        onChange={setQuery}
        onPickFirst={online && matches[0] ? () => pick(matches[0]) : undefined}
        query={query}
      />
      {online ? null : <OfflineHint />}
      <WidgetDatabaseList
        {...listState}
        currentDatabaseId={currentDatabaseId}
        databases={matches}
        disabled={!online}
        listRef={listRef}
        onPick={pick}
      />
    </div>
  );
}

export default WidgetSourcePanel;
