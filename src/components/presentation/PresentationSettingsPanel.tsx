import { lazy, Suspense, useCallback, useEffect, useState } from 'react';

import { useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { useCurrentUserOptional } from '@/components/main/app.hooks';

import { listStyles } from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { presentationCapabilities, templateUploadLimit } from './presentation-policy';
import StyleSettings from './StyleSettings';
import { Action, Notice } from './ui';
import { usePresentationAccess } from './usePresentationAccess';
import { usePresentationStatusRefresh } from './usePresentationStatusRefresh';

import type { PresentationStatus } from './server-contract';
import type { PresentationStyle } from './types';
import './presentation.css';

const PromptAdministration = lazy(() => import('./PromptAdministration'));

export default function PresentationSettingsPanel() {
  const workspaceId = useCurrentWorkspaceId();
  const user = useCurrentUserOptional();
  const userId = user?.uid;
  const identity = `${workspaceId}:${userId}`;
  const [result, setResult] = useState<{ identity: string; attempt: number; styles?: PresentationStyle[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminIdentity, setAdminIdentity] = useState(identity);
  const { status, canManageStyles, isLoading, hasError, onUpgrade } = usePresentationAccess();
  const [updatedStatus, setUpdatedStatus] = useState<{ identity: string; status: PresentationStatus }>();
  const acceptStatus = useCallback((next: PresentationStatus) => setUpdatedStatus({ identity, status: next }), [identity]);
  const refreshStatus = usePresentationStatusRefresh(workspaceId ?? '', String(userId ?? ''), acceptStatus);
  const currentStatus = updatedStatus?.identity === identity ? updatedStatus.status : status;
  const capabilities = presentationCapabilities(currentStatus);

  // Retrying the catalog keeps both editors mounted. Only a change of workspace or user clears drafts.
  if (adminIdentity !== identity) {
    setAdminIdentity(identity);
    setAdminOpen(false);
    setResult(undefined);
  }

  useEffect(() => {
    const controller = new AbortController();

    if (workspaceId && userId !== undefined)
      void listStyles({ workspaceId }, controller.signal)
        .then(({ styles, unreadable }) => {
          if (controller.signal.aborted) return;
          setResult({ identity, attempt, styles, error: unreadable ? presentationMessage('templatesUnreadable') : undefined });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setResult((previous) => ({
            identity,
            attempt,
            styles: previous?.identity === identity ? previous.styles : undefined,
            error: error instanceof Error ? error.message : 'Unable to load company styles.',
          }));
        });
    return () => controller.abort();
  }, [workspaceId, identity, attempt, userId]);

  const current = result?.identity === identity ? result : undefined;
  const loading = current?.attempt !== attempt;

  return (
    <div className='ps-root h-full overflow-auto'>
      {loading && <Notice>Loading company styles…</Notice>}
      {!loading && current?.error && (
        <Notice>
          {current.error}
          <Action onClick={() => setAttempt((value) => value + 1)}>Try again</Action>
        </Notice>
      )}
      {!canManageStyles && (
        <Notice>
          {isLoading
            ? 'Checking workspace access…'
            : hasError
            ? 'Unable to verify workspace access.'
            : 'Only workspace owners can manage company styles.'}
        </Notice>
      )}
      {workspaceId && current?.styles && (
        <StyleSettings
          key={identity}
          scope={{ workspaceId }}
          styles={current.styles}
          maxTemplateBytes={templateUploadLimit(currentStatus)}
          companyStyles={capabilities?.companyStyles}
          isPro={capabilities?.isPro}
          onUpgrade={onUpgrade}
          onStatusRefresh={refreshStatus}
          editable={canManageStyles && !loading}
          onChange={(styles) => setResult((previous) => previous?.identity === identity ? { ...previous, styles } : previous)}
        />
      )}
      {workspaceId && user && (
        <section className='ps-panel'>
          <Action onClick={() => setAdminOpen((open) => !open)}>
            {adminOpen ? 'Close prompt administration' : 'Prompt administration'}
          </Action>
          {adminOpen && (
            <Suspense fallback={<Notice>Checking administrator access…</Notice>}>
              <PromptAdministration key={identity} workspaceId={workspaceId} />
            </Suspense>
          )}
        </section>
      )}
    </div>
  );
}
