import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';

import { buildLoginUrl, saveFlowBoundRedirectTo } from '@/application/session/sign_in';
import NotFound from '@/components/error/NotFound';
import { useAuthenticatedUserIdOptional, useIsAuthenticatedOptional } from '@/components/main/app.hooks';
import { savePowerPoint } from '@/components/presentation/export-file-name';
import {
  downloadExport,
  observePresentationJob,
  PresentationAPIError,
} from '@/components/presentation/presentation-client';
import { presentationErrorMessage, presentationMessage } from '@/components/presentation/presentation-errors';
import { PresentationState } from '@/components/presentation/PresentationLoading';
import type { JobStatus } from '@/components/presentation/server-contract';
import { ServerSlideSceneProvider } from '@/components/presentation/ServerSlideCanvas';
import SlideProgressMessage from '@/components/presentation/SlideProgressMessage';
import { DeckPresenter } from '@/components/presentation/SlidesWorkflow';
import type { SavedDeck } from '@/components/presentation/types';
import { Button } from '@/components/ui/button';
import { normalizeAppRouteId } from '@/utils/url';

import '@/components/presentation/presentation.css';

function startLogin(path: string) {
  // With storage blocked, an ordinary login is still possible. Don't reuse a
  // redirect saved for an earlier session or send the job IDs in a query.
  return buildLoginUrl({ redirectTo: saveFlowBoundRedirectTo(path) ? path : '/app', force: true });
}

/** The link carries identifiers only. The viewer signs in to read the job and its private result. */
export default function PresentationJobPage({ exportOnly = false }: { exportOnly?: boolean }) {
  const navigate = useNavigate();
  const params = useParams();
  const workspaceId = normalizeAppRouteId(params.workspaceId ?? '');
  const jobId = normalizeAppRouteId(params.jobId ?? '');
  const signedIn = useIsAuthenticatedOptional();
  const userId = useAuthenticatedUserIdOptional();
  const [attempt, setAttempt] = useState(0);
  const loginStarted = useRef<string>();
  const path =
    workspaceId && jobId && `/app/${workspaceId}/${exportOnly ? 'presentation-exports' : 'presentation-jobs'}/${jobId}`;

  useEffect(() => {
    if (!path || (signedIn && userId) || loginStarted.current === path) return;
    loginStarted.current = path;
    navigate(startLogin(path), { replace: true });
  }, [navigate, path, signedIn, userId]);

  if (!workspaceId || !jobId || !path) return <NotFound />;
  if (!signedIn || !userId) return null;

  return (
    <div className='h-screen overflow-auto bg-bg-body'>
      <JobResult
        key={`${userId}:${path}:${attempt}`}
        workspaceId={workspaceId}
        jobId={jobId}
        exportOnly={exportOnly}
        path={path}
        retry={() => setAttempt((value) => value + 1)}
      />
    </div>
  );
}

function JobResult({
  workspaceId,
  jobId,
  exportOnly,
  path,
  retry,
}: {
  workspaceId: string;
  jobId: string;
  exportOnly: boolean;
  path: string;
  retry: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [job, setJob] = useState<JobStatus>();
  const [result, setResult] = useState<SavedDeck | 'download'>();
  const [error, setError] = useState<Error>();
  const [downloading, setDownloading] = useState(false);
  const request = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    request.current = controller;
    observePresentationJob(workspaceId, jobId, exportOnly, signal, setJob).then(
      (value) => {
        if (!signal.aborted) setResult(value);
      },
      (reason) => {
        if (!signal.aborted) setError(reason instanceof Error ? reason : new Error());
      }
    );

    return () => controller.abort();
  }, [workspaceId, jobId, exportOnly]);

  async function download() {
    const signal = request.current?.signal;

    if (!signal || signal.aborted || downloading) return;
    setDownloading(true);
    try {
      const file = await downloadExport(workspaceId, jobId, signal);

      if (!signal.aborted) savePowerPoint(file);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason : new Error());
    } finally {
      if (!signal.aborted) setDownloading(false);
    }
  }

  const back = () => navigate(`/app/${workspaceId}`, { replace: true });

  if (error) {
    const api = error instanceof PresentationAPIError ? error : undefined;
    const login = api?.status === 401;
    // Reopening the link can recover an interrupted read, but cannot restart a job.
    const needsNewRequest = job?.state === 'failed' || job?.state === 'canceled';
    const reason = api && presentationErrorMessage(api.code, job?.kind);
    const message = needsNewRequest
      ? [reason, t('presentation.deck.newRequest')].filter(Boolean).join('\n')
      : reason || presentationMessage('unavailable');
    const signIn = () => navigate(startLogin(path), { replace: true });

    return (
      <PresentationState
        variant='error'
        title={t('presentation.deck.openFailed')}
        message={login ? presentationMessage('signIn') : message}
        actions={
          <>
            <Button variant='outline' onClick={back}>
              {t('presentation.deck.backToPage')}
            </Button>
            {!needsNewRequest && (
              <Button onClick={login ? signIn : retry}>{t(login ? 'button.signIn' : 'presentation.retry')}</Button>
            )}
          </>
        }
      />
    );
  }

  if (result === 'download') {
    return (
      <PresentationState
        icon={<Download />}
        title={t('presentation.download.title')}
        message={t('presentation.download.description')}
        actions={
          <Button disabled={downloading} onClick={() => void download()}>
            {t(downloading ? 'presentation.download.preparing' : 'presentation.download.start')}
          </Button>
        }
      />
    );
  }

  if (result) {
    return (
      <ServerSlideSceneProvider deck={result} scope={{ workspaceId }}>
        <DeckPresenter plan={result.plan} initialIndex={0} onClose={back} startFullscreen={false} />
      </ServerSlideSceneProvider>
    );
  }

  return (
    <PresentationState
      message={
        exportOnly || job?.kind === 'export' ? (
          t('presentation.download.preparing')
        ) : (
          <SlideProgressMessage stage={job?.progressStage ?? job?.state ?? 'opening'} />
        )
      }
      actions={
        <Button variant='outline' onClick={back}>
          {t('presentation.deck.backToPage')}
        </Button>
      }
    />
  );
}
