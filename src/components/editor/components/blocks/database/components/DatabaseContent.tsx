import CircularProgress from '@mui/material/CircularProgress';
import { useTranslation } from 'react-i18next';

import { DatabaseContextState, DatabaseRowPeekSource } from '@/application/database-yjs';
import { getPublishedDatabaseRenderRowMap } from '@/application/publish-snapshot/database-yjs-render-bridge';
import { LoadView, LoadViewMeta, UIVariant, YDoc } from '@/application/types';
import { Database } from '@/components/database';
import { Button } from '@/components/ui/button';

import { ReadableEmbeddedTab } from '../../ai-meeting/PageDatabases';

import type { EmbeddedDatabasePermissionsStatus } from '../hooks/useEmbeddedDatabasePermissions';

const EMBEDDED_DATABASE_FIXED_HEIGHT = 600;

interface DatabaseContentProps {
  /**
   * The base/primary view ID for the embedded database.
   * This is the first view that was embedded and remains constant.
   */
  baseViewId: string;
  /**
   * The currently selected/active view tab ID.
   * Changes when user switches between different view tabs.
   */
  selectedViewId: string | null;
  hasDatabase: boolean;
  notFound: boolean;
  noAccess?: boolean;
  access?: EmbeddedDatabasePermissionsStatus;
  deletionStatus?: 'none' | 'inTrash' | 'deleted' | null;
  paddingStart: number;
  paddingEnd: number;
  width: number;
  doc: YDoc | null;
  workspaceId: string;
  createRow?: (rowId: string) => Promise<YDoc>;
  loadView?: LoadView;
  navigateToView?: (viewId: string, rowId?: string) => Promise<void>;
  onOpenRowPage: (rowId: string) => Promise<void>;
  openRowInHostPeek?: DatabaseContextState['openRowInHostPeek'];
  loadViewMeta: LoadViewMeta;
  databaseName: string;
  visibleViewIds: string[];
  onChangeView: (viewId: string) => void;
  onViewAdded?: (viewId: string) => void;
  onViewIdsChanged?: (viewIds: string[]) => void;
  context: DatabaseContextState;
  permissionSource?: DatabaseRowPeekSource['permissionSource'];
  databaseReadOnly: boolean;
  databaseCanWrite: boolean;
  canEditMobileCalendar?: boolean;
  databaseCanShare: boolean;
  fixedHeight?: number;
  onRendered?: () => void;
}

export const DatabaseContent = ({
  baseViewId,
  selectedViewId,
  hasDatabase,
  notFound,
  noAccess,
  access,
  deletionStatus,
  paddingStart,
  paddingEnd,
  width,
  doc,
  workspaceId,
  createRow,
  loadView,
  navigateToView,
  onOpenRowPage,
  openRowInHostPeek,
  loadViewMeta,
  databaseName,
  visibleViewIds,
  onChangeView,
  onViewAdded,
  onViewIdsChanged,
  context,
  permissionSource,
  databaseReadOnly,
  databaseCanWrite,
  canEditMobileCalendar,
  databaseCanShare,
  fixedHeight = EMBEDDED_DATABASE_FIXED_HEIGHT,
  onRendered,
}: DatabaseContentProps) => {
  const { t } = useTranslation();
  const isPublishVariant = context?.variant === UIVariant.Publish;
  // A permission change can arrive while a valid local doc is still in
  // memory. Unmount its rows, previews and editors immediately on denial.
  const denied = noAccess || (access?.settled && access.canRead === false);
  // A deleted source also fails its permission lookup. Once the view probe
  // confirms deletion, keep its explanation without ever mounting the rows.
  const removed = deletionStatus === 'inTrash' || deletionStatus === 'deleted';
  const retryPermission = !denied && !isPublishVariant && !removed ? access?.retryPermission : undefined;
  const canRender = !denied && !retryPermission && access?.settled !== false;

  if (canRender && selectedViewId && doc && hasDatabase && !notFound && deletionStatus === 'none') {
    const readableTab = context.variant === UIVariant.App && access?.settled && access.canRead &&
      visibleViewIds.includes(selectedViewId) ? selectedViewId : undefined;
    const initialRowMap = isPublishVariant ? getPublishedDatabaseRenderRowMap(doc) : undefined;

    return (
      <div
        className={'relative'}
        style={{
          left: `-${paddingStart}px`,
          width,
        }}
      >
        <ReadableEmbeddedTab.Provider value={readableTab}>
          <Database
            {...context}
            embeddedPermissionSource={permissionSource}
            readOnly={databaseReadOnly}
            canWrite={databaseCanWrite}
            canEditMobileCalendar={databaseCanWrite && canEditMobileCalendar}
            canShare={databaseCanShare}
            workspaceId={workspaceId}
            doc={doc}
            initialRowMap={initialRowMap}
            databasePageId={baseViewId}
            activeViewId={selectedViewId}
            createRow={createRow}
            loadView={loadView}
            navigateToView={navigateToView}
            onOpenRowPage={onOpenRowPage}
            openRowInHostPeek={openRowInHostPeek}
            loadViewMeta={loadViewMeta}
            databaseName={databaseName}
            visibleViewIds={visibleViewIds}
            onChangeView={onChangeView}
            onViewAdded={onViewAdded}
            onViewIdsChanged={onViewIdsChanged}
            tabStructureReadOnly={!onViewIdsChanged}
            showActions={true}
            paddingStart={paddingStart}
            paddingEnd={paddingEnd}
            isDocumentBlock={true}
            embeddedHeight={fixedHeight}
            onRendered={onRendered}
          />
        </ReadableEmbeddedTab.Provider>
      </div>
    );
  }

  const getNotFoundMessage = () => {
    if (isPublishVariant) return t('publish.hasNotBeenPublished');

    switch (deletionStatus) {
      case 'inTrash':
        return t('document.inlineDatabase.viewInTrash', 'This referenced database is in Trash');
      case 'deleted':
        return t('document.inlineDatabase.viewDeleted', 'This referenced database was permanently deleted');
      default:
        return denied
          ? t('document.inlineDatabase.noAccess', "You don't have permission to view this database")
          : t('error.generalError');
    }
  };

  if (retryPermission) {
    return (
      <div role='alert' className='flex items-center justify-center gap-2 py-10 text-text-secondary'>
        {t('document.inlineDatabase.permissionCheckFailed', 'Could not check access to this database.')}
        <Button type='button' variant='outline' size='sm' onClick={retryPermission}>
          {t('button.retry', 'Retry')}
        </Button>
      </div>
    );
  }

  const showError = notFound || denied || removed;

  return (
    <div
      className='flex h-full w-full flex-col items-center justify-center gap-2 rounded bg-background-primary px-16 py-10 text-text-secondary max-md:px-4'
      style={showError ? undefined : { height: fixedHeight }}
    >
      {showError ? <div className='text-base font-medium'>{getNotFoundMessage()}</div> : <CircularProgress size={20} />}
    </div>
  );
};
