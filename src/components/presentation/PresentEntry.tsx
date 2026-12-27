import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as AIIcon } from '@/assets/icons/ai.svg';
import { useAIEnabled, useAppView, useCurrentWorkspaceIdOptional, useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { useViewActionPermissions } from '@/components/app/view-actions/useViewActionPermissions';
import { Button } from '@/components/ui/button';

import { markGenerationPanelForReload, restoreGenerationPanel } from './pending-generation';
import { presentationAIAccessReason } from './presentation-policy';
import { loadPresentationDialog, preloadPresentation } from './presentation-preload';
import PresentationMenu from './PresentationMenu';
import { Mode } from './types';

import type { PresentationSourceProps } from './PresentationDialog';

const PresentationDialog = lazy(loadPresentationDialog);

export default function PresentEntry({
  slidesOnly = false,
  ...source
}: PresentationSourceProps & { slidesOnly?: boolean }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>();
  const [menuOpen, setMenuOpen] = useState(false);
  const aiEnabled = useAIEnabled();
  const deck = source.deck;
  const workspaceId = useCurrentWorkspaceIdOptional();
  const pageId = source.viewId;

  useEffect(() => {
    if (!workspaceId || !aiEnabled || slidesOnly || deck) return;
    const scope = { workspaceId, pageId };

    if (!mode) {
      const pending = (['slides', 'mindmap'] as const).find((task) => restoreGenerationPanel(scope, task));

      if (pending) {
        preloadPresentation(pending);
        setMode(pending);
      }
    }

    if (mode !== 'slides' && mode !== 'mindmap') return;
    const remember = () => markGenerationPanelForReload(scope, mode);

    window.addEventListener('pagehide', remember);
    return () => window.removeEventListener('pagehide', remember);
  }, [aiEnabled, deck, mode, pageId, slidesOnly, workspaceId]);

  const trigger = useRef<HTMLButtonElement>(null);
  const permissionViewId = source.permissionViewId ?? source.viewId;
  const permissionView = useAppView(permissionViewId);
  const role = useUserWorkspaceInfoOptional()?.selectedWorkspace.role;
  // Read only while the menu is open; the current page's permission is usually already cached.
  const { canWrite, hasLoadedViewActionPermissions } = useViewActionPermissions(
    permissionView,
    menuOpen,
    permissionViewId
  );
  const aiUnavailableReason = slidesOnly
    ? undefined
    : presentationAIAccessReason({ role, canWrite, permissionsLoaded: menuOpen && hasLoadedViewActionPermissions });
  const open = (next: Mode) => {
    if (next !== 'document' && !aiEnabled) return;
    // Fetch the dialog and the chosen mode's chunk together instead of one after the other.
    preloadPresentation(next);
    setMode(next);
  };

  if (slidesOnly && !aiEnabled) return null;

  return (
    <>
      {slidesOnly ? (
        <Button ref={trigger} size='sm' variant={deck ? 'outline' : 'default'} onClick={() => open('slides')}>
          <AIIcon className='h-4 w-4' aria-hidden='true' />
          {deck ? t('presentation.openPreview') : t('presentation.slides')}
        </Button>
      ) : (
        <PresentationMenu
          ref={trigger}
          onSelect={open}
          aiEnabled={aiEnabled}
          aiUnavailableReason={aiUnavailableReason}
          onOpenChange={setMenuOpen}
        />
      )}
      {mode && (
        <Suspense fallback={null}>
          <PresentationDialog {...source} anchorEl={trigger.current} mode={mode} onClose={() => setMode(undefined)} />
        </Suspense>
      )}
    </>
  );
}
