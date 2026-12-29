import { lazy, type ReactNode, Suspense, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { useMatch, useNavigate, useParams } from 'react-router-dom';

import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import { Role } from '@/application/types';
import { ReactComponent as MeetingIcon } from '@/assets/icons/ai_meeting.svg';
import { useAIEnabled, useCurrentWorkspaceId, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { sidebarActionClass, sidebarActionLabelClass } from '@/components/app/sidebarAction';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { MeetingHistoryPreview, useMeetingHistoryPreview } from './meeting-history-preview';
import { focus, MeetingLoading, MeetingRetry } from './MeetingSection';
import { MEETINGS_ROUTE, meetingsPath } from './route';

const MeetingsPanel = lazy(() => import('./MeetingsPanel'));

function useMeetingsAccess() {
  const workspaceId = useCurrentWorkspaceId();
  const { selectedWorkspace, userId } = useUserWorkspaceInfo() ?? {};
  const enabled = useMeetingEnabled();
  const ai = useAIEnabled();
  const member = selectedWorkspace?.role === Role.Owner || selectedWorkspace?.role === Role.Member;
  const ready = !!workspaceId && selectedWorkspace?.id === workspaceId && !!userId;

  return { workspaceId, userId, ready, available: ready && member && WEB_LIVE_MEETINGS_ENABLED && enabled && ai };
}

// Keep the last confirmed page across navigation, scoped to the active login and workspace.
export function MeetingsProvider({ children }: { children: ReactNode }) {
  const { workspaceId, userId, available } = useMeetingsAccess();
  const preview = useMeetingHistoryPreview(workspaceId ?? '', userId ?? '', available);

  return <MeetingHistoryPreview.Provider value={preview}>{children}</MeetingHistoryPreview.Provider>;
}

export function Meetings() {
  const { t } = useTranslation();
  const { workspaceId, available } = useMeetingsAccess();
  const active = !!useMatch(MEETINGS_ROUTE);
  const navigate = useNavigate();

  if (!available || !workspaceId) return null;

  return (
    <Button
      variant='ghost'
      aria-current={active ? 'page' : undefined}
      className={cn(sidebarActionClass, focus, active && '!bg-fill-theme-select')}
      onClick={() => {
        if (!active) navigate(meetingsPath(workspaceId));
      }}
    >
      <MeetingIcon aria-hidden='true' className={active ? undefined : 'opacity-70'} />
      <span className={cn(sidebarActionLabelClass, active && 'opacity-100')}>{t('meetings.title')}</span>
    </Button>
  );
}

export function MeetingsPage() {
  const { t } = useTranslation();
  const { workspaceId, userId, ready, available } = useMeetingsAccess();
  const { workspaceId: routeWorkspaceId } = useParams();
  const { info, status } = useServerInfoState();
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
      {!available ? (
        <p role='status' className='text-sm text-text-secondary'>{t('meetings.unavailable')}</p>
      ) : (
        <ErrorBoundary
          fallback={
            <MeetingRetry
              message={t('landingPage.error.title')}
              label={t('clientCompatibility.reload')}
              retry={() => window.location.reload()}
            />
          }
        >
          <Suspense fallback={<MeetingLoading />}>
            <MeetingsPanel
              key={JSON.stringify([workspaceId, userId])}
              workspaceId={workspaceId}
              userId={userId}
              supported={info?.supports_meeting_notes === true}
              onSavingChange={setSaving}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </section>
  );
}
