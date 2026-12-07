import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { initAPIService } from '@/application/services/js-services/http/core';
import AppTheme from '@/components/main/AppTheme';
import { loadSavedDeck } from '@/components/presentation/presentation-client';
import PresentationShell from '@/components/presentation/PresentationShell';
import PresentationStudio from '@/components/presentation/PresentationStudio';
import '@/styles/global.css';
import '@/components/presentation/presentation.css';

import type { PageSnapshot, SavedDeck } from '@/components/presentation/types';

// All API calls are intercepted by Playwright; no workspace credentials or live AI.
initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const snapshot: PageSnapshot = {
  pageId: 'page', title: 'Product launch', revision: '', kind: 'document',
  blocks: [], properties: [], warnings: [],
};
// `?shared=<deck id>` opens that deck the way the Share panel does: it reads the deck, whichever
// page it was made from, and hands it to the studio. Without it the page restores its own deck.
const shared = new URLSearchParams(location.search).get('shared');

function Fixture() {
  const [setup, setSetup] = useState(true);
  const [deck, setDeck] = useState<SavedDeck>();

  useEffect(() => {
    if (shared) void loadSavedDeck({ workspaceId: 'workspace', pageId: snapshot.pageId }, shared, 1).then(setDeck);
  }, []);
  if (shared && !deck) return null;
  return <PresentationShell setup={setup} onClose={() => undefined}>
    <PresentationStudio workspaceId='workspace' userId='actor' snapshot={snapshot}
      canWrite initialDeck={deck} onSetupChange={setSetup} />
  </PresentationShell>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><AppTheme><Fixture /></AppTheme></BrowserRouter>);
