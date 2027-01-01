import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { useMatch, useNavigate, useParams } from 'react-router-dom';

import { captureTokenSession } from '@/application/session/token';
import { ReactComponent as MeetingIcon } from '@/assets/icons/ai_meeting.svg';
import { useMeetingsAccess } from '@/components/app/hooks/useMeetingsAccess';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { sidebarActionClass, sidebarActionLabelClass } from '@/components/app/sidebarAction';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { MeetingError, MeetingLoading } from './MeetingSection';
import { MEETINGS_ROUTE, meetingsPath } from './route';
import { UpcomingEventsPreview, useUpcomingEventsPreview } from './upcoming-events-preview';

const MeetingsPanel = lazy(() => import('./MeetingsPanel'));

// Keep an open view through a failed capability refresh. A new view or a
// different login must still wait for an affirmative server response.
function useMeetingsView() {
  const access = useMeetingsAccess();
  const { status } = useServerInfoState();
  const scope = JSON.stringify([getCloudBaseURL(), captureTokenSession().generation, access.userId, access.workspaceId]);
  const [confirmed, setConfirmed] = useState(access.available ? scope : undefined);
  const canView = access.available || (access.eligible && status === 'unavailable' && confirmed === scope);

  useEffect(() => {
    setConfirmed(canView ? scope : undefined);
  }, [canView, scope]);

  return { ...access, scope, status, canView };
}

// Keep the last confirmed schedule across navigation, scoped to the active login and workspace.
export function MeetingsProvider({ children }: { children: ReactNode }) {
  const { workspaceId, userId, canView } = useMeetingsView();
  const preview = useUpcomingEventsPreview(workspaceId ?? '', userId ?? '', canView);

  return <UpcomingEventsPreview.Provider value={preview}>{children}</UpcomingEventsPreview.Provider>;
}

export function Meetings() {
  const { t } = useTranslation();
  const { workspaceId, available } = useMeetingsAccess();
  const active = !!useMatch(MEETINGS_ROUTE);
  const navigate = useNavigate();
  const peekLayout = useRowPeekLayout();

  if (!available || !workspaceId) return null;

  return (
    <Button
      variant='ghost'
      aria-current={active ? 'page' : undefined}
      className={cn(sidebarActionClass, active && '!bg-fill-theme-select')}
      onClick={async () => {
        if (active || (peekLayout && !(await peekLayout.prepareNavigation()))) return;
        navigate(meetingsPath(workspaceId));
      }}
    >
      <MeetingIcon aria-hidden='true' className={active ? undefined : 'opacity-70'} />
      <span className={cn(sidebarActionLabelClass, active && 'opacity-100')}>{t('meetings.title')}</span>
    </Button>
  );
}

export function MeetingsPage() {
  const { t } = useTranslation();
  const { workspaceId, userId, ready, available, canView, status, scope } = useMeetingsView();
  const { workspaceId: routeWorkspaceId } = useParams();
  const [saving, setSaving] = useState(false);

  if (!ready || !workspaceId || workspaceId !== routeWorkspaceId || !userId || status === 'loading') {
    return <MeetingLoading />;
  }

  return (
    <section
      aria-label={t('meetings.title')}
      aria-busy={saving}
      className='mx-auto w-full min-w-0 max-w-[1080px] p-5 text-text-primary'
    >
      {!canView ? (
        <p role='status' className='text-sm text-text-secondary'>{t('meetings.unavailable')}</p>
      ) : (
        <ErrorBoundary
          fallback={
            <MeetingError
              message={t('landingPage.error.title')}
              label={t('clientCompatibility.reload')}
              retry={() => window.location.reload()}
            />
          }
        >
          <Suspense fallback={<MeetingLoading />}>
            <MeetingsPanel
              key={scope}
              canCreate={available}
              workspaceId={workspaceId}
              userId={userId}
              onSavingChange={setSaving}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </section>
  );
}
