import { useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabase, useDatabaseContextOptional } from '@/application/database-yjs';
import { UIVariant, YjsDatabaseKey } from '@/application/types';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';

import { MeetingDatabaseLocation, MeetingSourceContext, useMeetingDatabaseLocations } from './MeetingDatabaseLocation';

interface Props {
  onNavigate: (navigate: () => Promise<void>) => Promise<void>;
}

export function MeetingFiledInProperty({ onNavigate }: Props) {
  const context = useDatabaseContextOptional();
  const databaseId = useDatabase()?.get(YjsDatabaseKey.id);
  const navigate = context?.navigateToView;

  if (!databaseId || !context?.workspaceId || !context.activeViewId || !navigate || context.variant === UIVariant.Publish) {
    return null;
  }

  return (
    <MeetingFiledInLink
      workspaceId={context.workspaceId}
      databaseId={databaseId}
      viewId={context.activeViewId}
      onOpen={(id) => void onNavigate(() => navigate(id))}
    />
  );
}

interface LinkProps {
  workspaceId: string;
  databaseId: string;
  viewId: string;
  onOpen: (viewId: string) => void;
}

function MeetingFiledInLink({ workspaceId, databaseId, viewId, onOpen }: LinkProps) {
  const { t } = useTranslation();
  const source = useContext(MeetingSourceContext);
  const app = useContext(AppOutlineContext);
  const routes = useMemo<[string, string][]>(
    () => source ? [] : [[databaseId, viewId]],
    [source, databaseId, viewId]
  );
  const [direct] = useMeetingDatabaseLocations(workspaceId, app?.outline, routes, !!app);
  const location = MeetingDatabaseLocation.forPeek(databaseId, viewId, source ?? direct, !!source);

  if (!location) return null;
  return (
    <div className='row-property mb-2 flex w-full items-start gap-2 pl-6 text-sm text-text-primary'>
      <div className='property-label flex items-center gap-1.5'>
        <DatabaseIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-text-secondary' />
        <span className='truncate'>{t('meetings.filedIn')}</span>
      </div>
      <button
        type='button'
        data-testid='meeting-peek-filed-in'
        className='flex h-8 min-w-0 items-center gap-1.5 rounded-300 px-2 hover:bg-fill-content-hover'
        title={location.name}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onOpen(location.viewId)}
      >
        <DatabaseSourceIcon view={location.display} className='h-4 w-4 shrink-0 text-text-secondary' />
        <span className='truncate underline underline-offset-2'>{location.name}</span>
      </button>
    </div>
  );
}
